PRAGMA foreign_keys = ON;

-- CF-3.1 Cloud Party schema.
--
-- A party is a campaign-owned aggregate: its characters are only ever changed
-- through the party, and every committed change to the party or any of its
-- characters advances the party's integer revision by exactly one. Encounter
-- attendance stays a per-scene selection (see src/lib/party.ts); the durable
-- `isActive` flag below only records whether a character is on the current
-- roster or benched.
--
-- Creator/updater IDs are attribution, not access. They are nulled when an
-- account is deleted so campaign data is never orphaned or blocks deletion.
CREATE TABLE party (
  id TEXT PRIMARY KEY NOT NULL,
  campaignId TEXT NOT NULL REFERENCES campaign(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  createdByUserId TEXT REFERENCES user(id) ON DELETE SET NULL,
  updatedByUserId TEXT REFERENCES user(id) ON DELETE SET NULL,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL CHECK (updatedAt >= createdAt),
  archivedAt INTEGER,
  deletedAt INTEGER,
  -- CF-0.4 creation idempotency: a retried create with the same key and the
  -- same canonical input replays the original party instead of duplicating it.
  createIdempotencyKey TEXT CHECK (createIdempotencyKey IS NULL OR length(createIdempotencyKey) BETWEEN 8 AND 128),
  createRequestHash TEXT CHECK (createRequestHash IS NULL OR length(createRequestHash) = 64),
  -- Lets characters carry a composite foreign key that pins them to the same
  -- campaign as their party.
  UNIQUE (id, campaignId)
);

CREATE INDEX party_campaign_live_idx
  ON party (campaignId, updatedAt DESC, id)
  WHERE deletedAt IS NULL;
CREATE UNIQUE INDEX party_create_idempotency_uidx
  ON party (campaignId, createdByUserId, createIdempotencyKey)
  WHERE createIdempotencyKey IS NOT NULL;
CREATE INDEX party_deletedAt_idx
  ON party (deletedAt)
  WHERE deletedAt IS NOT NULL;

CREATE TABLE partyCharacter (
  id TEXT PRIMARY KEY NOT NULL,
  partyId TEXT NOT NULL,
  campaignId TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 99),
  -- Legacy browser parties allow a blank character name; adapters supply a
  -- display fallback.
  name TEXT NOT NULL CHECK (length(name) <= 120),
  playerName TEXT CHECK (playerName IS NULL OR length(playerName) <= 120),
  level INTEGER NOT NULL CHECK (level BETWEEN 1 AND 20),
  templateId TEXT NOT NULL CHECK (length(trim(templateId)) BETWEEN 1 AND 120),
  classLabel TEXT CHECK (classLabel IS NULL OR length(classLabel) <= 120),
  initiativeBonus INTEGER CHECK (initiativeBonus IS NULL OR initiativeBonus BETWEEN -30 AND 30),
  passivePerception INTEGER CHECK (passivePerception IS NULL OR passivePerception BETWEEN 0 AND 100),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 2000),
  isActive INTEGER NOT NULL DEFAULT 1 CHECK (isActive IN (0, 1)),

  -- Battle Forecast combat overrides. NULL means "derive from the class
  -- template"; a value means the DM explicitly customized it.
  overrideAc INTEGER CHECK (overrideAc IS NULL OR overrideAc BETWEEN 1 AND 100),
  overrideMaxHp INTEGER CHECK (overrideMaxHp IS NULL OR overrideMaxHp BETWEEN 1 AND 1000000),
  overrideAttackBonus INTEGER CHECK (overrideAttackBonus IS NULL OR overrideAttackBonus BETWEEN -50 AND 100),
  overrideAttacksPerRound INTEGER CHECK (overrideAttacksPerRound IS NULL OR overrideAttacksPerRound BETWEEN 1 AND 100),
  overrideAvgDamagePerHit REAL CHECK (overrideAvgDamagePerHit IS NULL OR overrideAvgDamagePerHit BETWEEN 0 AND 1000000),
  overrideHealingPerRound REAL CHECK (overrideHealingPerRound IS NULL OR overrideHealingPerRound BETWEEN 0 AND 1000000),
  overrideSpellDc INTEGER CHECK (overrideSpellDc IS NULL OR overrideSpellDc BETWEEN 1 AND 100),
  overrideAvgSpellDamagePerRound REAL CHECK (overrideAvgSpellDamagePerRound IS NULL OR overrideAvgSpellDamagePerRound BETWEEN 0 AND 1000000),
  -- Save bonuses are all-or-nothing, matching PartySaveBonuses.
  overrideSaveDex INTEGER CHECK (overrideSaveDex IS NULL OR overrideSaveDex BETWEEN -50 AND 100),
  overrideSaveCon INTEGER CHECK (overrideSaveCon IS NULL OR overrideSaveCon BETWEEN -50 AND 100),
  overrideSaveWis INTEGER CHECK (overrideSaveWis IS NULL OR overrideSaveWis BETWEEN -50 AND 100),

  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL CHECK (updatedAt >= createdAt),

  CHECK (
    (overrideSaveDex IS NULL AND overrideSaveCon IS NULL AND overrideSaveWis IS NULL)
    OR (overrideSaveDex IS NOT NULL AND overrideSaveCon IS NOT NULL AND overrideSaveWis IS NOT NULL)
  ),
  FOREIGN KEY (partyId, campaignId)
    REFERENCES party (id, campaignId) ON DELETE CASCADE
);

CREATE INDEX partyCharacter_party_position_idx
  ON partyCharacter (partyId, position, id);
CREATE INDEX partyCharacter_campaignId_idx
  ON partyCharacter (campaignId);

-- Revision guard. The service writes `revision = <expected> + 1`; when the
-- stored revision is no longer <expected>, or the party was deleted, the whole
-- D1 batch aborts so a stale client can never silently overwrite a newer
-- commit (CF-0.4: compare and mutation happen in one transaction). Every
-- service write to a party sets `revision`; the guard is scoped to that column
-- so the account-deletion `ON DELETE SET NULL` cascade on attribution columns
-- is not mistaken for a stale write.
CREATE TRIGGER party_revision_guard
BEFORE UPDATE OF revision ON party
WHEN NEW.revision <> OLD.revision + 1
  OR OLD.deletedAt IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'PARTY_REVISION_CONFLICT');
END;

-- A party never moves between campaigns, and a character never moves between
-- parties. Both would bypass the tenancy check made on the original owner.
CREATE TRIGGER party_campaign_immutable
BEFORE UPDATE OF campaignId ON party
WHEN NEW.campaignId <> OLD.campaignId
BEGIN
  SELECT RAISE(ABORT, 'PARTY_CAMPAIGN_IMMUTABLE');
END;

CREATE TRIGGER partyCharacter_party_immutable
BEFORE UPDATE OF partyId, campaignId ON partyCharacter
WHEN NEW.partyId <> OLD.partyId OR NEW.campaignId <> OLD.campaignId
BEGIN
  SELECT RAISE(ABORT, 'CHARACTER_PARTY_IMMUTABLE');
END;
