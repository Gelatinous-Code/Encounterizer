import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { buildPartyRecoverySql, restoreExport, verifyRestoredDatabase } from './lib';

const ROOT = resolve(import.meta.dirname, '..', '..');
const MIGRATIONS = readdirSync(join(ROOT, 'migrations')).filter((name) => name.endsWith('.sql')).sort();

const CAMPAIGN = 'campaign-1';
const PARTY = 'party-1';

/** Insert a row, filling any other NOT NULL column with a plausible value. */
function insertRequired(db: DatabaseSync, table: string, values: Record<string, string | number>): void {
  const columns = (db.prepare(`PRAGMA table_info("${table}")`).all() as Array<{ name: string; notnull: number; dflt_value: unknown; pk: number }>)
    .filter((column) => column.name in values || (column.notnull && column.dflt_value === null));
  db.prepare(`INSERT INTO "${table}" (${columns.map((column) => `"${column.name}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...columns.map((column) => values[column.name] ?? (/At$/.test(column.name) ? 1 : 0)));
}

/** A live database built from the real migrations, seeded like production. */
function liveDatabase(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);');
  for (const name of MIGRATIONS) {
    db.exec(readFileSync(join(ROOT, 'migrations', name), 'utf8'));
    db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(name);
  }
  db.exec('PRAGMA defer_foreign_keys = TRUE; BEGIN;');
  insertRequired(db, 'user', { id: 'user-1', name: 'Dana', email: 'dm@example.test' });
  insertRequired(db, 'campaign', { id: CAMPAIGN, name: 'Saltmarsh', primaryOwnerUserId: 'user-1' });
  insertRequired(db, 'campaignMembership', { id: 'membership-1', campaignId: CAMPAIGN, userId: 'user-1', role: 'owner' });
  db.exec('COMMIT;');
  db.prepare(`INSERT INTO party (id, campaignId, name, revision, createdAt, updatedAt) VALUES (?, ?, 'Heroes', 1, 100, 100)`).run(PARTY, CAMPAIGN);
  db.prepare(`INSERT INTO partyCharacter (id, partyId, campaignId, position, name, level, templateId, notes, overrideSaveDex, overrideSaveCon, overrideSaveWis, createdAt, updatedAt)
    VALUES ('char-1', ?, ?, 0, 'O''Brien', 5, 'fighter-champion', 'Owes the guild', 1, 2, 3, 100, 100)`).run(PARTY, CAMPAIGN);
  db.prepare(`INSERT INTO partyCharacter (id, partyId, campaignId, position, name, level, templateId, createdAt, updatedAt)
    VALUES ('char-2', ?, ?, 1, 'Mira', 5, 'wizard-evoker', 100, 100)`).run(PARTY, CAMPAIGN);
  return db;
}

/** Minimal stand-in for `wrangler d1 export`: schema then data as SQL. */
function exportSql(db: DatabaseSync): string {
  const schema = db.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'").all() as Array<{ type: string; name: string; sql: string }>;
  const tables = schema.filter((entry) => entry.type === 'table');
  const lines = ['PRAGMA defer_foreign_keys=TRUE;', ...tables.map((entry) => `${entry.sql};`)];
  for (const table of tables) {
    for (const row of db.prepare(`SELECT * FROM "${table.name}"`).all() as Array<Record<string, unknown>>) {
      const columns = Object.keys(row);
      const values = columns.map((column) => {
        const value = row[column];
        if (value === null) return 'NULL';
        if (typeof value === 'number' || typeof value === 'bigint') return String(value);
        return `'${String(value).replaceAll("'", "''")}'`;
      });
      lines.push(`INSERT INTO "${table.name}" (${columns.map((column) => `"${column}"`).join(',')}) VALUES(${values.join(',')});`);
    }
  }
  lines.push(...schema.filter((entry) => entry.type !== 'table').map((entry) => `${entry.sql};`));
  return lines.join('\n');
}

function restore(sql: string): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  restoreExport(db, sql);
  return db;
}

function characters(db: DatabaseSync) {
  return db.prepare('SELECT id, name, position, notes, overrideSaveCon FROM partyCharacter WHERE partyId = ? ORDER BY position').all(PARTY);
}

