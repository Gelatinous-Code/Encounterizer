// ─── CF-3.6 D1 backup verification and party recovery ───────────
// Pure helpers over a SQLite connection that holds a restored D1 export.
// `wrangler d1 export` produces plain SQLite SQL, so restoring it into an
// empty in-memory database is a faithful restore drill: schema, triggers,
// constraints, and data must all load, and the result is then checked.

import type { DatabaseSync } from 'node:sqlite';

export interface TableCount {
  table: string;
  rows: number;
}

export interface VerifyReport {
  ok: boolean;
  tables: TableCount[];
  problems: string[];
}

/** Tables the cloud product cannot work without. */
export const REQUIRED_TABLES = [
  'd1_migrations',
  'user',
  'campaign',
  'campaignMembership',
  'party',
  'partyCharacter',
] as const;

export const REQUIRED_TRIGGERS = [
  'party_revision_guard',
  'party_campaign_immutable',
  'partyCharacter_party_immutable',
] as const;

type Row = Record<string, unknown>;

function all(db: DatabaseSync, sql: string, ...params: Array<string | number | null>): Row[] {
  return db.prepare(sql).all(...params) as Row[];
}

/** Restore an export into `db`. Throws if any statement fails. */
export function restoreExport(db: DatabaseSync, exportSql: string): void {
  db.exec(exportSql);
}

export function verifyRestoredDatabase(
  db: DatabaseSync,
  expectedMigrations: readonly string[] = [],
): VerifyReport {
  const problems: string[] = [];
  const objects = all(db, "SELECT type, name FROM sqlite_master WHERE type IN ('table', 'trigger')");
  const tables = new Set(objects.filter((row) => row.type === 'table').map((row) => String(row.name)));
  const triggers = new Set(objects.filter((row) => row.type === 'trigger').map((row) => String(row.name)));

  for (const table of REQUIRED_TABLES) {
    if (!tables.has(table)) problems.push(`Missing table ${table}.`);
  }
  for (const trigger of REQUIRED_TRIGGERS) {
    if (!triggers.has(trigger)) problems.push(`Missing trigger ${trigger}.`);
  }

  const integrity = all(db, 'PRAGMA integrity_check');
  if (integrity.length !== 1 || Object.values(integrity[0])[0] !== 'ok') {
    problems.push(`integrity_check: ${JSON.stringify(integrity)}`);
  }
  const foreignKeys = all(db, 'PRAGMA foreign_key_check');
  if (foreignKeys.length > 0) {
    problems.push(`${foreignKeys.length} foreign key violation(s), first: ${JSON.stringify(foreignKeys[0])}`);
  }

  if (tables.has('d1_migrations')) {
    const applied = new Set(all(db, 'SELECT name FROM d1_migrations').map((row) => String(row.name)));
    for (const name of expectedMigrations) {
      if (!applied.has(name)) problems.push(`Migration ${name} is not recorded in the backup.`);
    }
  }

  if (tables.has('party') && tables.has('partyCharacter')) {
    const orphans = all(db, `SELECT c.id FROM partyCharacter c
      LEFT JOIN party p ON p.id = c.partyId AND p.campaignId = c.campaignId
      WHERE p.id IS NULL LIMIT 1`);
    if (orphans.length > 0) problems.push('A party character points at a missing party.');
    const crossCampaign = all(db, `SELECT p.id FROM party p
      LEFT JOIN campaign c ON c.id = p.campaignId WHERE c.id IS NULL LIMIT 1`);
    if (crossCampaign.length > 0) problems.push('A party points at a missing campaign.');
  }

  const counts = [...tables]
    .filter((table) => !table.startsWith('sqlite_') && !table.startsWith('_cf_'))
    .sort()
    .map((table) => ({
      table,
      rows: Number(Object.values(all(db, `SELECT count(*) AS n FROM "${table.replaceAll('"', '""')}"`)[0])[0]),
    }));

  return { ok: problems.length === 0, tables: counts, problems };
}

// ─── Single-party recovery ──────────────────────────────────────

export interface PartyRecoveryTarget {
  campaignId: string;
  partyId: string;
  /** The party's revision in the live database right now. */
  currentRevision: number;
  /** True when the live party is soft-deleted. */
  currentlyDeleted: boolean;
  /** Recovery timestamp; doubles as the marker that the party update ran. */
  now: number;
}

