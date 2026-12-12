import 'server-only';

import { z } from 'zod';
import type { PartyCombatOverrides } from '@/lib/party';
import { auditStatement } from '@/lib/server/audit';
import { authorizeCampaign, roleHasCapability } from '@/lib/server/authorization';
import { ApiProblem } from '@/lib/server/problem';

// ─── CF-3.2 Cloud Party domain service ──────────────────────────
// A party is a campaign-owned aggregate. Characters are only changed through
// their party, and every committed change advances the party revision by one.
// Writes carry the revision the caller last read; the compare and the mutation
// run in one D1 batch guarded by the `party_revision_guard` trigger, so a stale
// writer is rejected instead of silently overwriting a newer commit.

/** Soft cap that keeps the party list a single page (API page max is 100). */
export const PARTY_LIMIT_PER_CAMPAIGN = 100;
/** Matches the `position BETWEEN 0 AND 99` schema bound. */
export const PARTY_CHARACTER_LIMIT = 100;

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

const intIn = (min: number, max: number) => z.number().int().min(min).max(max);
const numberIn = (min: number, max: number) => z.number().min(min).max(max);

// Ranges mirror isPartyCombatOverrides / isPartyMemberProfile in
// src/lib/party.ts and the CHECK constraints in migration 0003.
export const partyCombatOverridesSchema = z.object({
  ac: intIn(1, 100).optional(),
  maxHp: intIn(1, 1_000_000).optional(),
  attackBonus: intIn(-50, 100).optional(),
  attacksPerRound: intIn(1, 100).optional(),
  avgDamagePerHit: numberIn(0, 1_000_000).optional(),
  healingPerRound: numberIn(0, 1_000_000).optional(),
  saveBonuses: z.object({
    dex: intIn(-50, 100),
    con: intIn(-50, 100),
    wis: intIn(-50, 100),
  }).strict().optional(),
  spellDc: intIn(1, 100).optional(),
  avgSpellDamagePerRound: numberIn(0, 1_000_000).optional(),
}).strict();

export const partyCharacterInputSchema = z.object({
  /** Present only for a character that already belongs to this party. */
  id: z.string().uuid().optional(),
  // Legacy browser parties allow a blank name; adapters supply a fallback.
  name: z.string().max(120),
  playerName: z.string().max(120).optional(),
  level: intIn(1, 20),
  templateId: z.string().trim().min(1).max(120),
  classLabel: z.string().max(120).optional(),
  initiativeBonus: intIn(-30, 30).optional(),
  passivePerception: intIn(0, 100).optional(),
  notes: z.string().max(2_000).optional(),
  /** On the current roster (true) or benched (false). Defaults to true. */
  isActive: z.boolean().optional(),
  overrides: partyCombatOverridesSchema.optional(),
}).strict();

/** The full party document. Updates replace it as a whole. */
export const partyInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  /** Omit to keep the current archive state. */
  archived: z.boolean().optional(),
  characters: z.array(partyCharacterInputSchema).max(PARTY_CHARACTER_LIMIT),
}).strict().superRefine((party, context) => {
  const seen = new Set<string>();
  party.characters.forEach((character, index) => {
    if (!character.id) return;
    if (seen.has(character.id)) {
      context.addIssue({
        code: 'custom',
        path: ['characters', index, 'id'],
        message: 'Character IDs must be unique within a party.',
      });
    }
    seen.add(character.id);
  });
});

export type PartyInput = z.input<typeof partyInputSchema>;
type ParsedPartyInput = z.output<typeof partyInputSchema>;
type ParsedCharacterInput = ParsedPartyInput['characters'][number];

export type CloudPartyCharacter = {
  id: string;
  name: string;
  playerName?: string;
  level: number;
  templateId: string;
  classLabel?: string;
  initiativeBonus?: number;
  passivePerception?: number;
  /** DM-only. Omitted from the player-safe projection. */
  notes?: string;
  isActive: boolean;
  overrides?: PartyCombatOverrides;
  createdAt: number;
  updatedAt: number;
};

