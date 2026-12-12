# CF-3 cloud party schema and service

- **Owner:** Encounterizer maintainers (`@Daren9m` until delegated)
- **Covers:** CF-3.1 (party schema) and CF-3.2 (server domain service)
- **Rollout state:** merged dark. The API returns `404` unless the Worker has
  `CLOUD_PARTIES_ENABLED="true"`. Only `env.local` (and the Workers test pool)
  sets it. CF-3.3 turns it on together with the Cloud Party UI.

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
config turns the API on before CF-3.3.
