import { describe, expect, it } from 'vitest';
import { ALL_MONSTERS, getMonsterByName } from '@/data';
import {
  encounterMonsterXp,
  encounterTotalXp,
  hasLairVariant,
  legendaryActionUses,
  monsterXp,
} from '@/lib/lair';
import { summarizeEncounter } from '@/lib/encounter-generator';
import type { Monster } from '@/lib/types';

function bestiary(name: string): Monster {
  const monster = getMonsterByName(name);
  if (!monster) throw new Error(`bestiary missing ${name}`);
  return monster;
}

describe('lair fights', () => {
  it('uses the 2024 lair XP only when the creature is in its lair', () => {
    const dragon = bestiary('Adult Black Dragon');
    expect(monsterXp(dragon)).toBe(11500);
    expect(monsterXp(dragon, true)).toBe(13000);
    expect(encounterMonsterXp({ monster: dragon, count: 2, inLair: true })).toBe(26000);
  });

  it('falls back to normal XP and uses for creatures without a lair', () => {
    const ogre = bestiary('Ogre');
    expect(hasLairVariant(ogre)).toBe(false);
    expect(monsterXp(ogre, true)).toBe(ogre.xp);
    expect(legendaryActionUses(ogre, true)).toBe(0);
  });

  it('gives lair legendary action uses', () => {
    const lich = bestiary('Lich');
    expect(legendaryActionUses(lich)).toBe(3);
    expect(legendaryActionUses(lich, true)).toBe(4);
  });

  it('counts lair XP toward the encounter budget', () => {
    const dragon = bestiary('Adult Black Dragon');
    const ogre = bestiary('Ogre');
    const party = {
      id: 'p', name: 'Party',
      members: Array.from({ length: 4 }, (_, i) => ({ name: `PC ${i + 1}`, level: 15, className: 'Fighter' })),
    };
    const roster = [{ monster: dragon, count: 1, inLair: true }, { monster: ogre, count: 2 }];
    expect(encounterTotalXp(roster)).toBe(13000 + ogre.xp * 2);
    expect(summarizeEncounter(roster, party).totalXp).toBe(13000 + ogre.xp * 2);
    expect(summarizeEncounter([{ monster: dragon, count: 1 }], party).totalXp).toBe(11500);
  });

  it('imports lair values for every SRD creature whose stat block has them', () => {
    const lairCreatures = ALL_MONSTERS.filter(hasLairVariant);
    expect(lairCreatures.length).toBe(27);
    for (const monster of lairCreatures) {
      expect(monster.hasLair, monster.name).toBe(true);
      expect(monster.xpLair, monster.name).toBeGreaterThan(monster.xp);
      expect(monster.legendary?.actionsPerRoundLair, monster.name).toBe(monster.legendary!.actionsPerRound + 1);
    }
  });
});
