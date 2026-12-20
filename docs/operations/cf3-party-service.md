# CF-3 cloud party schema and service

- **Owner:** Encounterizer maintainers (`@Daren9m` until delegated)
- **Covers:** CF-3.1 (party schema), CF-3.2 (server domain service), CF-3.3
  (Cloud Party UI), CF-3.4 (client concurrency contract), and CF-3.5
  (browser party import)
- **Rollout state:** merged dark. The API returns `404` unless the Worker has
  `CLOUD_PARTIES_ENABLED="true"`. Only `env.local` (and the Workers test pool)
  sets it. The UI reads the same flag from `/api/v1/auth/config`, so with the
  flag off every visitor keeps the browser Party Library. Staging and
  production are switched on in a separate, reviewed config change once CF-2
  is active in production.

## Data model (`migrations/0003_cf3_parties_characters.sql`)

`party` is a campaign-owned aggregate and `partyCharacter` rows belong to
exactly one party. Characters carry a composite foreign key
`(partyId, campaignId) → party(id, campaignId)`, so a character can never point
at a party in another campaign, and triggers forbid moving a party between
campaigns or a character between parties.

| Concern | Where it lives |
|---|---|
| Party fields | `name`, `archivedAt`, soft-delete `deletedAt` |
| Character fields | Mirrors `PartyMemberProfile` in `src/lib/party.ts`, plus `isActive` (on the roster vs benched) and `position` |
| Combat overrides | One nullable column per Battle Forecast override (`override*`); NULL means "use the class template". Save bonuses are all-or-nothing |
| Attendance | Durable roster membership is `isActive`. Per-scene attendance stays a transient selection, as it is today |
| Revisions | `party.revision`, advanced by exactly one on every committed change to the party or any character |
| Audit timestamps | `createdAt`/`updatedAt` on both tables, `createdByUserId`/`updatedByUserId` on parties (attribution only; nulled when an account is deleted) and `party.created` / `party.deleted` rows in `securityAuditEvent` |

Every value has the same range `CHECK` as the browser validator and the Zod
schema, so a direct D1 write cannot store a document the app would reject.

## Service contract (`src/lib/server/party-service.ts`)

| Operation | Capability | Notes |
|---|---|---|
| `listParties` | `party.read` | Live parties only; `?archived=include` adds archived ones. Capped at 100 per campaign, so the list is a single page |
| `getParty` | `party.read` | Players get a projection without DM `notes` |
| `createParty` | `party.write` | Requires `Idempotency-Key`; an exact retry replays the original party, a reused key with different input returns `409 IDEMPOTENCY_KEY_REUSED` |
| `updateParty` | `party.write` | Replaces the whole document. Requires `If-Match: W/"<partyId>:<revision>"`. Existing characters keep their IDs; omitted ones are removed; new ones get server IDs. A character ID from any other party returns `422 CHARACTER_NOT_IN_PARTY` |
| `deleteParty` | `party.write` | Requires `If-Match`. Soft delete: the party disappears from every read and write, but rows stay for operator recovery |

`party.read` is granted to owners, DMs, and players; `party.write` to owners and
DMs. Non-members get the same private `404 CAMPAIGN_NOT_FOUND` as every other
campaign route, and a party ID used under the wrong campaign returns
`404 PARTY_NOT_FOUND`.

### Concurrency

Missing `If-Match` returns `428`; a stale one returns `412 REVISION_CONFLICT`
with the current ETag and `currentRevision`. The service checks the revision
first for a fast answer, and the write itself sets `revision = expected + 1`
inside one D1 batch. The `party_revision_guard` trigger aborts the whole batch
unless that is exactly one more than the stored revision, so of two
simultaneous saves from the same revision exactly one commits and the other
gets `412`. There is no last-write-wins path.

## Cloud Party UI (CF-3.3) and client concurrency (CF-3.4)

