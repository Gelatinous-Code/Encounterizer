import { beforeAll, describe, expect, it } from 'vitest';

import {
  createUser,
  db,
  mutation,
  request,
  type TestUser,
} from './auth-requests';

type CharacterBody = {
  id?: string;
  name: string;
  level: number;
  templateId: string;
  playerName?: string;
  notes?: string;
  isActive?: boolean;
  overrides?: Record<string, unknown>;
};

type PartyBody = {
  name: string;
  archived?: boolean;
  characters: CharacterBody[];
};

type PartyResponse = {
  party: {
    id: string;
    campaignId: string;
    name: string;
    revision: number;
    archivedAt: number | null;
    characters: Array<CharacterBody & {
      id: string;
      isActive: boolean;
      createdAt: number;
      updatedAt: number;
    }>;
  };
};

const brindle: CharacterBody = {
  name: 'Brindle',
  playerName: 'Sam',
  level: 5,
  templateId: 'fighter-champion',
  notes: 'Owes the thieves guild 40 gp.',
  overrides: {
    ac: 19,
    maxHp: 52,
    saveBonuses: { dex: 1, con: 6, wis: 2 },
    avgDamagePerHit: 9.5,
  },
};
const quill: CharacterBody = { name: 'Quill', level: 5, templateId: 'wizard-evoker' };
const tamsin: CharacterBody = { name: 'Tamsin', level: 5, templateId: 'cleric-life', isActive: false };

function partiesPath(campaignId: string): string {
  return `/api/v1/campaigns/${campaignId}/parties`;
}

function partyPath(campaignId: string, partyId: string): string {
  return `${partiesPath(campaignId)}/${partyId}`;
}

function etag(partyId: string, revision: number): string {
  return `W/"${partyId}:${revision}"`;
}

// Every suite signs up from the same test address against one database, so
// reset Better Auth's signup throttle rather than tune it for tests.
async function createTestUser(name: string, email: string): Promise<TestUser> {
  await db.prepare('DELETE FROM rateLimit').run();
  return createUser(name, email);
}

async function createCampaign(user: TestUser, name: string): Promise<string> {
  const response = await mutation('/api/v1/campaigns', 'POST', { name }, user.cookie);
  expect(response.status).toBe(201);
  return (await response.json<{ campaign: { id: string } }>()).campaign.id;
}

async function addMember(campaignId: string, user: TestUser, role: 'dm' | 'player'): Promise<void> {
  const now = Date.now();
  await db.prepare(
    `INSERT INTO campaignMembership (id, campaignId, userId, role, createdAt, updatedAt)
     VALUES (?1, ?2, ?3, ?4, ?5, ?5)`,
  ).bind(crypto.randomUUID(), campaignId, user.id, role, now).run();
}

async function createParty(
  user: TestUser,
  campaignId: string,
  body: PartyBody,
  key: string = crypto.randomUUID(),
): Promise<Response> {
  return mutation(partiesPath(campaignId), 'POST', body, user.cookie, { 'idempotency-key': key });
}

async function putParty(
  user: TestUser,
  campaignId: string,
  partyId: string,
  revision: number,
  body: PartyBody,
): Promise<Response> {
  return mutation(partyPath(campaignId, partyId), 'PUT', body, user.cookie, {
    'if-match': etag(partyId, revision),
  });
}

async function getParty(user: TestUser, campaignId: string, partyId: string): Promise<Response> {
  return request(partyPath(campaignId, partyId), { headers: { cookie: user.cookie } });
}

