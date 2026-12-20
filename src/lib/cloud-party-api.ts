// ─── CF-3.3 Cloud Party client ──────────────────────────────────
// Browser-side contract for /api/v1/campaigns/:campaignId/parties. D1 is the
// source of truth; this module only shapes requests and responses. Every
// write carries the revision the client last read (If-Match) or a retry-safe
// Idempotency-Key, so a stale tab cannot silently overwrite a newer commit.

import type { PartyCombatOverrides, PartyMemberProfile, PartyProfile } from './party';

export interface CloudPartyCharacter {
  id: string;
  name: string;
  playerName?: string;
  level: number;
  templateId: string;
  classLabel?: string;
  initiativeBonus?: number;
  passivePerception?: number;
  notes?: string;
  isActive: boolean;
  overrides?: PartyCombatOverrides;
  createdAt: number;
  updatedAt: number;
}

export interface CloudPartySummary {
  id: string;
  campaignId: string;
  name: string;
  revision: number;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
  characterCount: number;
}

export interface CloudParty extends Omit<CloudPartySummary, 'characterCount'> {
  characters: CloudPartyCharacter[];
}

export interface CloudPartyCharacterInput {
  id?: string;
  name: string;
  playerName?: string;
  level: number;
  templateId: string;
  classLabel?: string;
  initiativeBonus?: number;
  passivePerception?: number;
  notes?: string;
  isActive?: boolean;
  overrides?: PartyCombatOverrides;
}

export interface CloudPartyInput {
  name: string;
  archived?: boolean;
  characters: CloudPartyCharacterInput[];
}

export type CloudPartyErrorCode =
  | 'conflict'
  | 'key-reused'
  | 'not-found'
  | 'unauthorized'
  | 'forbidden'
  | 'invalid'
  | 'unavailable'
  | 'network';

export class CloudPartyApiError extends Error {
  constructor(
    public readonly code: CloudPartyErrorCode,
    message: string,
    public readonly status: number,
    public readonly problemCode?: string,
  ) {
    super(message);
    this.name = 'CloudPartyApiError';
  }
}

export interface CloudPartyApi {
  list(): Promise<CloudPartySummary[]>;
  get(partyId: string): Promise<CloudParty>;
  /** `replayed` is true when this key had already created the party. */
  create(input: CloudPartyInput, idempotencyKey: string): Promise<{ party: CloudParty; replayed: boolean }>;
  update(partyId: string, revision: number, input: CloudPartyInput): Promise<CloudParty>;
  remove(partyId: string, revision: number): Promise<void>;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export function cloudPartyEtag(partyId: string, revision: number): string {
  return `W/"${partyId}:${revision}"`;
}

function codeForStatus(status: number, problemCode: string | undefined): CloudPartyErrorCode {
  if (status === 412 || problemCode === 'REVISION_CONFLICT') return 'conflict';
  if (problemCode === 'IDEMPOTENCY_KEY_REUSED') return 'key-reused';
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not-found';
  if (status === 400 || status === 409 || status === 413 || status === 415 || status === 422 || status === 428) {
    return 'invalid';
  }
  return 'unavailable';
}

async function problemFrom(response: Response): Promise<CloudPartyApiError> {
  let problem: { code?: string; detail?: string; title?: string } | undefined;
  try {
    problem = await response.json() as typeof problem;
  } catch {
    // A platform failure may not return problem JSON.
  }
  const code = codeForStatus(response.status, problem?.code);
  const fallback = code === 'unauthorized'
    ? 'Your session has ended. Sign in again to save campaign parties.'
    : code === 'forbidden'
      ? 'Your campaign role cannot change parties.'
      : 'The campaign party service could not complete the request.';
  return new CloudPartyApiError(
    code,
    problem?.detail ?? problem?.title ?? fallback,
    response.status,
    problem?.code,
  );
}

export function createCloudPartyApi(
  campaignId: string,
  fetcher: FetchLike = (input, init) => fetch(input, init),
): CloudPartyApi {
  // trailingSlash: true would otherwise answer every call with a 308 first.
  const base = `/api/v1/campaigns/${encodeURIComponent(campaignId)}/parties/`;
  const partyPath = (partyId: string) => `${base}${encodeURIComponent(partyId)}/`;

  async function send(path: string, init: RequestInit = {}): Promise<Response> {
    let response: Response;
    try {
      response = await fetcher(path, {
        cache: 'no-store',
        credentials: 'same-origin',
        ...init,
        headers: {
          accept: 'application/json',
          ...(init.body ? { 'content-type': 'application/json' } : {}),
          ...init.headers,
        },
      });
    } catch (error) {
      throw new CloudPartyApiError(
        'network',
        error instanceof Error && error.message
          ? `The campaign could not be reached: ${error.message}`
          : 'The campaign could not be reached. Check your connection and retry.',
        0,
      );
    }
    if (!response.ok) throw await problemFrom(response);
    return response;
  }

  return {
    async list() {
      const response = await send(`${base}?archived=include`);
      const body = await response.json() as { items: CloudPartySummary[] };
      return body.items;
    },
    async get(partyId) {
      const response = await send(partyPath(partyId));
      return (await response.json() as { party: CloudParty }).party;
    },
    async create(input, idempotencyKey) {
      const response = await send(base, {
        method: 'POST',
        headers: { 'idempotency-key': idempotencyKey },
        body: JSON.stringify(input),
      });
      return {
        party: (await response.json() as { party: CloudParty }).party,
        replayed: response.headers.get('idempotent-replayed') === 'true',
      };
    },
    async update(partyId, revision, input) {
      const response = await send(partyPath(partyId), {
        method: 'PUT',
        headers: { 'if-match': cloudPartyEtag(partyId, revision) },
        body: JSON.stringify(input),
      });
      return (await response.json() as { party: CloudParty }).party;
    },
    async remove(partyId, revision) {
      await send(partyPath(partyId), {
        method: 'DELETE',
        headers: { 'if-match': cloudPartyEtag(partyId, revision) },
      });
    },
  };
}

// ─── Shape adapters ─────────────────────────────────────────────
// The tools consume PartyProfile. Benched characters (isActive=false) have no
// PartyProfile equivalent yet, so they stay out of the roster and are sent
// back unchanged on every write instead of being dropped.

function definedEntries<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null),
  ) as T;
}

