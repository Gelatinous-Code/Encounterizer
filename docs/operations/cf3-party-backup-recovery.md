# CF-3.6 D1 backup verification and party recovery

- **Owner:** Encounterizer maintainers (`@Daren9m` until delegated)
- **Covers:** CF-3.6. Proves a D1 export restores cleanly, and shows how to put
  one party back after operator or user error without rolling back anyone
  else's data.
- **Tooling:** `scripts/cloud-recovery/` (`cli.ts` for operators, `lib.ts`
  tested by `lib.test.ts`)

## What protects party data

| Layer | Protects against | Window |
|---|---|---|
| Revision checks (`If-Match`, `party_revision_guard`) | Stale clients overwriting newer edits | Always |
| Soft delete (`party.deletedAt`) | Accidental party deletion; rows stay in D1 | Until a purge job exists (none yet) |
| [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) | Any bad write, whole database | Any minute in the last 30 days (Workers Paid; 7 on Free) |
| `wrangler d1 export` files | Anything older than Time Travel, or a copy kept off Cloudflare | As long as the file is kept |

Time Travel restores the **whole database in place**. It cannot read the past
without restoring, and there is no clone yet. So do not use it to fix one
party in a live database; use it (or an export) as the *source* for the
single-party recovery below.

Export files contain account data (emails, sessions). Keep them in private
storage, never in the repository, and delete them when the incident closes.

## Restore drill

Run this before relying on backups for an environment, after every schema
migration, and at least monthly once production holds real campaigns:

```bash
npm run cf:d1:drill -- --env local        # local wrangler D1
npm run cf:d1:drill -- --env staging      # needs Cloudflare credentials
npm run cf:d1:drill -- --env production --keep ./incident/prod.sql
```

The drill exports the database with `wrangler d1 export`, restores the file
into an empty SQLite database, and fails unless:

- every statement in the export loads (schema, data, indexes, triggers);
- `PRAGMA integrity_check` is `ok` and `PRAGMA foreign_key_check` is empty;
- the identity, campaign, and party tables exist, and the revision and
  tenancy triggers are present;
- every migration in `migrations/` is recorded in `d1_migrations`;
- no character points at a missing party and no party at a missing campaign.

It prints row counts per table; compare them with the live database if a
number looks wrong. `--keep <file>` saves the export for later use, and
`npm run cf:d1:drill:verify -- --file <export.sql>` re-checks a saved one.

Verified 2026-12-14 against local D1 with real party data: the export
restored cleanly and all checks passed.

## Recovering one party

### A party was deleted

Deleting soft-deletes. Find it, then undelete it:

```bash
npx wrangler d1 execute encounterizer-prod --remote --env production --command \
  "SELECT id, name, revision, deletedAt FROM party WHERE campaignId = '<campaignId>' AND deletedAt IS NOT NULL ORDER BY deletedAt DESC"

npx wrangler d1 execute encounterizer-prod --remote --env production --command \
  "UPDATE party SET deletedAt = NULL WHERE id = '<partyId>' AND campaignId = '<campaignId>' AND deletedAt IS NOT NULL"
```

Only `deletedAt` changes, which the revision guard allows. The characters were
never removed, so the party comes back exactly as it was deleted.

### A party was edited wrongly (or deleted after a bad edit)

1. **Get a snapshot from before the mistake.** Use the newest export file
   taken before it, if there is one. Otherwise take one from Time Travel in a
   short maintenance window, because the database briefly holds the old state:

   ```bash
   DB="encounterizer-prod --remote --env production"
   npx wrangler d1 export $DB --output ./incident/now.sql        # safety copy
   npx wrangler d1 time-travel info $DB                           # note the current bookmark
   npx wrangler d1 time-travel restore $DB --timestamp=<RFC3339 just before the mistake>
   npx wrangler d1 export $DB --output ./incident/before.sql
   npx wrangler d1 time-travel restore $DB --bookmark=<bookmark noted above>
   ```

   Any write that lands between the two restores is lost, so keep that gap to
   a minute and pause traffic if you can. Check `now.sql` against the live
   data afterwards with the drill's row counts.

2. **Read the live revision.**

   ```bash
   npx wrangler d1 execute $DB --command \
     "SELECT revision, deletedAt FROM party WHERE id = '<partyId>' AND campaignId = '<campaignId>'"
   ```

3. **Generate the recovery SQL and read it.**

   ```bash
   npm run --silent cf:party:recover-sql -- --file ./incident/before.sql \
     --campaign <campaignId> --party <partyId> --current-revision <revision> \
     [--currently-deleted] > ./incident/recover.sql
   ```

   The script restores the snapshot's name, archive state, and every
   character with its original ID and position, as one new revision
   (`revision + 1`). Every statement is conditional on the live revision
   still being `<revision>`, so if someone edits the party before you run it,
   the script changes nothing; read the revision again and regenerate.

4. **Apply it.**

   ```bash
   npx wrangler d1 execute $DB --file ./incident/recover.sql
   ```

   Open clients that still hold the old revision get a 412 on their next
   save and reload the recovered party, so nobody overwrites it.

Verified 2026-12-14 on local D1: a party renamed and emptied through the API
was restored to its snapshot name and four original character IDs at the next
revision, and running the same script a second time changed nothing.

## Not yet covered

- Exports are manual. Scheduled exports to private R2 (for retention beyond
  Time Travel) belong with the background-work milestone (CF-7).
- Soft-deleted parties are never purged. A purge job must respect the
  retention rules in `docs/architecture/data-governance-and-threat-model.md`.
