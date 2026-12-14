// ─── CF-3.5 One-time browser → campaign party import ───────────
// Temporary migration path. Reads the browser Party Library read-only,
// previews the valid parties, copies the chosen ones into a campaign, and can
// undo exactly the parties this run created. Nothing here writes to browser
// storage, and nothing else in the app depends on this module, so it can be
// deleted once browser parties are retired.
//
// Safety rules:
// - An invalid or future-version browser document imports nothing.
// - Every party is re-validated here and again by the server's Zod schema.
// - Each party's Idempotency-Key is derived from the campaign, the browser
//   party ID, and its content, so re-running an identical import (a double
//   click, a retry after a dropped connection, a second tab) returns the party
//   that already exists instead of making a duplicate.
// - Undo deletes only parties this run created (not replays), and only at the
//   revision it created them, so a party someone has since edited is kept.

import {
  CloudPartyApiError,
  profileToCloudInput,
  type CloudParty,
  type CloudPartyApi,
} from './cloud-party-api';
import {
  isPartyProfile,
  migratePartyLibraryDocument,
  type PartyProfile,
} from './party';
import {
  migrateLegacyPartyData,
  type LegacyPartyReadResult,
} from './party-migration';

export interface ImportCandidate {
  party: PartyProfile;
  /** Archived parties are listed but not selected by default. */
  selectedByDefault: boolean;
}

export type ImportPlan =
  | { ok: true; candidates: ImportCandidate[] }
  | { ok: false; reason: 'invalid' | 'future-version' | 'unavailable'; message: string };

/**
 * Build the preview from what the browser holds, without writing anything.
 * `stored` is the IndexedDB document (undefined when there is none); the
 * legacy localStorage roster is only consulted when there is no document.
 */
export function planBrowserImport(
  stored: unknown,
  readLegacy: () => LegacyPartyReadResult,
  now = Date.now(),
): ImportPlan {
  let parties: PartyProfile[];
  if (stored !== undefined) {
    const parsed = migratePartyLibraryDocument(stored, now);
    if (!parsed.ok) {
      return {
        ok: false,
        reason: parsed.reason,
        message: parsed.reason === 'future-version'
          ? 'This browser holds parties from a newer version of Encounterizer. Nothing was imported; reload the page to update first.'
          : `The parties in this browser could not be read, so nothing was imported. ${parsed.message}`,
      };
    }
    parties = parsed.library.parties;
  } else {
    const legacy = readLegacy();
    if (!legacy.ok) return { ok: false, reason: 'unavailable', message: legacy.message };
    const migrated = migrateLegacyPartyData(legacy.data, { now });
    if (!migrated.ok) return { ok: false, reason: 'invalid', message: migrated.message };
    parties = migrated.library.parties;
  }

  return {
    ok: true,
    candidates: parties
      .filter((party) => isPartyProfile(party))
      .map((party) => ({ party, selectedByDefault: party.archivedAt === undefined })),
  };
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Same campaign + same browser party + same content → same key. */
export async function importIdempotencyKey(campaignId: string, party: PartyProfile): Promise<string> {
  const digest = await sha256Hex(JSON.stringify({
    campaignId,
    browserPartyId: party.id,
    input: profileToCloudInput(party),
  }));
  return `browser-import:${digest.slice(0, 48)}`;
}

function retryKey(): string {
  return `browser-import:${globalThis.crypto.randomUUID()}`;
}

export interface ImportedParty {
  browserPartyId: string;
  party: CloudParty;
  /** True when an earlier identical import already created this party. */
  alreadyImported: boolean;
}

export interface ImportResult {
  imported: ImportedParty[];
  /** Set when the run stopped early; earlier parties stay imported. */
  error: CloudPartyApiError | Error | null;
  failedPartyName?: string;
}

export async function importBrowserParties(
  api: CloudPartyApi,
  campaignId: string,
  parties: readonly PartyProfile[],
  options: { createRetryKey?: () => string } = {},
): Promise<ImportResult> {
  const imported: ImportedParty[] = [];
  for (const party of parties) {
    // Defence in depth: callers pass parsed parties, but re-check before send.
    if (!isPartyProfile(party as unknown)) {
      const name = typeof (party as { name?: unknown }).name === 'string' ? party.name : 'A party';
      return {
        imported,
        error: new Error(`“${name}” has invalid fields and was not imported.`),
        failedPartyName: name,
      };
    }
    const input = profileToCloudInput(party);
    try {
      let result: { party: CloudParty; replayed: boolean };
      try {
        result = await api.create(input, await importIdempotencyKey(campaignId, party));
      } catch (error) {
        // The earlier import of this exact party was undone (soft-deleted), so
        // its key is spent. A fresh key imports it again.
        if (!(error instanceof CloudPartyApiError) || error.code !== 'key-reused') throw error;
        result = await api.create(input, (options.createRetryKey ?? retryKey)());
      }
      imported.push({ browserPartyId: party.id, party: result.party, alreadyImported: result.replayed });
    } catch (error) {
      return {
        imported,
        error: error instanceof Error ? error : new Error('The import stopped unexpectedly.'),
        failedPartyName: party.name,
      };
    }
  }
  return { imported, error: null };
}

export interface UndoResult {
  removed: string[];
  /** Parties changed since the import (or already gone elsewhere) are kept. */
  kept: Array<{ name: string; reason: 'changed' | 'failed' }>;
}

export async function undoBrowserImport(
  api: CloudPartyApi,
  imported: readonly ImportedParty[],
): Promise<UndoResult> {
  const result: UndoResult = { removed: [], kept: [] };
  for (const entry of imported) {
    if (entry.alreadyImported) continue;
    try {
      await api.remove(entry.party.id, entry.party.revision);
      result.removed.push(entry.party.name);
    } catch (error) {
      if (error instanceof CloudPartyApiError && error.code === 'not-found') {
        result.removed.push(entry.party.name);
      } else {
        result.kept.push({
          name: entry.party.name,
          reason: error instanceof CloudPartyApiError && error.code === 'conflict' ? 'changed' : 'failed',
        });
      }
    }
  }
  return result;
}