export type CloudPartySummary = {
  id: string;
  campaignId: string;
  name: string;
  revision: number;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
  characterCount: number;
};

export type CloudParty = Omit<CloudPartySummary, 'characterCount'> & {
  characters: CloudPartyCharacter[];
};

type PartyRow = {
  id: string;
  campaignId: string;
  name: string;
  revision: number;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
};

type CharacterRow = {
  id: string;
  name: string;
  playerName: string | null;
  level: number;
  templateId: string;
  classLabel: string | null;
  initiativeBonus: number | null;
  passivePerception: number | null;
  notes: string | null;
  isActive: number;
  overrideAc: number | null;
  overrideMaxHp: number | null;
  overrideAttackBonus: number | null;
  overrideAttacksPerRound: number | null;
  overrideAvgDamagePerHit: number | null;
  overrideHealingPerRound: number | null;
  overrideSpellDc: number | null;
  overrideAvgSpellDamagePerRound: number | null;
  overrideSaveDex: number | null;
  overrideSaveCon: number | null;
  overrideSaveWis: number | null;
  createdAt: number;
  updatedAt: number;
};

const PARTY_COLUMNS = 'id, campaignId, name, revision, archivedAt, createdAt, updatedAt';

// ─── Reads ──────────────────────────────────────────────────────

export async function listParties(options: {
  db: D1Database;
  actorUserId: string;
  campaignId: string;
  includeArchived?: boolean;
}): Promise<{ items: CloudPartySummary[]; hasMore: boolean }> {
  await authorizeCampaign(options.db, options.actorUserId, options.campaignId, 'party.read');
  const result = await options.db.prepare(
    `SELECT p.id, p.campaignId, p.name, p.revision, p.archivedAt,
            p.createdAt, p.updatedAt,
            (SELECT count(*) FROM partyCharacter c WHERE c.partyId = p.id) AS characterCount
       FROM party p
      WHERE p.campaignId = ?1
        AND p.deletedAt IS NULL
        AND (?2 = 1 OR p.archivedAt IS NULL)
      ORDER BY p.updatedAt DESC, p.id
      LIMIT ?3`,
  ).bind(
    options.campaignId,
    options.includeArchived ? 1 : 0,
    // The per-campaign cap keeps this a single page; one extra row reveals
    // whether concurrent creates raced past it.
    PARTY_LIMIT_PER_CAMPAIGN + 1,
  ).all<CloudPartySummary>();
  return {
    items: result.results.slice(0, PARTY_LIMIT_PER_CAMPAIGN),
    hasMore: result.results.length > PARTY_LIMIT_PER_CAMPAIGN,
  };
}

export async function getParty(options: {
  db: D1Database;
  actorUserId: string;
  campaignId: string;
  partyId: string;
}): Promise<CloudParty> {
  const access = await authorizeCampaign(
    options.db,
    options.actorUserId,
    options.campaignId,
    'party.read',
  );
  const party = await loadParty(options.db, options.campaignId, options.partyId, {
    includeNotes: roleHasCapability(access.role, 'party.write'),
  });
  if (!party) throw partyNotFound();
  return party;
}

// ─── Mutations ──────────────────────────────────────────────────