const CHARACTER_COLUMNS = [
  'id', 'partyId', 'campaignId', 'position', 'name', 'playerName', 'level', 'templateId',
  'classLabel', 'initiativeBonus', 'passivePerception', 'notes', 'isActive',
  'overrideAc', 'overrideMaxHp', 'overrideAttackBonus', 'overrideAttacksPerRound',
  'overrideAvgDamagePerHit', 'overrideHealingPerRound', 'overrideSpellDc',
  'overrideAvgSpellDamagePerRound', 'overrideSaveDex', 'overrideSaveCon', 'overrideSaveWis',
  'createdAt', 'updatedAt',
] as const;

function literal(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number' || typeof value === 'bigint') {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Non-finite number in snapshot.');
    return String(value);
  }
  return `'${String(value).replaceAll("'", "''")}'`;
}

/**
 * SQL that puts one party back to how it was in the snapshot (name, archive
 * state, and every character with its original ID), as a normal new revision.
 *
 * Safety:
 * - Every statement is conditional on the live revision still being
 *   `currentRevision`, so a script generated before someone else edited the
 *   party changes nothing.
 * - The revision advances by exactly one, satisfying `party_revision_guard`,
 *   and open clients get a 412 instead of overwriting the recovered party.
 * - A soft-deleted party is undeleted first, without touching its revision,
 *   because the guard refuses revision changes on deleted rows.
 */
export function buildPartyRecoverySql(
  snapshot: DatabaseSync,
  target: PartyRecoveryTarget,
): string {
  const party = all(
    snapshot,
    'SELECT * FROM party WHERE id = ? AND campaignId = ?',
    target.partyId,
    target.campaignId,
  )[0];
  if (!party) throw new Error('That party is not in the snapshot for that campaign.');
  if (party.deletedAt !== null) {
    throw new Error('The party was already deleted in the snapshot; pick an earlier backup.');
  }
  const characters = all(
    snapshot,
    'SELECT * FROM partyCharacter WHERE partyId = ? AND campaignId = ? ORDER BY position, id',
    target.partyId,
    target.campaignId,
  );

  const id = literal(target.partyId);
  const campaign = literal(target.campaignId);
  const revision = target.currentRevision;
  const now = target.now;
  const recovered = `EXISTS (SELECT 1 FROM party WHERE id = ${id} AND campaignId = ${campaign} AND revision = ${revision + 1} AND updatedAt = max(${now}, createdAt) AND deletedAt IS NULL)`;
  const archivedAt = party.archivedAt === null ? 'NULL' : `max(${literal(party.archivedAt)}, createdAt)`;

  const lines = [
    `-- Recover party ${target.partyId} in campaign ${target.campaignId}`,
    `-- from a snapshot at revision ${String(party.revision)}, onto live revision ${revision}.`,
    `-- Changes nothing if the live revision is no longer ${revision}.`,
  ];
  if (target.currentlyDeleted) {
    lines.push(`UPDATE party SET deletedAt = NULL WHERE id = ${id} AND campaignId = ${campaign} AND revision = ${revision} AND deletedAt IS NOT NULL;`);
  }
  lines.push(
    `UPDATE party SET revision = ${revision + 1}, name = ${literal(party.name)}, archivedAt = ${archivedAt}, updatedAt = max(${now}, createdAt), updatedByUserId = NULL WHERE id = ${id} AND campaignId = ${campaign} AND revision = ${revision} AND deletedAt IS NULL;`,
    `DELETE FROM partyCharacter WHERE partyId = ${id} AND campaignId = ${campaign} AND ${recovered};`,
  );
  for (const character of characters) {
    const values = CHARACTER_COLUMNS.map((column) => (
      column === 'updatedAt' ? `max(${now}, ${literal(character.createdAt)})` : literal(character[column])
    ));
    lines.push(
      `INSERT INTO partyCharacter (${CHARACTER_COLUMNS.join(', ')}) SELECT ${values.join(', ')} WHERE ${recovered};`,
    );
  }
  return `${lines.join('\n')}\n`;
}
