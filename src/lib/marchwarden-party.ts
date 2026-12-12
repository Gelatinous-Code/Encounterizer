import { templateFor } from './character-import';
import {
  createPartyId,
  createPartyLibrary,
  type NewPartyMember,
  type PartyCombatOverrides,
  type PartyIdFactory,
  type PartyLibrary,
} from './party';

// ─── Marchwarden party files ─────────────────────────────────────
// Marchwarden (the Second Dawn guild site) derives each character's table
// numbers from its rules engine and exports them as a `marchwarden.party`
// file. This module is the reading side of that contract: it checks the file
// and turns it into a one-party Party Library, so the existing backup preview,
// merge and replace flow imports it. Version 1 is defined in Marchwarden's
// `packages/character-rules/src/combat-profile.ts`.

export const MARCHWARDEN_PARTY_FORMAT = 'marchwarden.party';
export const MARCHWARDEN_PARTY_VERSION = 1;
const MAX_MEMBERS = 50;

export type MarchwardenPartyResult =
  | { ok: true; library: PartyLibrary; warnings: string[] }
  | { ok: false; reason: 'invalid-document' | 'future-version'; error: string };

type Ability = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';
const ABILITIES: readonly Ability[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

interface MarchwardenAttack {
  name: string;
  toHit: number;
  damage: string;
  averageDamage: number | null;
}

interface MarchwardenMember {
  characterId: string;
  name: string;
  level: number;
  classLabel: string | null;
  classes: Array<{ name: string; level: number }>;
  armorClass: number;
  maxHp: number;
  initiativeBonus: number;
  passivePerception: number;
  saves: Record<Ability, number>;
  attacks: MarchwardenAttack[];
  spellcasting: { saveDc: number; attackBonus: number } | null;
  resistances: string[];
  immunities: string[];
  vulnerabilities: string[];
  conditionImmunities: string[];
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

const isInteger = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const textList = (value: unknown): string[] | null =>
  Array.isArray(value) && value.every(isText) ? value : null;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** True when a parsed JSON value claims to be a Marchwarden party file. */
export function isMarchwardenPartyDocument(value: unknown): boolean {
  return record(value)?.format === MARCHWARDEN_PARTY_FORMAT;
}

function readMember(value: unknown): MarchwardenMember | null {
  const member = record(value);
  if (!member) return null;
  const saves = record(member.saves);
  const classes = Array.isArray(member.classes) ? member.classes.map(record) : null;
  const attacks = Array.isArray(member.attacks) ? member.attacks.map(record) : null;
  const spellcasting = member.spellcasting === null ? null : record(member.spellcasting);
  const lists = ['resistances', 'immunities', 'vulnerabilities', 'conditionImmunities'].map((key) => textList(member[key]));
  if (
    !isText(member.characterId) || member.characterId.trim() === ''
    || !isText(member.name)
    || !isInteger(member.level)
    || !(member.classLabel === null || isText(member.classLabel))
    || !classes || !classes.every((entry) => entry && isText(entry.name) && isInteger(entry.level))
    || !isInteger(member.armorClass) || !isInteger(member.maxHp)
    || !isInteger(member.initiativeBonus) || !isInteger(member.passivePerception)
    || !saves || !ABILITIES.every((ability) => isInteger(saves[ability]))
    || !attacks || !attacks.every((entry) => entry
      && isText(entry.name) && isInteger(entry.toHit) && isText(entry.damage)
      && (entry.averageDamage === null || (typeof entry.averageDamage === 'number' && entry.averageDamage >= 0)))
    || (member.spellcasting !== null && !(spellcasting && isInteger(spellcasting.saveDc) && isInteger(spellcasting.attackBonus)))
    || lists.some((list) => list === null)
  ) return null;
  const [resistances, immunities, vulnerabilities, conditionImmunities] = lists as string[][];
  return {
    characterId: member.characterId,
    name: member.name,
    level: member.level,
    classLabel: member.classLabel as string | null,
    classes: (classes as Array<Record<string, unknown>>).map((entry) => ({ name: entry.name as string, level: entry.level as number })),
    armorClass: member.armorClass,
    maxHp: member.maxHp,
    initiativeBonus: member.initiativeBonus,
    passivePerception: member.passivePerception,
    saves: Object.fromEntries(ABILITIES.map((ability) => [ability, saves[ability]])) as Record<Ability, number>,
    attacks: (attacks as Array<Record<string, unknown>>).map((entry) => ({
      name: entry.name as string,
      toHit: entry.toHit as number,
      damage: entry.damage as string,
      averageDamage: entry.averageDamage as number | null,
    })),
    spellcasting: spellcasting ? { saveDc: spellcasting.saveDc as number, attackBonus: spellcasting.attackBonus as number } : null,
    resistances,
    immunities,
    vulnerabilities,
    conditionImmunities,
  };
}

function memberNotes(member: MarchwardenMember): string {
  const attack = member.attacks[0];
  const lines = [
    'Imported from Marchwarden.',
    attack ? `Best attack: ${attack.name} ${attack.toHit >= 0 ? '+' : ''}${attack.toHit}, ${attack.damage}.` : null,
    member.spellcasting ? `Spell save DC ${member.spellcasting.saveDc}, spell attack ${member.spellcasting.attackBonus >= 0 ? '+' : ''}${member.spellcasting.attackBonus}.` : null,
    member.resistances.length ? `Resistances: ${member.resistances.join(', ')}.` : null,
    member.immunities.length ? `Immunities: ${member.immunities.join(', ')}.` : null,
    member.vulnerabilities.length ? `Vulnerabilities: ${member.vulnerabilities.join(', ')}.` : null,
    member.conditionImmunities.length ? `Condition immunities: ${member.conditionImmunities.join(', ')}.` : null,
  ];
  return lines.filter(Boolean).join(' ').slice(0, 2_000);
}

/** The class that decides the Forecast template: the highest-level class, else the label. */
function primaryClass(member: MarchwardenMember): string {
  return [...member.classes].sort((left, right) => right.level - left.level)[0]?.name
    ?? member.classLabel
    ?? '';
}

function toPartyMember(member: MarchwardenMember, warnings: string[]): NewPartyMember {
  const label = member.name.trim() || 'A character';
  const className = primaryClass(member);
  const template = templateFor(className);
  if (!template.mapped) {
    warnings.push(`${label}: the class “${className || 'unknown'}” has no Battle Forecast template, so the Champion Fighter template is used for behaviour. The imported numbers still apply.`);
  }
  if (member.classes.length > 1) {
    warnings.push(`${label} is multiclassed; the ${className} template is only a starting point.`);
  }
  const attack = member.attacks[0];
  if (!attack) {
    warnings.push(`${label} has no attack on their sheet, so the class template's attack is used.`);
  }
  const overrides: PartyCombatOverrides = {
    ac: clamp(member.armorClass, 1, 100),
    maxHp: clamp(member.maxHp, 1, 1_000_000),
    saveBonuses: {
      dex: clamp(member.saves.dex, -50, 100),
      con: clamp(member.saves.con, -50, 100),
      wis: clamp(member.saves.wis, -50, 100),
    },
    ...(attack ? { attackBonus: clamp(attack.toHit, -50, 100) } : {}),
    ...(attack && attack.averageDamage !== null ? { avgDamagePerHit: Math.min(attack.averageDamage, 1_000_000) } : {}),
    ...(member.spellcasting ? { spellDc: clamp(member.spellcasting.saveDc, 1, 100) } : {}),
  };
  return {
    id: `marchwarden-${member.characterId}`.slice(0, 200),
    name: member.name.trim().slice(0, 120),
    level: clamp(member.level, 1, 20),
    templateId: template.templateId,
    ...(member.classLabel ? { classLabel: member.classLabel.slice(0, 120) } : {}),
    initiativeBonus: clamp(member.initiativeBonus, -30, 30),
    passivePerception: clamp(member.passivePerception, 0, 100),
    overrides,
    notes: memberNotes(member),
  };
}

/**
 * Reads a `marchwarden.party` file into a one-party Party Library. Members
 * keep a durable ID based on their Marchwarden character, so the merge flow
 * can tell a re-imported character from a new one.
 */
export function parseMarchwardenParty(
  value: unknown,
  options: { now?: number; createId?: PartyIdFactory } = {},
): MarchwardenPartyResult {
  const file = record(value);
  if (!file || file.format !== MARCHWARDEN_PARTY_FORMAT) {
    return { ok: false, reason: 'invalid-document', error: 'That file is not a Marchwarden party file.' };
  }
  if (!isInteger(file.version) || file.version < 1) {
    return { ok: false, reason: 'invalid-document', error: 'That Marchwarden party file has no valid version.' };
  }
  if (file.version > MARCHWARDEN_PARTY_VERSION) {
    return {
      ok: false,
      reason: 'future-version',
      error: `That Marchwarden party file uses version ${file.version}, which this version of Encounterizer cannot read yet.`,
    };
  }
  if (!Array.isArray(file.members) || file.members.length === 0 || file.members.length > MAX_MEMBERS) {
    return { ok: false, reason: 'invalid-document', error: `A Marchwarden party file must hold 1 to ${MAX_MEMBERS} characters.` };
  }
  const members: MarchwardenMember[] = [];
  for (const [index, entry] of file.members.entries()) {
    const member = readMember(entry);
    if (!member) {
      return { ok: false, reason: 'invalid-document', error: `Character ${index + 1} in that Marchwarden party file is incomplete or malformed.` };
    }
    members.push(member);
  }
  const ids = new Set(members.map((member) => member.characterId));
  if (ids.size !== members.length) {
    return { ok: false, reason: 'invalid-document', error: 'That Marchwarden party file lists the same character twice.' };
  }
  const warnings: string[] = [];
  const partyMembers = members.map((member) => toPartyMember(member, warnings));
  const name = isText(file.name) && file.name.trim() ? file.name.trim().slice(0, 120) : 'Guild party';
  const library = createPartyLibrary(name, partyMembers, {
    now: options.now,
    createId: options.createId ?? createPartyId,
  });
  return { ok: true, library, warnings };
}