`usePartyLibrary` is still the single entry point for every tool, and its
`updateLibrary(transform)` contract is unchanged. What it reads from now
depends on `src/app/hooks/party-source.ts`:

| Situation | Party Library source |
|---|---|
| Flag off, API unreachable, or signed out | Browser (IndexedDB), as before |
| Signed in, owner or DM of at least one campaign | That campaign in D1 (`src/lib/cloud-party-repository.ts`) |
| Signed in, chose "This browser only" | Browser |

The picker at the top of `/party` switches sources. The remembered choice is a
per-device UI preference in `localStorage`; it holds no party data. Player-only
campaigns are not offered because the role cannot write parties.

The cloud repository keeps only the last committed server copy of each party
in memory. An edit is shown optimistically, then turned into per-party
commands: `POST` (new party, with a fresh `Idempotency-Key`), `PUT` (changed
party, with `If-Match` set to the revision this client last read), or
`DELETE` (removed party, also with `If-Match`). Switching the active party is
local and sends nothing. On success the view adopts the server's response,
including server-assigned party and character IDs.

On `412` the client discards its optimistic copy, reloads that party, and shows
"This party changed somewhere else" with the latest version on screen. It never
retries the stale write, so a commit from another device is never overwritten;
the DM reapplies the edit against the fresh revision. A party deleted on
another device is reported the same way and is not recreated. Any other
failure rolls the view back to the committed server state. Tabs and devices
pick up each other's changes when the page regains focus or visibility.

Benched characters (`isActive = false`) have no roster equivalent in the tools
yet, so the client hides them and sends them back unchanged on every write.

Unit tests: `src/lib/__tests__/cloud-party-repository.test.ts` (fake server
with revisions) and `src/app/__tests__/party-source.test.ts`.

## Browser party import (CF-3.5)

In campaign mode, `/party` shows **Bring parties from this browser**
(`src/components/PartyBrowserImport.tsx`, logic in
`src/lib/party-cloud-import.ts`). It is a temporary migration path: nothing
else imports these two files, so deleting them removes the feature without
touching normal use.

1. **Preview.** The browser Party Library is read without writing anything
   (the IndexedDB document, or the legacy localStorage roster when there is
   no document). A future-version or invalid document imports nothing and
   says why. Active parties are preselected; archived ones are listed but
   unselected.
2. **Import.** Each chosen party is sent as a normal create. Its
   `Idempotency-Key` is a hash of the campaign, the browser party ID, and the
   party content, so repeating an identical import (double click, retry,
   second tab) returns the existing party instead of a duplicate; the server
   marks such a response with `Idempotent-Replayed: true`. The server's Zod
   schema validates every party again. A failure stops the run and keeps the
   parties already imported.
3. **Undo.** Right after an import, **Undo this import** deletes only parties
   this run created (never replays of an earlier import), each with `If-Match`
   at the revision it was created at. A party someone has edited since is
   kept and named in the result. Importing again after an undo works: the
   spent key returns `409 IDEMPOTENCY_KEY_REUSED`, and the client retries
   once with a fresh key.

The browser copies are never modified or deleted by the import.

## Recovering a deleted party

Until CF-3.6 ships a reviewed runbook, an operator can restore a party that was
deleted by mistake with a single statement. The guard trigger only watches the
`revision` column, so clearing `deletedAt` alone is allowed:

```sql
UPDATE party SET deletedAt = NULL WHERE id = '<partyId>' AND campaignId = '<campaignId>';
```

The next client edit must still present the party's current revision.

## Tests

`tests/worker/parties.test.ts` runs in the Workers runtime against the built
app and covers authentication, private 404s for non-members, cross-campaign ID
replay, character adoption, the player projection, `If-Match` enforcement,
stale and simultaneous writes, the trigger below the service, archive,
account-deletion attribution, soft delete, and audit rows.
`src/lib/server/party-rollout.test.ts` fails if staging, preview, or production
config turns the API on before the reviewed rollout change.
