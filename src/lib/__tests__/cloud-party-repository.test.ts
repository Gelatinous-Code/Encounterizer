import { describe, expect, it } from 'vitest';
import {
  CloudPartyApiError,
  cloudPartyEtag,
  cloudPartyToProfile,
  createCloudPartyApi,
  profileToCloudInput,
  type CloudParty,
  type CloudPartyApi,
  type CloudPartyInput,
} from '@/lib/cloud-party-api';
import { createCloudPartyRepository } from '@/lib/cloud-party-repository';
import { FakePartyServer } from './fake-party-server';
import { archiveParty, renameParty } from '@/lib/party-manager';
import type { PartyLibrary } from '@/lib/party';

let keySeq = 0;
function repositoryFor(server: FakePartyServer) {
  return createCloudPartyRepository({
    api: server.api,
    now: () => 5_000,
    createIdempotencyKey: () => `key-${++keySeq}`,
  });
}

function addParty(name: string) {
  return (library: PartyLibrary): PartyLibrary => ({
    ...library,
    activePartyId: 'party-local-new',
    parties: [...library.parties, {
      id: 'party-local-new',
      name,
      createdAt: 4_000,
      updatedAt: 4_000,
      members: [{ id: 'member-local-1', name: 'Mira', level: 3, templateId: 'fighter-champion' }],
    }],
  });
}

describe('cloud party repository', () => {
  it('loads every committed party from the server', async () => {
    const server = new FakePartyServer();
    const seeded = server.seed('Heroes', [{ name: 'Ash', level: 4, templateId: 'wizard-evoker' }]);
    const repository = repositoryFor(server);
    await repository.initialize();

    const { library, status, hydrated } = repository.getSnapshot();
    expect(hydrated).toBe(true);
    expect(status).toBe('saved');
    expect(library?.activePartyId).toBe(seeded.id);
    expect(library?.parties[0].members).toEqual([
      { id: seeded.characters[0].id, name: 'Ash', level: 4, templateId: 'wizard-evoker' },
    ]);
  });

  it('creates a party with an idempotency key and adopts the server IDs', async () => {
    const server = new FakePartyServer();
    const repository = repositoryFor(server);
    await repository.initialize();

    const result = await repository.update(addParty('New crew'));
    expect(result.ok).toBe(true);
    const library = repository.getSnapshot().library!;
    const created = [...server.parties.values()][0];
    expect(server.calls).toContain(`create key-${keySeq}`);
    expect(library.activePartyId).toBe(created.id);
    expect(library.parties[0].members[0].id).toBe(created.characters[0].id);
    expect(library.parties[0].members[0].id).not.toBe('member-local-1');
  });

  it('sends the last-read revision and only the changed party', async () => {
    const server = new FakePartyServer();
    const first = server.seed('First');
    const second = server.seed('Second');
    const repository = repositoryFor(server);
    await repository.initialize();
    server.calls = [];

    const result = await repository.update((library) => renameParty(library, second.id, 'Renamed', 6_000));
    expect(result.ok).toBe(true);
    expect(server.calls).toEqual([`update ${second.id}@1`]);
    expect(server.parties.get(second.id)?.name).toBe('Renamed');
    expect(server.parties.get(first.id)?.revision).toBe(1);
  });

  it('switching the active party sends nothing to the server', async () => {
    const server = new FakePartyServer();
    const first = server.seed('First');
    server.seed('Second');
    const repository = repositoryFor(server);
    await repository.initialize();
    server.calls = [];

    const result = await repository.update((library) => ({ ...library, activePartyId: first.id }));
    expect(result.ok).toBe(true);
    expect(server.calls).toEqual([]);
    expect(repository.getSnapshot().library?.activePartyId).toBe(first.id);
  });

  it('never overwrites a change committed by another device', async () => {
    const server = new FakePartyServer();
    const party = server.seed('Heroes');
    const repository = repositoryFor(server);
    await repository.initialize();

    server.externalEdit(party.id, (input) => ({ ...input, name: 'Renamed on tablet' }));
    const result = await repository.update((library) => renameParty(library, party.id, 'Renamed on laptop', 6_000));

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('conflict');
    expect(server.parties.get(party.id)?.name).toBe('Renamed on tablet');
    const snapshot = repository.getSnapshot();
    expect(snapshot.status).toBe('error');
    expect(snapshot.library?.parties[0].name).toBe('Renamed on tablet');

    // Applying the edit again against the reloaded revision succeeds.
    const retried = await repository.update((library) => renameParty(library, party.id, 'Renamed on laptop', 7_000));
    expect(retried.ok).toBe(true);
    expect(server.parties.get(party.id)?.revision).toBe(3);
  });

  it('reports a party deleted elsewhere instead of recreating it', async () => {
    const server = new FakePartyServer();
    const party = server.seed('Heroes');
    const repository = repositoryFor(server);
    await repository.initialize();
    server.parties.delete(party.id);

    const result = await repository.update((library) => renameParty(library, party.id, 'Ghost', 6_000));
    expect(result.error?.code).toBe('conflict');
    expect(server.parties.size).toBe(0);
    expect(repository.getSnapshot().library?.parties).toEqual([]);
  });

  it('archives and deletes through revision-checked commands', async () => {
    const server = new FakePartyServer();
    const keep = server.seed('Keep');
    const drop = server.seed('Drop');
    const repository = repositoryFor(server);
    await repository.initialize();

    expect((await repository.update((library) => archiveParty(library, keep.id, 6_000))).ok).toBe(true);
    expect(server.parties.get(keep.id)?.archivedAt).not.toBeNull();

    server.calls = [];
    const removed = await repository.update((library) => ({
      ...library,
      parties: library.parties.filter((party) => party.id !== drop.id),
      activePartyId: null,
    }));
    expect(removed.ok).toBe(true);
    expect(server.calls).toEqual([`delete ${drop.id}@1`]);
    expect(server.parties.has(drop.id)).toBe(false);
  });

  it('keeps benched characters the roster cannot show', async () => {
    const server = new FakePartyServer();
    const party = server.seed('Heroes', [
      { name: 'Active', level: 3, templateId: 'fighter-champion' },
      { name: 'Benched', level: 3, templateId: 'rogue-thief', isActive: false },
    ]);
    const repository = repositoryFor(server);
    await repository.initialize();
    expect(repository.getSnapshot().library?.parties[0].members.map((member) => member.name)).toEqual(['Active']);

    await repository.update((library) => renameParty(library, party.id, 'Heroes II', 6_000));
    expect(server.parties.get(party.id)?.characters.map((character) => [character.name, character.isActive]))
      .toEqual([['Active', true], ['Benched', false]]);
  });

  it('refresh picks up another device’s changes', async () => {
    const server = new FakePartyServer();
    const party = server.seed('Heroes');
    const repository = repositoryFor(server);
    await repository.initialize();
    server.externalEdit(party.id, (input) => ({
      ...input,
      characters: [{ name: 'Newcomer', level: 2, templateId: 'cleric-life' }],
    }));
    server.seed('Second party');

    await repository.refresh();
    const library = repository.getSnapshot().library!;
    expect(library.parties.map((entry) => entry.name)).toEqual(['Heroes', 'Second party']);
    expect(library.parties[0].members.map((member) => member.name)).toEqual(['Newcomer']);
  });

  it('rolls back the optimistic view when the server rejects the write', async () => {
    const server = new FakePartyServer();
    const party = server.seed('Heroes');
    server.api.update = async () => {
      throw new CloudPartyApiError('forbidden', 'Your campaign role cannot perform this action.', 403);
    };
    const repository = repositoryFor(server);
    await repository.initialize();

    const result = await repository.update((library) => renameParty(library, party.id, 'Nope', 6_000));
    expect(result.error?.code).toBe('forbidden');
    expect(repository.getSnapshot().library?.parties[0].name).toBe('Heroes');
  });

  it('surfaces load failures without inventing an empty library', async () => {
    const server = new FakePartyServer();
    server.api.list = async () => {
      throw new CloudPartyApiError('unauthorized', 'Sign in again.', 401);
    };
    const repository = repositoryFor(server);
    await repository.initialize();
    const snapshot = repository.getSnapshot();
    expect(snapshot.library).toBeNull();
    expect(snapshot.status).toBe('unavailable');
    expect(snapshot.error?.code).toBe('unauthorized');
  });
});

