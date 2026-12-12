// src/lib/challenge-frameworks/investigation.ts
// ─── Investigation ───────────────────────────────────────────────
// Generated truth + a clue web honoring the three-clue rule: every
// revelation node carries 3 clues on 3 distinct discovery vectors;
// exactly one red herring ships with its disconfirming clue (spec §8.6).

import { pickRandom as pick, shuffleArray } from '../random';
import type { Rng } from '../random';
import { INVESTIGATION_FRAMES } from '../../data/noncombat-scenarios';
import { dcFor } from '../noncombat/levers';
import { cap, rewardText, textRng } from '../noncombat/theming';
import type { ClueVector, ClueWeb, ResolvedLevers } from '../noncombat/types';
import type { ChallengeFramework, FrameworkInput, FrameworkOutput } from './frame';

const NODE_COUNT = { quick: 2, standard: 3, 'set-piece': 4 } as const;
const VECTORS: ClueVector[] = ['scene', 'npc', 'document', 'observation'];

// Vector template × difficulty register. Direct clues state the node's own
// revelation payload (focus); oblique clues gesture at it without naming it.
// Each vector × register carries VARIANT_COUNT phrasings. A web uses each
// vector at most once per node (≤4 nodes), and the k-th use of a vector
// renders variant (offset + k) — so a material or witness that wraps
// around its pool on a set-piece web still reads as a different card.
type ClueTemplate = (d: ClueDetail) => string;
const VARIANT_COUNT = 4;
export const CLUE_TEXT: Record<ClueVector, { direct: ClueTemplate[]; oblique: ClueTemplate[] }> = {
  scene: {
    direct: [
      d => `At the scene: ${d.material} residue that fits only one explanation — ${d.focus}.`,
      d => `At the scene: the ${d.material} tells the story plainly to anyone who looks — ${d.focus}.`,
      d => `At the scene: marks in the ${d.material} leave little room for doubt — ${d.focus}.`,
      d => `At the scene: a trail of disturbed ${d.material} that can mean only one thing — ${d.focus}.`,
    ],
    oblique: [
      d => `At the scene: a smear of ${d.material} where no ${d.material} belongs.`,
      d => `At the scene: fresh scratches in the ${d.material}, the kind a hurried hand leaves.`,
      d => `At the scene: a clean outline in the dust where something of ${d.material} used to sit.`,
      d => `At the scene: a single fleck of ${d.material}, a long way from anywhere it is used.`,
    ],
  },
  npc: {
    direct: [
      d => `${cap(d.witness)} saw enough to swear to it: ${d.focus}.`,
      d => `Pressed gently, ${d.witness} finally says it aloud: ${d.focus}.`,
      d => `${cap(d.witness)} has carried it for days and is relieved to be asked: ${d.focus}.`,
      d => `Over a shared drink, ${d.witness} lets it slip: ${d.focus}.`,
    ],
    oblique: [
      d => `${cap(d.witness)} keeps changing one detail of their story — the same detail every time.`,
      d => `${cap(d.witness)} answers every question but one, and changes the subject before it can be asked twice.`,
      d => `${cap(d.witness)} mentions something they could only know from being nearby, then insists they misspoke.`,
      d => `${cap(d.witness)} grows short-tempered whenever that night comes up — not guilty, but frightened of something.`,
    ],
  },
  document: {
    direct: [
      d => `A hurried entry in a ledger bound in ${d.material} all but spells it out: ${d.focus}.`,
      d => `An unsent letter tucked inside a daybook bound in ${d.material} confesses as much: ${d.focus}.`,
      d => `The margins of a journal bound in ${d.material} are crowded with notes that add up to one conclusion: ${d.focus}.`,
      d => `The household accounts, bound in ${d.material} and read line by line, make it plain: ${d.focus}.`,
    ],
    oblique: [
      d => `A page has been razored from a ledger bound in ${d.material}, and the stub still shows half a word.`,
      d => `In a ledger bound in ${d.material}, one entry is written in a different ink and a steadier hand than the rest.`,
      d => `A receipt tucked behind the cover of a daybook bound in ${d.material} records a purchase no one will own up to.`,
      d => `The dates in a journal bound in ${d.material} skip a single day: the one that matters.`,
    ],
  },
  observation: {
    direct: [
      d => `An hour watching ${d.witness} confirms it: ${d.focus}.`,
      d => `Shadowing ${d.witness} for an afternoon leads straight to the answer: ${d.focus}.`,
      d => `Watching how ${d.witness} behaves once they think no one is looking settles it: ${d.focus}.`,
      d => `${cap(d.witness)} is careful in conversation but careless in habit, and a day of watching shows it: ${d.focus}.`,
    ],
    oblique: [
      d => `The daily routine of ${d.witness} changed the day it happened, and it had not changed in years.`,
      d => `${cap(d.witness)} takes the long way around one particular spot, every time.`,
      d => `${cap(d.witness)} glances over their shoulder before speaking of anything near the matter.`,
      d => `${cap(d.witness)} has kept a lamp burning through the night ever since it happened.`,
    ],
  },
};