describe('D1 backup verification', () => {
  it('restores an export into an empty database and passes every check', () => {
    const report = verifyRestoredDatabase(restore(exportSql(liveDatabase())), MIGRATIONS);
    expect(report.problems).toEqual([]);
    expect(report.tables.find((entry) => entry.table === 'partyCharacter')?.rows).toBe(2);
  });

  it('flags a backup missing a migration or the revision guard', () => {
    const db = restore(exportSql(liveDatabase()));
    db.exec('DROP TRIGGER party_revision_guard;');
    const report = verifyRestoredDatabase(db, [...MIGRATIONS, '9999_future.sql']);
    expect(report.ok).toBe(false);
    expect(report.problems).toContain('Missing trigger party_revision_guard.');
    expect(report.problems).toContain('Migration 9999_future.sql is not recorded in the backup.');
  });
});

describe('single-party recovery SQL', () => {
  it('rolls back a bad edit as a new revision with the original character IDs', () => {
    const live = liveDatabase();
    const snapshot = restore(exportSql(live));

    // Operator error: the party is renamed and a character is removed.
    live.exec(`UPDATE party SET revision = 2, name = 'Oops', updatedAt = 200 WHERE id = '${PARTY}';
      DELETE FROM partyCharacter WHERE id = 'char-1';`);

    const sql = buildPartyRecoverySql(snapshot, {
      campaignId: CAMPAIGN, partyId: PARTY, currentRevision: 2, currentlyDeleted: false, now: 5_000,
    });
    live.exec(sql);

    expect(live.prepare('SELECT name, revision, updatedAt FROM party WHERE id = ?').get(PARTY))
      .toEqual({ name: 'Heroes', revision: 3, updatedAt: 5_000 });
    expect(characters(live)).toEqual([
      { id: 'char-1', name: "O'Brien", position: 0, notes: 'Owes the guild', overrideSaveCon: 2 },
      { id: 'char-2', name: 'Mira', position: 1, notes: null, overrideSaveCon: null },
    ]);
    expect(verifyRestoredDatabase(live, MIGRATIONS).problems).toEqual([]);
  });

  it('undeletes a soft-deleted party', () => {
    const live = liveDatabase();
    const snapshot = restore(exportSql(live));
    live.exec(`UPDATE party SET revision = 2, deletedAt = 300, updatedAt = 300 WHERE id = '${PARTY}';`);

    live.exec(buildPartyRecoverySql(snapshot, {
      campaignId: CAMPAIGN, partyId: PARTY, currentRevision: 2, currentlyDeleted: true, now: 5_000,
    }));
    expect(live.prepare('SELECT revision, deletedAt FROM party WHERE id = ?').get(PARTY))
      .toEqual({ revision: 3, deletedAt: null });
    expect(characters(live)).toHaveLength(2);
  });

  it('changes nothing when the party moved on after the script was generated', () => {
    const live = liveDatabase();
    const snapshot = restore(exportSql(live));
    live.exec(`UPDATE party SET revision = 2, name = 'Oops', updatedAt = 200 WHERE id = '${PARTY}';`);
    const sql = buildPartyRecoverySql(snapshot, {
      campaignId: CAMPAIGN, partyId: PARTY, currentRevision: 2, currentlyDeleted: false, now: 5_000,
    });
    // Someone edits again before the operator runs the script.
    live.exec(`UPDATE party SET revision = 3, name = 'Newer', updatedAt = 400 WHERE id = '${PARTY}';
      DELETE FROM partyCharacter WHERE id = 'char-2';`);

    live.exec(sql);
    expect(live.prepare('SELECT name, revision FROM party WHERE id = ?').get(PARTY)).toEqual({ name: 'Newer', revision: 3 });
    expect(characters(live).map((row) => (row as { id: string }).id)).toEqual(['char-1']);
  });

  it('refuses a snapshot where the party is missing or already deleted', () => {
    const live = liveDatabase();
    live.exec(`UPDATE party SET revision = 2, deletedAt = 300, updatedAt = 300 WHERE id = '${PARTY}';`);
    const snapshot = restore(exportSql(live));
    expect(() => buildPartyRecoverySql(snapshot, {
      campaignId: CAMPAIGN, partyId: PARTY, currentRevision: 2, currentlyDeleted: true, now: 1,
    })).toThrow(/already deleted/);
    expect(() => buildPartyRecoverySql(snapshot, {
      campaignId: 'other', partyId: PARTY, currentRevision: 2, currentlyDeleted: true, now: 1,
    })).toThrow(/not in the snapshot/);
  });
});
