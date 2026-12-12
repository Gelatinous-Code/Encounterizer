// ─── Non-combat text variety (issue #68) ─────────────────────────
// Measures repetition in the challenge frameworks' generated text, so a
// regression toward repeated or one-size-fits-all wording fails CI.
// Baselines measured on main before #68's fixes are noted per test.

import { describe, it, expect } from 'vitest';
import { seededRandom } from '../random';
import { THEME_PACKS } from '../../data/noncombat-themes';
import { GENERIC_WAYPOINTS, THEMED_WAYPOINTS, TRAP_FRAMES } from '../../data/noncombat-scenarios';
import { GRIM_RIDERS, textRng } from '../noncombat/theming';
import { generateNoncombat } from '../noncombat/generate';
import { buildClueWeb, investigation, INVESTIGATION_COMPLICATIONS, WHO_OBSERVATION_OBLIQUE } from '../challenge-frameworks/investigation';
import { trap } from '../challenge-frameworks/trap';
import { chase } from '../challenge-frameworks/chase';
import { skillChallenge } from '../challenge-frameworks/skill-challenge';
import type { Difficulty, ResolvedLevers, TimeBudget } from '../noncombat/types';

const SEEDS = 100;
const DIFFS: Difficulty[] = ['Easy', 'Medium', 'Hard'];
const BUDGETS: TimeBudget[] = ['quick', 'standard', 'set-piece'];

function mkLevers(difficulty: Difficulty, seed: number, over: Partial<ResolvedLevers> = {}): ResolvedLevers {
  return {
    partyLevel: 5, partySize: 4, difficulty,
    theme: THEME_PACKS[seed % THEME_PACKS.length],
    tone: 'standard', timeBudget: 'standard', seed, ...over,
  };
}

/** Replace every cast name with a placeholder, leaving only the phrasing. */
function shape(text: string, names: string[]): string {
  return names.reduce((t, n) => t.split(n).join('<who>').split(n.charAt(0).toUpperCase() + n.slice(1)).join('<who>'), text);
}

describe('textRng', () => {
  it('is deterministic per seed + salt, and independent across salts and neighbouring seeds', () => {
    const a = textRng({ seed: 42 }, 'x');
    const b = textRng({ seed: 42 }, 'x');
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(textRng({ seed: 42 }, 'x')()).not.toBe(textRng({ seed: 42 }, 'y')());
    // Neighbouring seeds must not all land on the same pick of a small pool.
    const firstPicks = new Set(Array.from({ length: 20 }, (_, i) => Math.floor(textRng({ seed: i + 1 }, 'x')() * 4)));
    expect(firstPicks.size).toBe(4);
  });
});