describe.sequential('CF-3 cloud parties: tenancy and revisions', () => {
  let owner: TestUser;
  let dm: TestUser;
  let player: TestUser;
  let outsider: TestUser;
  let campaignId: string;
  let outsiderCampaignId: string;
  let partyId: string;
  let characterIds: string[];

  beforeAll(async () => {
    owner = await createTestUser('Party Owner', 'party-owner@example.com');
    dm = await createTestUser('Party DM', 'party-dm@example.com');
    player = await createTestUser('Party Player', 'party-player@example.com');
    outsider = await createTestUser('Party Outsider', 'party-outsider@example.com');
    campaignId = await createCampaign(owner, 'Saltmarsh Run');
    outsiderCampaignId = await createCampaign(outsider, 'Elsewhere');
    await addMember(campaignId, dm, 'dm');
    await addMember(campaignId, player, 'player');
  });

  it('creates a party at revision 1 with an ETag, Location, and server-issued IDs', async () => {
    const response = await createParty(owner, campaignId, {
      name: 'The Lanternbearers',
      characters: [brindle, quill, tamsin],
    }, 'create-lanternbearers');
    expect(response.status).toBe(201);
    const { party } = await response.json<PartyResponse>();
    partyId = party.id;
    characterIds = party.characters.map((character) => character.id);

    expect(response.headers.get('etag')).toBe(etag(party.id, 1));
    expect(response.headers.get('idempotent-replayed')).toBeNull();
    expect(response.headers.get('location')).toBe(partyPath(campaignId, party.id));
    expect(party).toMatchObject({ campaignId, name: 'The Lanternbearers', revision: 1, archivedAt: null });
    expect(party.characters.map((character) => character.name)).toEqual(['Brindle', 'Quill', 'Tamsin']);
    expect(party.characters[0]).toMatchObject({
      playerName: 'Sam',
      notes: brindle.notes,
      isActive: true,
      overrides: brindle.overrides,
    });
    expect(party.characters[1]).not.toHaveProperty('overrides');
    expect(party.characters[2].isActive).toBe(false);
    for (const id of characterIds) expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('replays an exact create retry and rejects a reused key with different input', async () => {
    const replay = await createParty(owner, campaignId, {
      name: 'The Lanternbearers',
      characters: [brindle, quill, tamsin],
    }, 'create-lanternbearers');
    expect(replay.status).toBe(201);
    expect(replay.headers.get('idempotent-replayed')).toBe('true');
    expect((await replay.json<PartyResponse>()).party.id).toBe(partyId);

    const count = await db.prepare('SELECT count(*) AS count FROM party WHERE campaignId = ?1')
      .bind(campaignId).first<{ count: number }>();
    expect(count?.count).toBe(1);

    const reused = await createParty(owner, campaignId, {
      name: 'Something else',
      characters: [],
    }, 'create-lanternbearers');
    expect(reused.status).toBe(409);
    await expect(reused.json()).resolves.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('requires an Idempotency-Key to create', async () => {
    const response = await mutation(partiesPath(campaignId), 'POST', { name: 'No key', characters: [] }, owner.cookie);
    expect(response.status).toBe(428);
    await expect(response.json()).resolves.toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
  });

  it('rejects invalid party documents before they reach D1', async () => {
    const response = await createParty(owner, campaignId, {
      name: 'Too strong',
      characters: [{ ...quill, level: 21 }],
    });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ code: 'VALIDATION_FAILED' });

    const unknownField = await createParty(owner, campaignId, {
      name: 'Smuggled',
      characters: [],
      campaignId: outsiderCampaignId,
    } as PartyBody);
    expect(unknownField.status).toBe(400);
  });

  it('requires authentication', async () => {
    const response = await request(partiesPath(campaignId));
    expect(response.status).toBe(401);
  });

  it.each([
    ['list', () => request(partiesPath(campaignId), { headers: { cookie: outsider.cookie } })],
    ['read', () => getParty(outsider, campaignId, partyId)],
    ['update', () => putParty(outsider, campaignId, partyId, 1, { name: 'Hijacked', characters: [] })],
    ['delete', () => mutation(partyPath(campaignId, partyId), 'DELETE', undefined, outsider.cookie, {
      'if-match': etag(partyId, 1),
    })],
    ['create', () => createParty(outsider, campaignId, { name: 'Planted', characters: [] })],
  ])('returns a private 404 when a non-member tries to %s', async (_label, send) => {
    const response = await send();
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ code: 'CAMPAIGN_NOT_FOUND' });
  });

  it('fails closed when a party ID is replayed under a campaign the caller does belong to', async () => {
    const read = await getParty(outsider, outsiderCampaignId, partyId);
    expect(read.status).toBe(404);
    await expect(read.json()).resolves.toMatchObject({ code: 'PARTY_NOT_FOUND' });

    const write = await putParty(outsider, outsiderCampaignId, partyId, 1, { name: 'Hijacked', characters: [] });
    expect(write.status).toBe(404);

    const stored = await db.prepare('SELECT name, revision FROM party WHERE id = ?1')
      .bind(partyId).first<{ name: string; revision: number }>();
    expect(stored).toEqual({ name: 'The Lanternbearers', revision: 1 });
  });

  it('never lets a caller adopt a character from another campaign', async () => {
    const created = await createParty(outsider, outsiderCampaignId, { name: 'Raiders', characters: [quill] });
    const raiders = (await created.json<PartyResponse>()).party;

    const response = await putParty(outsider, outsiderCampaignId, raiders.id, 1, {
      name: 'Raiders',
      characters: [{ ...brindle, id: characterIds[0] }],
    });
    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toMatchObject({ code: 'CHARACTER_NOT_IN_PARTY' });

    const victim = await db.prepare('SELECT partyId, name FROM partyCharacter WHERE id = ?1')
      .bind(characterIds[0]).first<{ partyId: string; name: string }>();
    expect(victim).toEqual({ partyId, name: 'Brindle' });
  });

  it('gives players a read-only, player-safe projection', async () => {
    const list = await request(partiesPath(campaignId), { headers: { cookie: player.cookie } });
    expect(list.status).toBe(200);
    const listed = await list.json<{ items: Array<{ id: string; characterCount: number }>; page: unknown }>();
    expect(listed.items).toEqual([expect.objectContaining({ id: partyId, characterCount: 3 })]);
    expect(listed.page).toEqual({ nextCursor: null, hasMore: false });

    const read = await getParty(player, campaignId, partyId);
    expect(read.status).toBe(200);
    const { party } = await read.json<PartyResponse>();
    expect(party.characters[0]).not.toHaveProperty('notes');
    expect(party.characters[0].overrides).toEqual(brindle.overrides);

    const write = await putParty(player, campaignId, partyId, 1, { name: 'Player party', characters: [] });
    expect(write.status).toBe(403);
    await expect(write.json()).resolves.toMatchObject({ code: 'CAPABILITY_REQUIRED' });

    const create = await createParty(player, campaignId, { name: 'Player party', characters: [] });
    expect(create.status).toBe(403);
  });

  it('requires If-Match on update and delete', async () => {
    const update = await mutation(partyPath(campaignId, partyId), 'PUT', {
      name: 'No precondition',
      characters: [],
    }, owner.cookie);
    expect(update.status).toBe(428);
    await expect(update.json()).resolves.toMatchObject({ code: 'PRECONDITION_REQUIRED' });

    const remove = await mutation(partyPath(campaignId, partyId), 'DELETE', undefined, owner.cookie);
    expect(remove.status).toBe(428);
  });

  it('lets a DM reorder, edit, and remove characters while keeping their IDs', async () => {
    const [brindleId, quillId] = characterIds;
    const response = await putParty(dm, campaignId, partyId, 1, {
      name: 'The Lanternbearers',
      characters: [
        { ...quill, id: quillId, level: 6 },
        { ...brindle, id: brindleId, overrides: undefined },
        { name: 'Wren', level: 6, templateId: 'rogue-thief' },
      ],
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('etag')).toBe(etag(partyId, 2));
    const { party } = await response.json<PartyResponse>();
    expect(party.revision).toBe(2);
    expect(party.characters.map((character) => character.name)).toEqual(['Quill', 'Brindle', 'Wren']);
    expect(party.characters[0]).toMatchObject({ id: quillId, level: 6 });
    expect(party.characters[1].id).toBe(brindleId);
    expect(party.characters[1]).not.toHaveProperty('overrides');
    expect(party.characters.map((character) => character.id)).not.toContain(characterIds[2]);

    const updatedBy = await db.prepare('SELECT updatedByUserId FROM party WHERE id = ?1')
      .bind(partyId).first<{ updatedByUserId: string }>();
    expect(updatedBy?.updatedByUserId).toBe(dm.id);
    characterIds = party.characters.map((character) => character.id);
  });

  it('rejects a stale write with 412 and keeps the newer commit', async () => {
    // Two devices both loaded revision 2. The first save wins…
    const first = await putParty(owner, campaignId, partyId, 2, {
      name: 'Lanternbearers (device A)',
      characters: [{ ...quill, id: characterIds[0], level: 7 }],
    });
    expect(first.status).toBe(200);

    // …and the second, still holding revision 2, must not overwrite it.
    const stale = await putParty(dm, campaignId, partyId, 2, {
      name: 'Lanternbearers (device B)',
      characters: [],
    });
    expect(stale.status).toBe(412);
    expect(stale.headers.get('etag')).toBe(etag(partyId, 3));
    await expect(stale.json()).resolves.toMatchObject({ code: 'REVISION_CONFLICT', currentRevision: 3 });

    const { party } = await (await getParty(owner, campaignId, partyId)).json<PartyResponse>();
    expect(party).toMatchObject({ name: 'Lanternbearers (device A)', revision: 3 });
    expect(party.characters).toEqual([expect.objectContaining({ id: characterIds[0], level: 7 })]);
  });

  it('commits exactly one of two simultaneous writes from the same revision', async () => {
    const results = await Promise.all([
      putParty(owner, campaignId, partyId, 3, { name: 'Racer one', characters: [quill] }),
      putParty(dm, campaignId, partyId, 3, { name: 'Racer two', characters: [quill, tamsin] }),
    ]);
    const statuses = results.map((response) => response.status).sort();
    expect(statuses).toEqual([200, 412]);

    const winner = results.find((response) => response.status === 200)!;
    const { party: committed } = await winner.json<PartyResponse>();
    const { party } = await (await getParty(owner, campaignId, partyId)).json<PartyResponse>();
    expect(party.revision).toBe(4);
    expect(party.name).toBe(committed.name);
    expect(party.characters).toHaveLength(committed.characters.length);
  });

  it('aborts a stale revision write below the service layer', async () => {
    await expect(
      db.prepare(`UPDATE party SET revision = 4, name = 'Raw stale write' WHERE id = ?1`)
        .bind(partyId).run(),
    ).rejects.toThrow(/PARTY_REVISION_CONFLICT/);
    await expect(
      db.prepare('UPDATE party SET campaignId = ?1 WHERE id = ?2')
        .bind(outsiderCampaignId, partyId).run(),
    ).rejects.toThrow();
    const stored = await db.prepare('SELECT campaignId, revision FROM party WHERE id = ?1')
      .bind(partyId).first<{ campaignId: string; revision: number }>();
    expect(stored).toEqual({ campaignId, revision: 4 });
  });

  it('archives without hiding the party from an explicit archived listing', async () => {
    const { party: current } = await (await getParty(owner, campaignId, partyId)).json<PartyResponse>();
    const archived = await putParty(dm, campaignId, partyId, 4, {
      name: current.name,
      archived: true,
      characters: current.characters.map(({ createdAt: _created, updatedAt: _updated, ...character }) => character),
    });
    expect(archived.status).toBe(200);
    expect((await archived.json<PartyResponse>()).party.archivedAt).toEqual(expect.any(Number));

    const active = await request(partiesPath(campaignId), { headers: { cookie: owner.cookie } });
    expect((await active.json<{ items: unknown[] }>()).items).toHaveLength(0);
    const all = await request(`${partiesPath(campaignId)}?archived=include`, { headers: { cookie: owner.cookie } });
    expect((await all.json<{ items: Array<{ id: string }> }>()).items).toEqual([
      expect.objectContaining({ id: partyId }),
    ]);
  });

  it('nulls attribution on account deletion without tripping the revision guard', async () => {
    await db.prepare('DELETE FROM campaignMembership WHERE userId = ?1').bind(dm.id).run();
    await db.prepare('DELETE FROM user WHERE id = ?1').bind(dm.id).run();
    const stored = await db.prepare(
      'SELECT revision, createdByUserId, updatedByUserId FROM party WHERE id = ?1',
    ).bind(partyId).first<{ revision: number; createdByUserId: string | null; updatedByUserId: string | null }>();
    // The DM made the last change; their attribution is cleared, nothing else.
    expect(stored).toEqual({ revision: 5, createdByUserId: owner.id, updatedByUserId: null });
  });

  it('rejects a stale delete, then soft-deletes with the current revision', async () => {
    const stale = await mutation(partyPath(campaignId, partyId), 'DELETE', undefined, owner.cookie, {
      'if-match': etag(partyId, 4),
    });
    expect(stale.status).toBe(412);

    const removed = await mutation(partyPath(campaignId, partyId), 'DELETE', undefined, owner.cookie, {
      'if-match': etag(partyId, 5),
    });
    expect(removed.status).toBe(204);

    expect((await getParty(owner, campaignId, partyId)).status).toBe(404);
    const late = await putParty(owner, campaignId, partyId, 6, { name: 'Ghost', characters: [] });
    expect(late.status).toBe(404);

    // Recoverable by an operator: the row and its characters remain.
    const kept = await db.prepare(
      `SELECT p.deletedAt, p.revision, count(c.id) AS characters
         FROM party p LEFT JOIN partyCharacter c ON c.partyId = p.id
        WHERE p.id = ?1
        GROUP BY p.id`,
    ).bind(partyId).first<{ deletedAt: number | null; revision: number; characters: number }>();
    expect(kept?.deletedAt).toEqual(expect.any(Number));
    expect(kept?.revision).toBe(6);
    expect(kept?.characters).toBeGreaterThan(0);

    const audit = await db.prepare(
      `SELECT eventType FROM securityAuditEvent
        WHERE campaignId = ?1 AND targetId = ?2
        ORDER BY occurredAt, eventType`,
    ).bind(campaignId, partyId).all<{ eventType: string }>();
    expect(audit.results.map((row) => row.eventType)).toEqual(['party.created', 'party.deleted']);
  });
});