// On the Who node an oblique observation must not make the observed
// witness look guilty (they are never the culprit). These frame the
// witness as an observer whose gaze points at someone unnamed.
export const WHO_OBSERVATION_OBLIQUE: ClueTemplate[] = [
  d => `${cap(d.witness)} goes quiet whenever one particular person enters the room — watch who they watch.`,
  d => `${cap(d.witness)} steps aside without a word to let one particular person pass, every time.`,
  d => `Since it happened, ${d.witness} searches every crowd for one face — follow their gaze.`,
];

// Red-herring phrasing pools. The suspect and the clearing witness are
// still drawn from the main stream; only the wording comes from textRng.
type Suspect = (innocent: string) => string;
type Clearing = (innocent: string, witness: string) => string;
export const RED_HERRING_TEXT: Record<'subtle' | 'plain', { text: Suspect[]; disconfirmedBy: Clearing[] }> = {
  subtle: {
    text: [
      i => `Suspicion drifts toward ${i} — nothing damning, just a pattern of small absences no one can quite account for.`,
      i => `${cap(i)} knew more about the matter than they should have, and was oddly calm when it came to light.`,
      i => `Someone places ${i} near the scene at the wrong hour, though doing nothing anyone can name.`,
      i => `${cap(i)} quietly settled an old debt soon after it happened, with coin no one knew they had.`,
    ],
    disconfirmedBy: [
      (_i, w) => `Only a reconstructed timeline clears them: ${w} can place them elsewhere, but only if asked exactly the right question.`,
      (_i, w) => `${cap(w)} holds the proof — a shared errand at the decisive hour — but offers it only when asked the right question.`,
      (_i, w) => `The truth is mundane and embarrassing: ${w} knows where they really were, and tells it only when asked the right question.`,
    ],
  },
  plain: {
    text: [
      i => `Suspicion falls naturally on ${i} — they had the opportunity and no alibi they will share.`,
      i => `${cap(i)} argued loudly with those involved only days before it happened, and everyone remembers it.`,
      i => `${cap(i)} was seen leaving in a hurry soon after, and has dodged questions ever since.`,
    ],
    disconfirmedBy: [
      (i, w) => `Press the timeline: ${i} can be placed elsewhere at the decisive moment by ${w}.`,
      (i, w) => `${cap(w)} vouches for ${i}: they were together, somewhere neither wants to admit, when it happened.`,
      (i, w) => `Ask ${w}: ${i} was busy with something petty and harmless at the decisive moment, and they saw it.`,
    ],
  },
};