function memberFromCharacter(character: CloudPartyCharacter): PartyMemberProfile {
  return definedEntries({
    id: character.id,
    name: character.name,
    playerName: character.playerName,
    level: character.level,
    templateId: character.templateId,
    classLabel: character.classLabel,
    overrides: character.overrides && Object.keys(character.overrides).length > 0
      ? character.overrides
      : undefined,
    initiativeBonus: character.initiativeBonus,
    passivePerception: character.passivePerception,
    notes: character.notes,
  });
}

export function cloudPartyToProfile(party: CloudParty): PartyProfile {
  const updatedAt = Math.max(party.updatedAt, party.createdAt, party.archivedAt ?? 0);
  return {
    id: party.id,
    name: party.name,
    createdAt: party.createdAt,
    updatedAt,
    ...(party.archivedAt !== null ? { archivedAt: Math.max(party.archivedAt, party.createdAt) } : {}),
    members: party.characters
      .filter((character) => character.isActive)
      .map(memberFromCharacter),
  };
}

function characterInput(
  member: PartyMemberProfile,
  knownIds: ReadonlySet<string>,
): CloudPartyCharacterInput {
  return definedEntries({
    id: knownIds.has(member.id) ? member.id : undefined,
    name: member.name,
    playerName: member.playerName,
    level: member.level,
    templateId: member.templateId,
    classLabel: member.classLabel,
    initiativeBonus: member.initiativeBonus,
    passivePerception: member.passivePerception,
    notes: member.notes,
    isActive: true,
    overrides: member.overrides,
  });
}

function benchedInput(character: CloudPartyCharacter): CloudPartyCharacterInput {
  return { ...characterInput(memberFromCharacter(character), new Set([character.id])), isActive: false };
}

/**
 * The full replacement document for a party. Character IDs are sent only for
 * characters the server already holds in this party; anything else is new.
 */
export function profileToCloudInput(
  profile: PartyProfile,
  previous?: CloudParty,
): CloudPartyInput {
  const knownIds = new Set(previous?.characters.map((character) => character.id) ?? []);
  return {
    name: profile.name.trim(),
    archived: profile.archivedAt !== undefined,
    characters: [
      ...profile.members.map((member) => characterInput(member, knownIds)),
      ...(previous?.characters.filter((character) => !character.isActive).map(benchedInput) ?? []),
    ],
  };
}

function stable(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) => (
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => a.localeCompare(b)))
      : entry
  ));
}

/** True when the edit would change what the server stores. */
export function cloudInputChanged(profile: PartyProfile, previous: CloudParty): boolean {
  return stable(profileToCloudInput(profile, previous))
    !== stable(profileToCloudInput(cloudPartyToProfile(previous), previous));
}
