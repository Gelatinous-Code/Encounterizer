// CF-3.6 operator tool. See docs/operations/cf3-party-backup-recovery.md.
//
//   tsx scripts/cloud-recovery/cli.ts drill --env local|staging|production [--keep <file>]
//   tsx scripts/cloud-recovery/cli.ts verify --file <export.sql>
//   tsx scripts/cloud-recovery/cli.ts party-sql --file <export.sql> --campaign <id> --party <id>
//       --current-revision <n> [--currently-deleted] > recover.sql

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { buildPartyRecoverySql, restoreExport, verifyRestoredDatabase } from './lib';

const ROOT = resolve(import.meta.dirname, '..', '..');

const DATABASES = {
  local: { name: 'encounterizer-preview', env: 'local', location: '--local' },
  staging: { name: 'encounterizer-stg', env: 'staging', location: '--remote' },
  production: { name: 'encounterizer-prod', env: 'production', location: '--remote' },
} as const;

type EnvName = keyof typeof DATABASES;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function restored(file: string): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  try {
    restoreExport(db, readFileSync(file, 'utf8'));
  } catch (error) {
    fail(`Restore failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  return db;
}

function verify(file: string): void {
  const migrations = readdirSync(join(ROOT, 'migrations')).filter((name) => name.endsWith('.sql')).sort();
  const report = verifyRestoredDatabase(restored(file), migrations);
  console.log(`Restored ${file} into an empty database.`);
  console.table(report.tables);
  if (!report.ok) {
    for (const problem of report.problems) console.error(`✗ ${problem}`);
    fail('Backup verification FAILED.');
  }
  console.log('✓ Schema, triggers, integrity, foreign keys, migrations, and party ownership all check out.');
}

function exportDatabase(envName: EnvName, output: string): void {
  const database = DATABASES[envName];
  execFileSync('npx', [
    'wrangler', 'd1', 'export', database.name, database.location,
    '--env', database.env, '--output', output, '--skip-confirmation',
  ], { cwd: ROOT, stdio: 'inherit' });
}

const [command, ...rest] = process.argv.slice(2);
const { values } = parseArgs({
  args: rest,
  options: {
    env: { type: 'string' },
    file: { type: 'string' },
    keep: { type: 'string' },
    campaign: { type: 'string' },
    party: { type: 'string' },
    'current-revision': { type: 'string' },
    'currently-deleted': { type: 'boolean', default: false },
  },
});

if (command === 'drill') {
  const envName = (values.env ?? 'local') as EnvName;
  if (!(envName in DATABASES)) fail('--env must be local, staging, or production.');
  const output = join(mkdtempSync(join(tmpdir(), 'd1-drill-')), `${envName}.sql`);
  exportDatabase(envName, output);
  verify(output);
  if (values.keep) {
    renameSync(output, resolve(values.keep));
    console.log(`Kept the export at ${resolve(values.keep)}. It contains account data: store it privately.`);
  }
} else if (command === 'verify') {
  if (!values.file) fail('verify needs --file <export.sql>.');
  verify(values.file);
} else if (command === 'party-sql') {
  const revision = Number(values['current-revision']);
  if (!values.file || !values.campaign || !values.party || !Number.isSafeInteger(revision) || revision < 1) {
    fail('party-sql needs --file, --campaign, --party, and --current-revision <n>.');
  }
  process.stdout.write(buildPartyRecoverySql(restored(values.file), {
    campaignId: values.campaign,
    partyId: values.party,
    currentRevision: revision,
    currentlyDeleted: values['currently-deleted'] ?? false,
    now: Date.now(),
  }));
} else {
  fail('Usage: cli.ts drill|verify|party-sql (see the header of this file).');
}