export const INVESTIGATION_COMPLICATIONS: string[] = [
  'Accusing the wrong person burns trust: after a false accusation, all social DCs rise by 2 for the rest of the investigation.',
  'The culprit notices the questions: once the party opens its second revelation, one unfound clue of your choice is destroyed or its witness goes to ground. The other clues for that revelation still stand.',
  'A rival investigator is working the same case: each failed check lets the rival reach one unfound clue first, and they will trade it only for a favor.',
  'Someone with influence wants this closed quickly: after the first day, an official names the red herring as the culprit, and the party must talk them down before an arrest is made.',
  'The trail is going cold: after every third failed check, one witness who has not yet spoken leaves town, and the DC to find their clue some other way rises by 2.',
];

interface ClueDetail { material: string; witness: string; focus: string }

export function buildClueWeb(levers: ResolvedLevers, rng: Rng): ClueWeb {
  const pack = levers.theme;
  const frame = pick(INVESTIGATION_FRAMES, rng);
  const cast = shuffleArray(pack.cast, rng);
  const culprit = cast[0];
  const innocent = cast[1];
  const witnessPool = cast.slice(2);
  const method = pick(frame.methods, rng);
  const motive = pick(frame.motives, rng);
  const register = levers.difficulty === 'Easy' ? 'direct' as const
    : levers.difficulty === 'Hard' ? 'oblique' as const
    : undefined; // Medium mixes per clue
  const nodeSeeds = [
    { revelation: `What happened: ${frame.crime}.`, focus: frame.crime },
    { revelation: `How: ${method}.`, focus: method },
    { revelation: `Why: ${motive}.`, focus: motive },
    { revelation: `Who: ${culprit} did it.`, focus: `${culprit} was the hand behind it` },
  ];
  const count = NODE_COUNT[levers.timeBudget];
  // Culprit node is always last: first (count-1) seeds + the final one.
  const chosen = [...nodeSeeds.slice(0, count - 1), nodeSeeds[3]];
  // Oblique clues lean on material/witness alone to gesture at the truth, so
  // draw both from shuffled, non-repeating pools (wrapping only if a
  // set-piece web outruns the pool) — independent per-clue picks let two
  // nodes land on the same material/witness and read as duplicate cards.
  // The witness-detail pool includes the red-herring suspect (everyone but
  // the actual culprit is fair game to be spotted acting oddly) — it never
  // feeds the redHerring.disconfirmedBy alibi line below, so there is no
  // self-referential "innocent clears innocent" risk.
  const materialDraws = shuffleArray(pack.materials, rng);
  const witnessDraws = shuffleArray(cast.slice(1), rng);
  let materialIdx = 0;
  let witnessIdx = 0;
  const nextMaterial = (): string => materialDraws[materialIdx++ % materialDraws.length];
  const nextWitness = (): string => witnessDraws[witnessIdx++ % witnessDraws.length];
  // Wording draws come from a separate text stream (see textRng) so the
  // main-stream draws below are exactly what they were before variants.
  const wording = textRng(levers, 'investigation-clues');
  const variantOffset = Object.fromEntries(
    VECTORS.map(v => [v, Math.floor(wording() * VARIANT_COUNT)]),
  ) as Record<ClueVector, number>;
  const vectorUses: Record<ClueVector, number> = { scene: 0, npc: 0, document: 0, observation: 0 };
  const isWho = (seed: { focus: string }) => seed === nodeSeeds[3];
  const nodes = chosen.map(seed => {
    const vectors = shuffleArray(VECTORS, rng).slice(0, 3);
    return {
      revelation: seed.revelation,
      clues: vectors.map(vector => {
        // Only draw the pool a vector's templates actually render — scene/
        // document read material, npc/observation read witness — so the
        // non-repeating pools last across more of the web before wrapping.
        const usesMaterial = vector === 'scene' || vector === 'document';
        const detail: ClueDetail = {
          material: usesMaterial ? nextMaterial() : '',
          witness: usesMaterial ? '' : nextWitness(),
          focus: seed.focus,
        };
        const reg = register ?? pick(['direct', 'oblique'] as const, rng);
        const variant = (variantOffset[vector] + vectorUses[vector]++) % VARIANT_COUNT;
        const template = reg === 'oblique' && vector === 'observation' && isWho(seed)
          ? WHO_OBSERVATION_OBLIQUE[Math.floor(wording() * WHO_OBSERVATION_OBLIQUE.length)]
          : CLUE_TEXT[vector][reg][variant];
        return { text: template(detail), vector, pointsTo: seed.revelation };
      }),
    };
  });
  return {
    truth: { culprit, method, motive },
    nodes,
    redHerring: (() => {
      // Main-stream draw kept exactly where it was (one pick of witnessPool).
      const clearer = pick(witnessPool, rng);
      const pool = RED_HERRING_TEXT[levers.difficulty === 'Hard' ? 'subtle' : 'plain'];
      const herringWording = textRng(levers, 'investigation-red-herring');
      return {
        text: pick(pool.text, herringWording)(innocent),
        disconfirmedBy: pick(pool.disconfirmedBy, herringWording)(innocent, clearer),
      };
    })(),
  };
}