export async function createParty(options: {
  db: D1Database;
  actorUserId: string;
  campaignId: string;
  input: PartyInput;
  idempotencyKey: string;
  requestId: string;
}): Promise<{ party: CloudParty; replayed: boolean }> {
  const { db, actorUserId, campaignId } = options;
  await authorizeCampaign(db, actorUserId, campaignId, 'party.write');
  if (!IDEMPOTENCY_KEY_PATTERN.test(options.idempotencyKey)) {
    throw new ApiProblem(
      400,
      'IDEMPOTENCY_KEY_INVALID',
      'Idempotency-Key must be 8–128 letters, digits, or . _ : - characters.',
    );
  }
  const input = partyInputSchema.parse(options.input);
  const requestHash = await sha256Hex(JSON.stringify({ campaignId, input }));

  const replay = await replayCreate(db, campaignId, actorUserId, options.idempotencyKey, requestHash);
  if (replay) return { party: replay, replayed: true };

  const live = await db.prepare(
    'SELECT count(*) AS count FROM party WHERE campaignId = ?1 AND deletedAt IS NULL',
  ).bind(campaignId).first<{ count: number }>();
  if ((live?.count ?? 0) >= PARTY_LIMIT_PER_CAMPAIGN) {
    throw new ApiProblem(
      422,
      'PARTY_LIMIT_REACHED',
      `A campaign can hold up to ${PARTY_LIMIT_PER_CAMPAIGN} parties. Delete one before creating another.`,
    );
  }

  const partyId = crypto.randomUUID();
  const now = Date.now();
  const statements: D1PreparedStatement[] = [
    db.prepare(
      `INSERT INTO party
         (id, campaignId, name, revision, createdByUserId, updatedByUserId,
          createdAt, updatedAt, archivedAt, createIdempotencyKey, createRequestHash)
       VALUES (?1, ?2, ?3, 1, ?4, ?4, ?5, ?5, ?6, ?7, ?8)`,
    ).bind(
      partyId,
      campaignId,
      input.name,
      actorUserId,
      now,
      input.archived ? now : null,
      options.idempotencyKey,
      requestHash,
    ),
    ...input.characters.map((character, position) => insertCharacterStatement(db, {
      id: crypto.randomUUID(),
      partyId,
      campaignId,
      position,
      character,
      now,
    })),
    auditStatement(db, {
      actorUserId,
      campaignId,
      eventType: 'party.created',
      targetId: partyId,
      requestId: options.requestId,
    }),
  ];

  try {
    await db.batch(statements);
  } catch (error) {
    // A concurrent retry with the same key won the insert race; replay it.
    if (isConstraintError(error, 'party.createIdempotencyKey')
      || isConstraintError(error, 'party_create_idempotency_uidx')) {
      const raced = await replayCreate(db, campaignId, actorUserId, options.idempotencyKey, requestHash);
      if (raced) return { party: raced, replayed: true };
    }
    throw error;
  }

  const party = await loadParty(db, campaignId, partyId, { includeNotes: true });
  if (!party) throw partyNotFound();
  return { party, replayed: false };
}

export async function updateParty(options: {
  db: D1Database;
  actorUserId: string;
  campaignId: string;
  partyId: string;
  expectedRevision: number;
  input: PartyInput;
  requestId: string;
}): Promise<CloudParty> {
  const { db, actorUserId, campaignId, partyId, expectedRevision } = options;
  await authorizeCampaign(db, actorUserId, campaignId, 'party.write');
  const input = partyInputSchema.parse(options.input);

  const current = await partyRow(db, campaignId, partyId);
  if (!current) throw partyNotFound();
  if (current.revision !== expectedRevision) throw revisionConflict(partyId, current.revision);

  const existingIds = new Set((await db.prepare(
    'SELECT id FROM partyCharacter WHERE partyId = ?1 AND campaignId = ?2',
  ).bind(partyId, campaignId).all<{ id: string }>()).results.map((row) => row.id));

  input.characters.forEach((character, index) => {
    if (character.id && !existingIds.has(character.id)) {
      // Never let a caller adopt a character from another party or campaign.
      throw new ApiProblem(
        422,
        'CHARACTER_NOT_IN_PARTY',
        'A character ID does not belong to this party. Omit the ID to add a new character.',
        undefined,
        { errors: [{ path: `characters.${index}.id`, code: 'not_in_party' }] },
      );
    }
  });

  const now = Date.now();
  const keptIds = input.characters.flatMap((character) => character.id ? [character.id] : []);
  const archivedState = input.archived === undefined ? null : input.archived ? 1 : 0;

  const statements: D1PreparedStatement[] = [
    // Compare-and-swap: `party_revision_guard` aborts the whole batch unless
    // the stored revision is still `expectedRevision`.
    db.prepare(
      `UPDATE party
          SET revision = ?1,
              name = ?2,
              archivedAt = CASE ?3
                WHEN 1 THEN coalesce(archivedAt, max(?4, createdAt))
                WHEN 0 THEN NULL
                ELSE archivedAt
              END,
              updatedAt = max(?4, createdAt),
              updatedByUserId = ?5
        WHERE id = ?6 AND campaignId = ?7`,
    ).bind(expectedRevision + 1, input.name, archivedState, now, actorUserId, partyId, campaignId),
    db.prepare(
      `DELETE FROM partyCharacter
        WHERE partyId = ?1
          AND campaignId = ?2
          AND id NOT IN (SELECT value FROM json_each(?3))`,
    ).bind(partyId, campaignId, JSON.stringify(keptIds)),
    ...input.characters.map((character, position) => (
      character.id
        ? updateCharacterStatement(db, {
            id: character.id,
            partyId,
            campaignId,
            position,
            character,
            now,
          })
        : insertCharacterStatement(db, {
            id: crypto.randomUUID(),
            partyId,
            campaignId,
            position,
            character,
            now,
          })
    )),
  ];

  try {
    await db.batch(statements);
  } catch (error) {
    if (isRevisionGuard(error)) await throwCurrentConflict(db, campaignId, partyId);
    throw error;
  }

  const party = await loadParty(db, campaignId, partyId, { includeNotes: true });
  if (!party) throw partyNotFound();
  return party;
}

