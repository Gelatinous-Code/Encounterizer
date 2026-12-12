import { describe, expect, it } from 'vitest';
import {
  MARCHWARDEN_PARTY_FORMAT,
  parseMarchwardenParty,
} from '@/lib/marchwarden-party';
import { mergePartyLibraries, parsePartyLibraryBackup, previewPartyLibraryImport } from '@/lib/party-backup';
import { isPartyLibrary, createPartyLibrary, type PartyIdFactory } from '@/lib/party';
import { partyToBattleCombatants, partyToSimPlayers } from '@/lib/party-adapters';

function deterministicIds(): PartyIdFactory {
  const counts = { party: 0, member: 0 };
  return (kind) => `${kind}-${++counts[kind]}`;
}

// Shaped exactly as Marchwarden's `partyFile()` writes version 1.
function member(overrides: Record<string, unknown> = {}) {
  return {
    characterId: 'character-0001',
    name: 'Aster Brightmantle',
    level: 5,
    classLabel: 'Fighter',
    classes: [{ name: 'Fighter', level: 5 }],
    armorClass: 18,
    maxHp: 44,
    currentHp: 30,
    tempHp: 0,
    initiativeBonus: 2,
    passivePerception: 13,
    speed: 30,
    saves: { str: 7, dex: 2, con: 6, int: 0, wis: 1, cha: -1 },
    attacks: [{ name: 'Longsword', toHit: 7, damage: '1d8 + 4', averageDamage: 8, damageType: 'S' }],
    spellcasting: null,
    resistances: ['Fire'],
    immunities: [],
    vulnerabilities: [],
    conditionImmunities: [],
    ...overrides,
  };
}

function file(members: unknown[] = [member()], extra: Record<string, unknown> = {}) {
  return {
    format: MARCHWARDEN_PARTY_FORMAT,
    version: 1,
    exportedAt: '2026-12-12T14:00:00.000Z',
    name: 'Saturday table',
    members,
    ...extra,
  };
}

describe('parseMarchwardenParty', () => {
  it('turns a guild party into one valid party with the derived numbers', () => {
    const result = parseMarchwardenParty(file(), { now: 100, createId: deterministicIds() });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(isPartyLibrary(result.library)).toBe(true);
    const [party] = result.library.parties;
    expect(party.name).toBe('Saturday table');
    expect(result.library.activePartyId).toBe(party.id);
    expect(party.members[0]).toMatchObject({
      id: 'marchwarden-character-0001',
      name: 'Aster Brightmantle',
      level: 5,
      templateId: 'fighter-champion',
      classLabel: 'Fighter',
      initiativeBonus: 2,
      passivePerception: 13,
      overrides: { ac: 18, maxHp: 44, attackBonus: 7, avgDamagePerHit: 8, saveBonuses: { dex: 2, con: 6, wis: 1 } },
    });
    expect(party.members[0].notes).toContain('Resistances: Fire.');
    expect(result.warnings).toEqual([]);
  });

  it('feeds the Battle Organizer and the Forecast with the imported numbers', () => {
    const result = parseMarchwardenParty(file(), { now: 100, createId: deterministicIds() });
    if (!result.ok) throw new Error(result.error);
    const party = result.library.parties[0];
    expect(partyToBattleCombatants(party)[0]).toMatchObject({ name: 'Aster Brightmantle', armorClass: 18, maxHp: 44 });
    expect(partyToSimPlayers(party)[0]).toMatchObject({ ac: 18, maxHp: 44, attackBonus: 7, avgDamagePerHit: 8 });
  });

  it('keeps the spell DC and picks the template from the highest-level class', () => {
    const result = parseMarchwardenParty(file([member({
      classLabel: 'Wizard / Cleric',
      classes: [{ name: 'Cleric', level: 1 }, { name: 'Wizard', level: 4 }],
      attacks: [],
      spellcasting: { saveDc: 14, attackBonus: 6 },
    })]), { createId: deterministicIds() });
    if (!result.ok) throw new Error(result.error);
    const imported = result.library.parties[0].members[0];
    expect(imported.templateId).toBe('wizard-evoker');
    expect(imported.overrides).toMatchObject({ spellDc: 14 });
    expect(imported.overrides?.attackBonus).toBeUndefined();
    expect(result.warnings.join(' ')).toMatch(/multiclassed/);
    expect(result.warnings.join(' ')).toMatch(/no attack/);
  });

  it('warns when a guild class has no Forecast template', () => {
    const result = parseMarchwardenParty(file([member({ classLabel: 'Testblade', classes: [{ name: 'Testblade', level: 1 }] })]));
    if (!result.ok) throw new Error(result.error);
    expect(result.library.parties[0].members[0].templateId).toBe('fighter-champion');
    expect(result.warnings[0]).toMatch(/Testblade/);
  });

  it('refuses a newer version, an empty party, a malformed member and a repeated character', () => {
    expect(parseMarchwardenParty(file(undefined, { version: 2 }))).toMatchObject({ ok: false, reason: 'future-version' });
    expect(parseMarchwardenParty(file([]))).toMatchObject({ ok: false, reason: 'invalid-document' });
    expect(parseMarchwardenParty(file([member({ armorClass: '18' })]))).toMatchObject({ ok: false, reason: 'invalid-document' });
    expect(parseMarchwardenParty(file([member(), member()]))).toMatchObject({ ok: false, reason: 'invalid-document' });
  });
});

describe('Marchwarden files in the Party Library import flow', () => {
  it('previews and merges as a new party beside the current one', () => {
    const parsed = parsePartyLibraryBackup(JSON.stringify(file()), 100);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const current = createPartyLibrary('Home game', [{ name: 'Bram', templateId: 'cleric-life', level: 3 }], {
      now: 10, createId: deterministicIds(),
    });
    expect(previewPartyLibraryImport(current, parsed.library)).toMatchObject({ parties: 1, members: 1 });
    const merged = mergePartyLibraries(current, parsed.library, { createId: deterministicIds() }).library;
    expect(merged.parties.map((party) => party.name)).toEqual(['Home game', 'Saturday table']);
    expect(isPartyLibrary(merged)).toBe(true);
  });

  it('reports a bad guild file instead of reading it as a backup', () => {
    const parsed = parsePartyLibraryBackup(JSON.stringify(file([])));
    expect(parsed).toMatchObject({ ok: false, reason: 'invalid-document' });
    if (!parsed.ok) expect(parsed.error).toMatch(/Marchwarden/);
  });
});
