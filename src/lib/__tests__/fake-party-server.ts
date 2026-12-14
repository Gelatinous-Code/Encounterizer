import {
  CloudPartyApiError,
  cloudPartyToProfile,
  profileToCloudInput,
  type CloudParty,
  type CloudPartyApi,
  type CloudPartyInput,
} from '@/lib/cloud-party-api';

// A tiny in-memory stand-in for the D1-backed party routes: revisions,
// If-Match compare-and-swap, idempotent create, and server-assigned IDs.
export class FakePartyServer {
  parties = new Map<string, CloudParty>();
  idempotency = new Map<string, string>();
  calls: string[] = [];
  private seq = 0;
  private clock = 1_000;

  private id(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${this.seq}`;
  }

  private materialize(input: CloudPartyInput, previous?: CloudParty): CloudParty {
    this.clock += 10;
    const now = this.clock;
    const known = new Map(previous?.characters.map((character) => [character.id, character]) ?? []);
    return {
      id: previous?.id ?? this.id('party'),
      campaignId: 'campaign-1',
      name: input.name,
      revision: (previous?.revision ?? 0) + 1,
      archivedAt: input.archived ? (previous?.archivedAt ?? now) : null,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
      characters: input.characters.map((character) => {
        const existing = character.id ? known.get(character.id) : undefined;
        if (character.id && !existing) throw new CloudPartyApiError('invalid', 'not in party', 422);
        const { isActive, ...rest } = character;
        return {
          ...rest,
          id: existing?.id ?? this.id('character'),
          isActive: isActive ?? true,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
      }),
    };
  }

  /** Another device commits a change directly. */
  externalEdit(partyId: string, change: (input: CloudPartyInput) => CloudPartyInput): void {
    const current = this.parties.get(partyId)!;
    this.parties.set(partyId, this.materialize(change(profileToCloudInput(cloudPartyToProfile(current), current)), current));
  }

  api: CloudPartyApi = {
    list: async () => {
      this.calls.push('list');
      return [...this.parties.values()].map(({ characters, ...party }) => ({
        ...party,
        characterCount: characters.length,
      }));
    },
    get: async (partyId) => {
      this.calls.push(`get ${partyId}`);
      const party = this.parties.get(partyId);
      if (!party) throw new CloudPartyApiError('not-found', 'Party not found.', 404);
      return structuredClone(party);
    },
    create: async (input, key) => {
      this.calls.push(`create ${key}`);
      const replay = this.idempotency.get(key);
      if (replay) {
        const prior = this.parties.get(replay);
        if (!prior) throw new CloudPartyApiError('key-reused', 'reused', 409, 'IDEMPOTENCY_KEY_REUSED');
        return { party: structuredClone(prior), replayed: true };
      }
      const party = this.materialize(input);
      this.parties.set(party.id, party);
      this.idempotency.set(key, party.id);
      return { party: structuredClone(party), replayed: false };
    },
    update: async (partyId, revision, input) => {
      this.calls.push(`update ${partyId}@${revision}`);
      const current = this.parties.get(partyId);
      if (!current) throw new CloudPartyApiError('not-found', 'Party not found.', 404);
      if (current.revision !== revision) throw new CloudPartyApiError('conflict', 'stale', 412, 'REVISION_CONFLICT');
      const next = this.materialize(input, current);
      this.parties.set(partyId, next);
      return structuredClone(next);
    },
    remove: async (partyId, revision) => {
      this.calls.push(`delete ${partyId}@${revision}`);
      const current = this.parties.get(partyId);
      if (!current) throw new CloudPartyApiError('not-found', 'Party not found.', 404);
      if (current.revision !== revision) throw new CloudPartyApiError('conflict', 'stale', 412, 'REVISION_CONFLICT');
      this.parties.delete(partyId);
    },
  };

  seed(name: string, characters: CloudPartyInput['characters'] = []): CloudParty {
    const party = this.materialize({ name, characters });
    this.parties.set(party.id, party);
    return party;
  }
}