export async function deleteParty(options: {
  db: D1Database;
  actorUserId: string;
  campaignId: string;
  partyId: string;
  expectedRevision: number;
  requestId: string;
}): Promise<void> {
  const { db, actorUserId, campaignId, partyId, expectedRevision } = options;
  await authorizeCampaign(db, actorUserId, campaignId, 'party.write');
  const current = await partyRow(db, campaignId, partyId);
  if (!current) throw partyNotFound();
  if (current.revision !== expectedRevision) throw revisionConflict(partyId, current.revision);

  const now = Date.now();
  try {
    // Soft delete keeps the party and its characters recoverable by an
    // operator (CF-3.6); reads and writes treat it as gone immediately.
    await db.batch([
      db.prepare(
        `UPDATE party
            SET revision = ?1,
                deletedAt = max(?2, createdAt),
                updatedAt = max(?2, createdAt),
                updatedByUserId = ?3
          WHERE id = ?4 AND campaignId = ?5`,
      ).bind(expectedRevision + 1, now, actorUserId, partyId, campaignId),
      auditStatement(db, {
        actorUserId,
        campaignId,
        eventType: 'party.deleted',
        targetId: partyId,
        requestId: options.requestId,
      }),
    ]);
  } catch (error) {
    if (isRevisionGuard(error)) await throwCurrentConflict(db, campaignId, partyId);
    throw error;
  }
}

// ─── Helpers ────────────────────────────────────────────────────

async function replayCreate(
  db: D1Database,
  campaignId: string,
  actorUserId: string,
  idempotencyKey: string,
  requestHash: string,
): Promise<CloudParty | null> {
  const prior = await db.prepare(
    `SELECT id, createRequestHash, deletedAt
       FROM party
      WHERE campaignId = ?1
        AND createdByUserId = ?2
        AND createIdempotencyKey = ?3
      LIMIT 1`,
  ).bind(campaignId, actorUserId, idempotencyKey)
    .first<{ id: string; createRequestHash: string; deletedAt: number | null }>();
  if (!prior) return null;
  if (prior.createRequestHash !== requestHash || prior.deletedAt !== null) {
    throw new ApiProblem(
      409,
      'IDEMPOTENCY_KEY_REUSED',
      'This Idempotency-Key was already used for a different request.',
    );
  }
  return loadParty(db, campaignId, prior.id, { includeNotes: true });
}

