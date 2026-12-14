// ─── CF-3.3/3.4 Cloud Party repository ──────────────────────────
// Implements the same PartyLibraryRepository contract as the IndexedDB store,
// so every tool keeps calling `updateLibrary(transform)`. Underneath, D1 is
// authoritative: the repository keeps only the last committed server
// representation of each party in memory, shows the transformed library
// optimistically while a save is in flight, and turns the difference into
// per-party create / replace / delete commands.
//
// Concurrency contract (CF-3.4): every replace and delete carries the party
// revision this client last read. When the server answers 412, the client
// drops its optimistic copy, reloads the committed party, and reports a
// conflict. A committed change from another device is therefore never
// overwritten, and the conflicting local edit is surfaced rather than retried
// blindly. Creates carry an Idempotency-Key so a retried request cannot
// duplicate a party.

import {
  CloudPartyApiError,
  cloudInputChanged,
  cloudPartyToProfile,
  profileToCloudInput,
  type CloudParty,
  type CloudPartyApi,
} from './cloud-party-api';
import {
  clonePartyLibrary,
  isPartyLibrary,
  PARTY_LIBRARY_VERSION,
  type PartyLibrary,
  type PartyProfile,
} from './party';
import {
  PartyStorageError,
  SERVER_PARTY_LIBRARY_SNAPSHOT,
  type PartyLibraryRepository,
  type PartyLibrarySnapshot,
  type PartyStorageErrorCode,
  type PartyWriteResult,
} from './party-repository';

export interface CloudPartyRepositoryDependencies {
  api: CloudPartyApi;
  now?: () => number;
  createIdempotencyKey?: () => string;
  /** Called with a refresh callback; returns an unsubscribe. */
  subscribeToVisibility?: (refresh: () => void) => () => void;
  /** Parallel GETs while loading the library. */
  loadConcurrency?: number;
}

function defaultIdempotencyKey(): string {
  return `party-create:${globalThis.crypto.randomUUID()}`;
}

function storageCode(error: CloudPartyApiError): PartyStorageErrorCode {
  switch (error.code) {
    case 'conflict': return 'conflict';
    case 'unauthorized': return 'unauthorized';
    case 'forbidden': return 'forbidden';
    case 'network': return 'network';
    case 'invalid': return 'invalid-document';
    case 'not-found': return 'conflict';
    default: return 'save-failed';
  }
}

function toStorageError(error: unknown, fallback: string): PartyStorageError {
  if (error instanceof PartyStorageError) return error;
  if (error instanceof CloudPartyApiError) {
    return new PartyStorageError(storageCode(error), error.message, { cause: error });
  }
  return new PartyStorageError(
    'unknown',
    error instanceof Error && error.message ? error.message : fallback,
    { cause: error },
  );
}

function freezeLibrary(library: PartyLibrary): PartyLibrary {
  const cloned = clonePartyLibrary(library);
  for (const party of cloned.parties) {
    for (const member of party.members) {
      if (member.overrides?.saveBonuses) Object.freeze(member.overrides.saveBonuses);
      if (member.overrides) Object.freeze(member.overrides);
      Object.freeze(member);
    }
    Object.freeze(party.members);
    Object.freeze(party);
  }
  Object.freeze(cloned.parties);
  return Object.freeze(cloned);
}

async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function conflictError(name: string, deleted: boolean): PartyStorageError {
  return new PartyStorageError(
    'conflict',
    deleted
      ? `“${name}” was deleted on another device, so this change was not saved.`
      : `“${name}” was changed on another device, so this change was not saved. The latest version is shown; make your change again.`,
  );
}