describe('investigation: clue cards never repeat within a web', () => {
  // Baseline on main: Hard set-piece 45/100 webs had a duplicate card,
  // Medium set-piece 11/100, Hard standard 6/100.
  it.each(DIFFS.flatMap(d => BUDGETS.map(b => [d, b] as const)))('%s × %s: 0 of 100 webs duplicate a card', (difficulty, timeBudget) => {
    let dupWebs = 0;
    for (let s = 0; s < SEEDS; s++) {
      const web = buildClueWeb(mkLevers(difficulty, s, { timeBudget }), seededRandom(s));
      const bodies = web.nodes.flatMap(n => n.clues.map(c => c.text));
      if (new Set(bodies).size !== bodies.length) dupWebs++;
    }
    expect(dupWebs).toBe(0);
  });

  it('a set-piece web reads varied: most cards use a phrasing no other card in the web uses', () => {
    let total = 0;
    let distinctShapes = 0;
    for (let s = 0; s < SEEDS; s++) {
      const lv = mkLevers('Hard', s, { timeBudget: 'set-piece' });
      const web = buildClueWeb(lv, seededRandom(s));
      const shapes = web.nodes.flatMap(n => n.clues.map(c => shape(c.text, [...lv.theme.cast, ...lv.theme.materials])));
      total += shapes.length;
      distinctShapes += new Set(shapes).size;
    }
    expect(distinctShapes / total).toBeGreaterThanOrEqual(0.95);
  });

  it('oblique observation clues on the Who node frame the witness as an observer, not a suspect', () => {
    let checked = 0;
    for (let s = 0; s < SEEDS; s++) {
      const lv = mkLevers('Hard', s); // Hard ⇒ every clue is oblique
      const web = buildClueWeb(lv, seededRandom(s));
      const allowed = new Set(lv.theme.cast.flatMap(witness =>
        WHO_OBSERVATION_OBLIQUE.map(t => t({ witness, material: '', focus: '' }))));
      for (const clue of web.nodes[web.nodes.length - 1].clues.filter(c => c.vector === 'observation')) {
        checked++;
        expect(allowed.has(clue.text), clue.text).toBe(true);
      }
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('red herrings and complications vary across seeds (baseline: 1 phrasing each)', () => {
    const herrings = { Easy: new Set<string>(), Hard: new Set<string>() };
    const complications = new Set<string>();
    for (let s = 0; s < SEEDS; s++) {
      for (const d of ['Easy', 'Hard'] as const) {
        const lv = mkLevers(d, s);
        const out = investigation.generate({ levers: lv, rng: seededRandom(s) });
        herrings[d].add(shape(out.clueWeb!.redHerring.text, lv.theme.cast));
        complications.add(out.complication);
      }
    }
    expect(herrings.Easy.size).toBeGreaterThanOrEqual(3);
    expect(herrings.Hard.size).toBeGreaterThanOrEqual(4);
    expect(complications.size).toBe(INVESTIGATION_COMPLICATIONS.length);
  });
});

describe('trap: tone text', () => {
  it('grim riders are drawn from the whole pool (baseline: 1 fixed rider)', () => {
    const riders = new Set<string>();
    for (let s = 0; s < SEEDS; s++) {
      const out = trap.generate({ levers: mkLevers('Hard', s, { tone: 'grim' }), rng: seededRandom(s) });
      const hit = GRIM_RIDERS.filter(r => out.stakes.includes(r));
      expect(hit).toHaveLength(1);
      riders.add(hit[0]);
    }
    expect(riders.size).toBe(GRIM_RIDERS.length);
  });

  it('escalation never says "each round" twice (baseline: 200/200 whimsical traps did)', () => {
    for (let s = 0; s < SEEDS; s++) {
      for (const tone of ['whimsical', 'standard', 'grim'] as const) {
        const out = trap.generate({ levers: mkLevers('Medium', s, { tone }), rng: seededRandom(s) });
        expect((out.stakes.match(/each round/g) ?? []).length, out.stakes).toBeLessThanOrEqual(1);
      }
    }
  });

  it('the trigger save follows the frame (STR for binding, CON for spores and swarms)', () => {
    const saves = new Set<string>();
    // The LCG's first draw barely moves across small consecutive seeds, so
    // spread the seeds out to reach every frame.
    for (let i = 0; i < 300; i++) {
      const s = i * 104729;
      const out = trap.generate({ levers: mkLevers('Medium', s), rng: seededRandom(s) });
      const frame = TRAP_FRAMES.find(f => out.name === f.name)!;
      expect(out.stakes).toContain(`${frame.save ?? 'DEX'} save for half`);
      saves.add(frame.save ?? 'DEX');
    }
    expect(saves).toEqual(new Set(['STR', 'DEX', 'CON']));
  });
});

describe('chase: themed waypoints', () => {
  // Baseline on main: 666 of 875 rounds in non-city chases drew an urban
  // waypoint (market stalls, alleys, rooftops) because the pool was global.
  it('every round draws from the generic pool or the chase theme\'s own pool', () => {
    const generic = new Set(GENERIC_WAYPOINTS.map(w => w.text));
    for (let s = 0; s < SEEDS * 2; s++) {
      const lv = mkLevers('Medium', s, { timeBudget: 'set-piece' });
      const own = new Set(THEMED_WAYPOINTS[lv.theme.id].map(w => w.text));
      const out = chase.generate({ levers: lv, rng: seededRandom(s) });
      for (const c of out.chase!.complications) {
        expect([...generic, ...own].some(t => c.text.endsWith(t)), `${lv.theme.id}: ${c.text}`).toBe(true);
      }
    }
  });

  it('round text carries no stacked em-dashes, trick round included', () => {
    for (let s = 0; s < SEEDS; s++) {
      const out = chase.generate({ levers: mkLevers('Hard', s), rng: seededRandom(s) });
      for (const c of out.skillChecks) {
        expect((c.onSuccess.match(/—/g) ?? []).length, c.onSuccess).toBe(0);
        expect((c.onFailure.match(/—/g) ?? []).length, c.onFailure).toBe(0);
      }
    }
  });
});

describe('skill challenge: per-skill narration', () => {
  it('each primary skill gets its own success and failure narration (baseline: 1 shared phrasing)', () => {
    for (let s = 0; s < SEEDS; s++) {
      const out = skillChallenge.generate({ levers: mkLevers('Medium', s), rng: seededRandom(s) });
      const primaries = out.skillChecks.slice(0, -1).filter(c => c.onSuccess.includes('One success'));
      expect(primaries.length).toBeGreaterThanOrEqual(4);
      expect(new Set(primaries.map(c => c.onSuccess)).size).toBe(primaries.length);
      expect(new Set(primaries.map(c => c.onFailure)).size).toBe(primaries.length);
    }
  });
});

describe('draw neutrality', () => {
  it('text variety does not move the main stream: names on the explicit-lever path match the pre-#68 output', () => {
    // Captured on main before #68 (structure dump, seeds × 7919).
    const got = [1, 2, 3].flatMap(i => (['investigation', 'trap', 'chase'] as const).map(kind => {
      const r = generateNoncombat({ kind, timeBudget: 'set-piece', seed: i * 7919 });
      return `${kind}:${i}:${r.name}|${r.reward}`;
    }));
    expect(got).toEqual([
      'investigation:1:The Vanished Seal|a blessing of the honored dead',
      'trap:1:The Drawbridge Counterweight|a canopic jar holding a preserved secret',
      'chase:1:The Flight Through Sealed Ground|a king\'s seal that still commands respect',
      'investigation:2:The Vanished Heirloom|a bound familiar willing to serve a new master',
      'trap:2:The Puppet Stage|a bound familiar willing to serve a new master',
      'chase:2:The Pursuit Through Crystal-lit Ground|safe passage through the sanctum\'s wards',
      'investigation:3:The Stolen Seal|a name written on a debt-forgiveness note',
      'trap:3:The Widow\'s Loom|a purse of foreign coin still warm from a heist',
      'chase:3:The Run Through Lantern-lit Ground|a name written on a debt-forgiveness note',
    ]);
  });
});