async function partyRow(
  db: D1Database,
  campaignId: string,
  partyId: string,
): Promise<PartyRow | null> {
  // Both IDs are always in the predicate: a valid party ID from another
  // campaign fails closed with the same 404 as a missing one.
  return db.prepare(
    `SELECT ${PARTY_COLUMNS}
       FROM party
      WHERE id = ?1 AND campaignId = ?2 AND deletedAt IS NULL`,
  ).bind(partyId, campaignId).first<PartyRow>();
}

async function loadParty(
  db: D1Database,
  campaignId: string,
  partyId: string,
  options: { includeNotes: boolean },
): Promise<CloudParty | null> {
  const [partyResult, characterResult] = await db.batch([
    db.prepare(
      `SELECT ${PARTY_COLUMNS}
         FROM party
        WHERE id = ?1 AND campaignId = ?2 AND deletedAt IS NULL`,
    ).bind(partyId, campaignId),
    db.prepare(
      `SELECT c.*
         FROM partyCharacter c
         JOIN party p ON p.id = c.partyId AND p.campaignId = c.campaignId
        WHERE c.partyId = ?1 AND c.campaignId = ?2 AND p.deletedAt IS NULL
        ORDER BY c.position, c.id`,
    ).bind(partyId, campaignId),
  ]);
  const party = (partyResult.results as PartyRow[])[0];
  if (!party) return null;
  return {
    ...party,
    characters: (characterResult.results as CharacterRow[])
      .map((row) => characterFromRow(row, options.includeNotes)),
  };
}