export function createCloudPartyRepository(
  dependencies: CloudPartyRepositoryDependencies,
): PartyLibraryRepository {
  const { api } = dependencies;
  const now = dependencies.now ?? Date.now;
  const createKey = dependencies.createIdempotencyKey ?? defaultIdempotencyKey;
  const listeners = new Set<() => void>();
  /** Last committed server representation, by party id. */
  const committed = new Map<string, CloudParty>();
  let activePartyId: string | null = null;
  let libraryRevision = 0;
  let snapshot: PartyLibrarySnapshot = SERVER_PARTY_LIBRARY_SNAPSHOT;
  let initialization: Promise<void> | null = null;
  let operationQueue: Promise<void> = Promise.resolve();
  let closed = false;

  function emit(): void {
    for (const listener of listeners) listener();
  }

  function setSnapshot(next: PartyLibrarySnapshot): void {
    if (closed) return;
    snapshot = Object.freeze(next);
    emit();
  }

  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = operationQueue.then(operation, operation);
    operationQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  /** The library the tools see, derived only from committed server state. */
  function committedLibrary(): PartyLibrary {
    const parties: PartyProfile[] = [...committed.values()]
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
      .map(cloudPartyToProfile);
    const available = parties.filter((party) => party.archivedAt === undefined);
    if (!activePartyId || !available.some((party) => party.id === activePartyId)) {
      activePartyId = available.at(-1)?.id ?? null;
    }
    libraryRevision += 1;
    return {
      version: PARTY_LIBRARY_VERSION,
      revision: libraryRevision,
      activePartyId,
      parties,
    };
  }

  function publishCommitted(
    overrides: Partial<Omit<PartyLibrarySnapshot, 'library'>> = {},
  ): void {
    setSnapshot({
      library: freezeLibrary(committedLibrary()),
      status: 'saved',
      hydrated: true,
      lastSavedAt: snapshot.lastSavedAt,
      error: null,
      ...overrides,
    });
  }

  function setLoadFailure(error: PartyStorageError): void {
    setSnapshot({
      ...snapshot,
      status: error.code === 'unauthorized' || error.code === 'forbidden' ? 'unavailable' : 'error',
      hydrated: true,
      error,
    });
  }

  async function loadAll(): Promise<void> {
    const summaries = await api.list();
    const stale = summaries.filter((summary) => committed.get(summary.id)?.revision !== summary.revision);
    const fresh = await mapLimited(stale, dependencies.loadConcurrency ?? 6, (summary) => api.get(summary.id)
      .catch((error: unknown) => {
        // Deleted between the list and the read: skip it.
        if (error instanceof CloudPartyApiError && error.code === 'not-found') return null;
        throw error;
      }));
    const listed = new Set(summaries.map((summary) => summary.id));
    for (const id of [...committed.keys()]) {
      if (!listed.has(id)) committed.delete(id);
    }
    for (const party of fresh) {
      if (party) committed.set(party.id, party);
    }
  }

  async function initializeNow(): Promise<void> {
    try {
      await loadAll();
      publishCommitted();
    } catch (error) {
      setLoadFailure(toStorageError(error, 'Campaign parties could not be loaded.'));
    }
  }

  function initialize(): Promise<void> {
    if (initialization) return initialization;
    setSnapshot({ ...snapshot, status: 'loading', error: null });
    initialization = enqueue(initializeNow);
    return initialization;
  }

  async function refreshNow(): Promise<void> {
    try {
      await loadAll();
      // A refresh preserves an unresolved conflict message until the next save.
      publishCommitted({ error: snapshot.error?.code === 'conflict' ? snapshot.error : null });
    } catch (error) {
      setLoadFailure(toStorageError(error, 'Campaign parties could not be refreshed.'));
    }
  }

  async function refresh(): Promise<void> {
    await initialize();
    await enqueue(refreshNow);
  }

  /** Reload one party after the server rejected a stale write. */
  async function reconcile(partyId: string): Promise<boolean> {
    try {
      committed.set(partyId, await api.get(partyId));
      return true;
    } catch (error) {
      if (error instanceof CloudPartyApiError && error.code === 'not-found') {
        committed.delete(partyId);
        return false;
      }
      throw error;
    }
  }

  async function commitCandidate(candidate: PartyLibrary): Promise<void> {
    const idMap = new Map<string, string>();
    const candidateIds = new Set(candidate.parties.map((party) => party.id));

    for (const profile of candidate.parties) {
      const previous = committed.get(profile.id);
      if (!previous) {
        const { party: created } = await api.create(profileToCloudInput(profile), createKey());
        committed.set(created.id, created);
        idMap.set(profile.id, created.id);
        continue;
      }
      if (!cloudInputChanged(profile, previous)) continue;
      try {
        committed.set(
          previous.id,
          await api.update(previous.id, previous.revision, profileToCloudInput(profile, previous)),
        );
      } catch (error) {
        if (error instanceof CloudPartyApiError && (error.code === 'conflict' || error.code === 'not-found')) {
          const exists = await reconcile(previous.id);
          throw conflictError(previous.name, !exists);
        }
        throw error;
      }
    }

    for (const previous of [...committed.values()]) {
      if (candidateIds.has(previous.id) || [...idMap.values()].includes(previous.id)) continue;
      try {
        await api.remove(previous.id, previous.revision);
        committed.delete(previous.id);
      } catch (error) {
        if (error instanceof CloudPartyApiError && error.code === 'not-found') {
          committed.delete(previous.id);
          continue;
        }
        if (error instanceof CloudPartyApiError && error.code === 'conflict') {
          await reconcile(previous.id);
          throw conflictError(previous.name, false);
        }
        throw error;
      }
    }

    const nextActive = candidate.activePartyId;
    activePartyId = nextActive ? idMap.get(nextActive) ?? nextActive : null;
  }

  async function update(
    transform: (current: PartyLibrary) => PartyLibrary,
  ): Promise<PartyWriteResult> {
    await initialize();
    return enqueue(async () => {
      if (!snapshot.library) {
        return {
          ok: false,
          error: snapshot.error ?? new PartyStorageError('unavailable', 'Campaign parties are not available.'),
        };
      }
      const base = snapshot.library;
      let candidate: PartyLibrary;
      try {
        candidate = transform(clonePartyLibrary(base));
      } catch (error) {
        return { ok: false, error: toStorageError(error, 'The party change could not be prepared.') };
      }
      if (!isPartyLibrary(candidate) || candidate.version !== PARTY_LIBRARY_VERSION) {
        const error = new PartyStorageError('invalid-document', 'The party change contains invalid fields and was not saved.');
        setSnapshot({ ...snapshot, status: 'error', error });
        return { ok: false, error };
      }

      // Optimistic: show the edit while the server commits it.
      setSnapshot({
        library: freezeLibrary({ ...candidate, revision: base.revision }),
        status: 'saving',
        hydrated: true,
        lastSavedAt: snapshot.lastSavedAt,
        error: null,
      });

      try {
        await commitCandidate(candidate);
        publishCommitted({ lastSavedAt: now() });
        return { ok: true };
      } catch (error) {
        const normalized = toStorageError(error, 'The party change could not be saved to the campaign.');
        // Roll the optimistic view back to what the server has committed,
        // including any commands in this batch that already succeeded.
        publishCommitted({ status: 'error', error: normalized });
        return { ok: false, error: normalized };
      }
    });
  }

  async function retry(): Promise<void> {
    if (!snapshot.library) {
      initialization = null;
      await initialize();
      return;
    }
    await enqueue(async () => {
      try {
        await loadAll();
        publishCommitted();
      } catch (error) {
        setLoadFailure(toStorageError(error, 'Campaign parties could not be refreshed.'));
      }
    });
  }

  const unsubscribeVisibility = dependencies.subscribeToVisibility?.(() => {
    if (closed || !initialization || snapshot.status === 'saving') return;
    void enqueue(refreshNow);
  });

  return {
    getSnapshot: () => snapshot,
    getServerSnapshot: () => SERVER_PARTY_LIBRARY_SNAPSHOT,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    initialize,
    update,
    refresh,
    retry,
    close() {
      if (closed) return;
      closed = true;
      unsubscribeVisibility?.();
      listeners.clear();
    },
  };
}