describe('cloud party HTTP client', () => {
  it('sends If-Match, Idempotency-Key, and JSON bodies', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const party = { id: 'p1', campaignId: 'c1', name: 'A', revision: 2, archivedAt: null, createdAt: 1, updatedAt: 1, characters: [] };
    const api = createCloudPartyApi('c1', async (url, init) => {
      requests.push({ url, init });
      return new Response(JSON.stringify({ party }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    await api.update('p1', 2, { name: 'A', characters: [] });
    await api.create({ name: 'A', characters: [] }, 'key-12345678');

    expect(requests[0].url).toBe('/api/v1/campaigns/c1/parties/p1/');
    expect(requests[0].init?.method).toBe('PUT');
    expect((requests[0].init?.headers as Record<string, string>)['if-match']).toBe(cloudPartyEtag('p1', 2));
    expect((requests[1].init?.headers as Record<string, string>)['idempotency-key']).toBe('key-12345678');
    expect((requests[1].init?.headers as Record<string, string>)['content-type']).toBe('application/json');
  });

  it('maps a 412 problem to a conflict', async () => {
    const api = createCloudPartyApi('c1', async () => new Response(
      JSON.stringify({ code: 'REVISION_CONFLICT', detail: 'This party changed since you loaded it.' }),
      { status: 412, headers: { 'content-type': 'application/problem+json' } },
    ));
    await expect(api.remove('p1', 1)).rejects.toMatchObject({ code: 'conflict', status: 412 });
  });

  it('maps a network failure', async () => {
    const api = createCloudPartyApi('c1', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(api.list()).rejects.toMatchObject({ code: 'network' });
  });
});

describe('cloud party adapters', () => {
  it('omits character IDs the party does not already hold', () => {
    const previous: CloudParty = {
      id: 'p1', campaignId: 'c1', name: 'A', revision: 1, archivedAt: null, createdAt: 1, updatedAt: 1,
      characters: [{ id: 'c-1', name: 'Old', level: 1, templateId: 'fighter-champion', isActive: true, createdAt: 1, updatedAt: 1 }],
    };
    const input = profileToCloudInput({
      id: 'p1', name: ' A ', createdAt: 1, updatedAt: 2,
      members: [
        { id: 'c-1', name: 'Old', level: 2, templateId: 'fighter-champion' },
        { id: 'member-local', name: 'New', level: 1, templateId: 'cleric-life' },
      ],
    }, previous);
    expect(input.name).toBe('A');
    expect(input.archived).toBe(false);
    expect(input.characters.map((character) => character.id)).toEqual(['c-1', undefined]);
  });
});
