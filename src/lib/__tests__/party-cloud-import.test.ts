import { describe, expect, it } from 'vitest';
import {
  importBrowserParties,
  importIdempotencyKey,
  planBrowserImport,
  undoBrowserImport,
} from '@/lib/party-cloud-import';
import { PARTY_LIBRARY_VERSION, type PartyLibrary, type PartyProfile } from '@/lib/party';
import type { LegacyPartyReadResult } from '@/lib/party-migration';
import { FakePartyServer } from './fake-party-server';

const noLegacy = (): LegacyPartyReadResult => ({ ok: false, message: 'no legacy data' });

function party(id: string, name: string, extra: Partial<PartyProfile> = {}): PartyProfile {
  return {
    id,
    name,
    createdAt: 100,
    updatedAt: 200,
    members: [{ id: `${id}-m1`, name: 'Mira', level: 3, templateId: 'fighter-champion' }],
    ...extra,
  };
}

function library(parties: PartyProfile[]): PartyLibrary {
  return {
    version: PARTY_LIBRARY_VERSION,
    revision: 4,
    activePartyId: parties.find((entry) => entry.archivedAt === undefined)?.id ?? null,
    parties,
  };
}

describe('planBrowserImport', () => {
  it('previews valid parties and leaves archived ones unselected', () => {
    const plan = planBrowserImport(library([
      party('p1', 'Heroes'),
      party('p2', 'Old crew', { archivedAt: 150 }),
    ]), noLegacy);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.candidates.map((c) => [c.party.name, c.selectedByDefault])).toEqual([
      ['Heroes', true],
      ['Old crew', false],
    ]);
  });

  it('refuses a future-version document', () => {
    const plan = planBrowserImport({ ...library([party('p1', 'Heroes')]), version: 99 }, noLegacy);
    expect(plan).toMatchObject({ ok: false, reason: 'future-version' });
  });

  it('refuses an invalid document', () => {
    const plan = planBrowserImport({ version: PARTY_LIBRARY_VERSION, parties: 'nope' }, noLegacy);
    expect(plan).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('reports unavailable legacy storage when there is no document', () => {
    expect(planBrowserImport(undefined, noLegacy)).toMatchObject({ ok: false, reason: 'unavailable' });
  });
});

describe('importBrowserParties', () => {
  it('copies parties with server-issued IDs', async () => {
    const server = new FakePartyServer();
    const result = await importBrowserParties(server.api, 'campaign-1', [party('p1', 'Heroes')]);
    expect(result.error).toBeNull();
    expect(result.imported).toHaveLength(1);
    expect(result.imported[0].alreadyImported).toBe(false);
    const stored = [...server.parties.values()][0];
    expect(stored.name).toBe('Heroes');
    expect(stored.characters[0].id).not.toBe('p1-m1');
  });

  it('does not duplicate when the same import runs twice', async () => {
    const server = new FakePartyServer();
    await importBrowserParties(server.api, 'campaign-1', [party('p1', 'Heroes')]);
    const again = await importBrowserParties(server.api, 'campaign-1', [party('p1', 'Heroes')]);
    expect(server.parties.size).toBe(1);
    expect(again.imported[0].alreadyImported).toBe(true);
  });

  it('derives a different key for another campaign or changed content', async () => {
    const base = await importIdempotencyKey('c1', party('p1', 'Heroes'));
    expect(await importIdempotencyKey('c1', party('p1', 'Heroes'))).toBe(base);
    expect(await importIdempotencyKey('c2', party('p1', 'Heroes'))).not.toBe(base);
    expect(await importIdempotencyKey('c1', party('p1', 'Heroes II'))).not.toBe(base);
    expect(base).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
  });

  it('can import again after an undo', async () => {
    const server = new FakePartyServer();
    const first = await importBrowserParties(server.api, 'campaign-1', [party('p1', 'Heroes')]);
    await undoBrowserImport(server.api, first.imported);
    expect(server.parties.size).toBe(0);
    const again = await importBrowserParties(server.api, 'campaign-1', [party('p1', 'Heroes')], {
      createRetryKey: () => 'browser-import:retry-0001',
    });
    expect(again.error).toBeNull();
    expect(server.parties.size).toBe(1);
  });

  it('stops at the first failure and keeps what already imported', async () => {
    const server = new FakePartyServer();
    const create = server.api.create;
    let calls = 0;
    server.api.create = async (input, key) => {
      calls += 1;
      if (calls === 2) throw new Error('boom');
      return create(input, key);
    };
    const result = await importBrowserParties(server.api, 'campaign-1', [
      party('p1', 'First'),
      party('p2', 'Second'),
      party('p3', 'Third'),
    ]);
    expect(result.imported.map((entry) => entry.party.name)).toEqual(['First']);
    expect(result.failedPartyName).toBe('Second');
    expect(server.parties.size).toBe(1);
  });
});

describe('undoBrowserImport', () => {
  it('removes only parties this run created and that nobody has changed', async () => {
    const server = new FakePartyServer();
    const earlier = await importBrowserParties(server.api, 'campaign-1', [party('p1', 'Earlier')]);
    const run = await importBrowserParties(server.api, 'campaign-1', [
      party('p1', 'Earlier'),
      party('p2', 'Edited since'),
      party('p3', 'Untouched'),
    ]);
    const edited = run.imported.find((entry) => entry.party.name === 'Edited since')!;
    server.externalEdit(edited.party.id, (input) => ({ ...input, name: 'Edited since!' }));

    const undo = await undoBrowserImport(server.api, run.imported);
    expect(undo.removed).toEqual(['Untouched']);
    expect(undo.kept).toEqual([{ name: 'Edited since', reason: 'changed' }]);
    expect([...server.parties.values()].map((entry) => entry.name).sort()).toEqual(['Earlier', 'Edited since!']);
    expect(server.parties.has(earlier.imported[0].party.id)).toBe(true);
  });
});