function characterFromRow(row: CharacterRow, includeNotes: boolean): CloudPartyCharacter {
  const overrides: PartyCombatOverrides = {};
  if (row.overrideAc !== null) overrides.ac = row.overrideAc;
  if (row.overrideMaxHp !== null) overrides.maxHp = row.overrideMaxHp;
  if (row.overrideAttackBonus !== null) overrides.attackBonus = row.overrideAttackBonus;
  if (row.overrideAttacksPerRound !== null) overrides.attacksPerRound = row.overrideAttacksPerRound;
  if (row.overrideAvgDamagePerHit !== null) overrides.avgDamagePerHit = row.overrideAvgDamagePerHit;
  if (row.overrideHealingPerRound !== null) overrides.healingPerRound = row.overrideHealingPerRound;
  if (row.overrideSpellDc !== null) overrides.spellDc = row.overrideSpellDc;
  if (row.overrideAvgSpellDamagePerRound !== null) {
    overrides.avgSpellDamagePerRound = row.overrideAvgSpellDamagePerRound;
  }
  if (row.overrideSaveDex !== null && row.overrideSaveCon !== null && row.overrideSaveWis !== null) {
    overrides.saveBonuses = { dex: row.overrideSaveDex, con: row.overrideSaveCon, wis: row.overrideSaveWis };
  }

  return {
    id: row.id,
    name: row.name,
    ...(row.playerName !== null ? { playerName: row.playerName } : {}),
    level: row.level,
    templateId: row.templateId,
    ...(row.classLabel !== null ? { classLabel: row.classLabel } : {}),
    ...(row.initiativeBonus !== null ? { initiativeBonus: row.initiativeBonus } : {}),
    ...(row.passivePerception !== null ? { passivePerception: row.passivePerception } : {}),
    ...(includeNotes && row.notes !== null ? { notes: row.notes } : {}),
    isActive: row.isActive === 1,
    ...(Object.keys(overrides).length > 0 ? { overrides } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

type CharacterWrite = {
  id: string;
  partyId: string;
  campaignId: string;
  position: number;
  character: ParsedCharacterInput;
  now: number;
};

function characterValues(character: ParsedCharacterInput): Array<string | number | null> {
  const overrides = character.overrides;
  return [
    character.name,
    character.playerName ?? null,
    character.level,
    character.templateId,
    character.classLabel ?? null,
    character.initiativeBonus ?? null,
    character.passivePerception ?? null,
    character.notes ?? null,
    character.isActive === false ? 0 : 1,
    overrides?.ac ?? null,
    overrides?.maxHp ?? null,
    overrides?.attackBonus ?? null,
    overrides?.attacksPerRound ?? null,
    overrides?.avgDamagePerHit ?? null,
    overrides?.healingPerRound ?? null,
    overrides?.spellDc ?? null,
    overrides?.avgSpellDamagePerRound ?? null,
    overrides?.saveBonuses?.dex ?? null,
    overrides?.saveBonuses?.con ?? null,
    overrides?.saveBonuses?.wis ?? null,
  ];
}

// Shared column order for characterValues(), starting at ?5.
const CHARACTER_VALUE_COLUMNS = [
  'name',
  'playerName',
  'level',
  'templateId',
  'classLabel',
  'initiativeBonus',
  'passivePerception',
  'notes',
  'isActive',
  'overrideAc',
  'overrideMaxHp',
  'overrideAttackBonus',
  'overrideAttacksPerRound',
  'overrideAvgDamagePerHit',
  'overrideHealingPerRound',
  'overrideSpellDc',
  'overrideAvgSpellDamagePerRound',
  'overrideSaveDex',
  'overrideSaveCon',
  'overrideSaveWis',
] as const;
const FIRST_VALUE_PARAM = 6;
const NOW_PARAM = FIRST_VALUE_PARAM + CHARACTER_VALUE_COLUMNS.length;

const INSERT_CHARACTER_SQL = `INSERT INTO partyCharacter
  (id, partyId, campaignId, position, createdAt, updatedAt, ${CHARACTER_VALUE_COLUMNS.join(', ')})
VALUES (?1, ?2, ?3, ?4, ?5, ?5, ${CHARACTER_VALUE_COLUMNS.map((_, index) => `?${FIRST_VALUE_PARAM + index}`).join(', ')})`;

const UPDATE_CHARACTER_SQL = `UPDATE partyCharacter
   SET position = ?4,
       ${CHARACTER_VALUE_COLUMNS.map((column, index) => `${column} = ?${FIRST_VALUE_PARAM + index}`).join(',\n       ')},
       updatedAt = max(?${NOW_PARAM}, createdAt)
 WHERE id = ?1 AND partyId = ?2 AND campaignId = ?3`;

function insertCharacterStatement(db: D1Database, write: CharacterWrite): D1PreparedStatement {
  return db.prepare(INSERT_CHARACTER_SQL).bind(
    write.id,
    write.partyId,
    write.campaignId,
    write.position,
    write.now,
    ...characterValues(write.character),
  );
}

function updateCharacterStatement(db: D1Database, write: CharacterWrite): D1PreparedStatement {
  return db.prepare(UPDATE_CHARACTER_SQL).bind(
    write.id,
    write.partyId,
    write.campaignId,
    write.position,
    null, // ?5 is createdAt on insert; unused here but keeps numbering shared.
    ...characterValues(write.character),
    write.now,
  );
}

async function throwCurrentConflict(
  db: D1Database,
  campaignId: string,
  partyId: string,
): Promise<never> {
  const current = await partyRow(db, campaignId, partyId);
  if (!current) throw partyNotFound();
  throw revisionConflict(partyId, current.revision);
}

export function partyEtag(partyId: string, revision: number): string {
  return `W/"${partyId}:${revision}"`;
}

function revisionConflict(partyId: string, currentRevision: number): ApiProblem {
  return new ApiProblem(
    412,
    'REVISION_CONFLICT',
    'This party changed since you loaded it. Reload it and apply your change again.',
    { etag: partyEtag(partyId, currentRevision) },
    { currentRevision },
  );
}

function partyNotFound(): ApiProblem {
  return new ApiProblem(404, 'PARTY_NOT_FOUND', 'Party not found.');
}

function isRevisionGuard(error: unknown): boolean {
  return error instanceof Error && error.message.includes('PARTY_REVISION_CONFLICT');
}

function isConstraintError(error: unknown, marker: string): boolean {
  return error instanceof Error
    && error.message.includes('UNIQUE constraint failed')
    && error.message.includes(marker);
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