export const investigation: ChallengeFramework = {
  key: 'investigation',
  label: 'Investigation',
  description: 'A generated truth behind a clue web — three clues per revelation, one red herring',
  generate({ levers, rng }: FrameworkInput): FrameworkOutput {
    const web = buildClueWeb(levers, rng);
    const dc = dcFor(levers.partyLevel, levers.difficulty);
    const cards = shuffleArray(
      [
        ...web.nodes.flatMap((n, ni) => n.clues.map((c, ci) => ({ title: `Clue ${ni + 1}.${ci + 1}`, body: c.text, vector: c.vector }))),
        { title: 'A loose thread', body: web.redHerring.text, vector: 'npc' },
      ],
      rng,
    );
    return {
      name: `The ${pick(['Vanished', 'Poisoned', 'Forged', 'Stolen', 'Silenced'], rng)} ${pick(['Ledger', 'Heirloom', 'Witness', 'Seal', 'Promise'], rng)}`,
      readAloud: `${cap(levers.theme.sensory[4] ?? levers.theme.sensory[0])}. Something happened here, and everyone who knows is pretending they do not.`,
      situation: `Revelation web (each node needs only ONE of its three clues to open, per the three-clue rule):\n${web.nodes.map((n, i) => `${i + 1}. ${n.revelation} (clues via ${n.clues.map(c => c.vector).join(', ')})`).join('\n')}`,
      stakes: `Truth: ${web.truth.culprit} — ${web.truth.method}; motive: ${web.truth.motive}. Red herring: ${web.redHerring.text} Disconfirmed by: ${web.redHerring.disconfirmedBy}`,
      skillChecks: [
        { skill: 'Investigation', dc, onSuccess: 'A scene or document clue surfaces (hand over the matching card).', onFailure: 'Time passes; the trail cools.' },
        { skill: 'Insight', dc, onSuccess: 'An npc clue surfaces — someone\'s composure cracks.', onFailure: 'The witness holds their line.' },
        { skill: 'Perception', dc: dc - 2, onSuccess: 'An observation clue surfaces.', onFailure: 'The detail hides in plain sight.' },
        { skill: 'Persuasion', dc, onSuccess: 'A reluctant witness commits to their account on the record.', onFailure: 'They want protection before they talk.' },
      ],
      complication: pick(INVESTIGATION_COMPLICATIONS, textRng(levers, 'investigation-complication')),
      outcomes: [
        { label: 'The truth, proven', description: 'Culprit named with at least one clue per opened node — no rebuttal stands.' },
        { label: 'The truth, unproven', description: 'Right name, thin proof — the culprit counterattacks socially or flees.' },
        { label: 'The red herring accused', description: 'The innocent suffers, the culprit walks, and the disconfirming clue becomes the road back.' },
      ],
      reward: rewardText(levers, rng),
      clueWeb: web,
      handout: { kind: 'clue-cards', cards },
    };
  },
};
