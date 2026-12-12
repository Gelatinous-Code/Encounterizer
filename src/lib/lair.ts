// ─── Lair Fights ────────────────────────────────────────────────
// 2024 stat blocks give some legendary creatures a higher XP value and an
// extra legendary action use when they are fought in their lair
// (e.g. "XP 11,500, or 13,000 in lair" / "Legendary Action Uses: 3 (4 in Lair)").
// These helpers are the single place that decides which value applies.

import type { EncounterMonster, Monster } from './types';

/** True when the stat block changes in any way inside its lair. */
export function hasLairVariant(monster: Monster): boolean {
  return monster.xpLair !== undefined || monster.legendary?.actionsPerRoundLair !== undefined;
}

/** XP for one creature, using the lair value when it is fought there. */
export function monsterXp(monster: Monster, inLair = false): number {
  return inLair && monster.xpLair !== undefined ? monster.xpLair : monster.xp;
}

/** XP for an encounter roster line (all copies of one stat block). */
export function encounterMonsterXp(entry: EncounterMonster): number {
  return monsterXp(entry.monster, entry.inLair === true) * entry.count;
}

/** Total XP for a roster: a raw sum, with no 2024 count multiplier. */
export function encounterTotalXp(monsters: readonly EncounterMonster[]): number {
  return monsters.reduce((sum, entry) => sum + encounterMonsterXp(entry), 0);
}

/** Legendary action uses per round (0 for non-legendary creatures). */
export function legendaryActionUses(monster: Monster, inLair = false): number {
  if (!monster.legendary) return 0;
  return inLair && monster.legendary.actionsPerRoundLair !== undefined
    ? monster.legendary.actionsPerRoundLair
    : monster.legendary.actionsPerRound;
}
