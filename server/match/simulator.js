// The ball simulator. Given the match state it decides what happens next.
//
// It is deterministic: the same (script, innings, delivery number, state)
// always gives the same ball. That makes it testable, lets a restarted server
// carry on mid-over, and lets the commentary writer prepare lines in advance.
import { BALLS_PER_OVER, currentInnings } from '../../shared/cricket.js';
import { pairFor } from './teams.js';

export const FORCEABLE = ['dot', 'one', 'two', 'four', 'six', 'wicket', 'wide', 'noball'];

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}
export function rngFor(key) {
  let a = hash(key);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rng, list) => list[Math.floor(rng() * list.length)];
function weighted(rng, table) {
  const entries = Object.entries(table);
  let roll = rng() * entries.reduce((sum, [, w]) => sum + w, 0);
  for (const [key, w] of entries) if ((roll -= w) < 0) return key;
  return entries.at(-1)[0];
}

export function startGame({ matchId, game, overs, scripts, previous = null }) {
  const script = scripts ? (game - 1) % scripts : game;
  const rng = rngFor(`${matchId}|toss|${script}`);
  const teams = pairFor(script);
  const winner = rng() < 0.5 ? 0 : 1;
  const decision = rng() < 0.4 ? 'bat' : 'bowl';
  return {
    game, overs, script, teams, previous,
    toss: { winner, decision },
    battingFirst: decision === 'bat' ? winner : 1 - winner,
  };
}

/** Fresh over: fewest overs bowled first keeps everyone inside their quota. */
function chooseBowler(state, inn, rng) {
  if (inn.bowler) return inn.bowler;
  const quota = Math.ceil(state.overs / 5);
  const options = state.teams[inn.bowlingTeam].players.slice(5)
    .filter((name) => name !== inn.lastBowler)
    .map((name) => ({ name, used: Math.ceil((inn.bowlers.find((b) => b.name === name)?.balls ?? 0) / BALLS_PER_OVER) }))
    .filter((b) => b.used < quota);
  const least = Math.min(...options.map((b) => b.used));
  return pick(rng, options.filter((b) => b.used === least)).name;
}

function outcomeWeights(state, inn) {
  const over = inn.over.no;
  const order = inn.striker;
  const skill = order < 5 ? 1 : order < 7 ? 0.85 : 0.6;
  const w = { dot: 34, one: 36, two: 7, three: 0.6, four: 11.5 * skill, six: 5 * skill, wicket: 4.4 / skill, wide: 3.2, noball: 0.6, bye: 0.5, legbye: 1.2 };
  const progress = over / state.overs;
  if (progress <= 0.3) { w.four *= 1.25; w.one *= 0.85; }
  if (progress > 0.75) { w.six *= 1.9; w.four *= 1.2; w.dot *= 0.7; w.wicket *= 1.35; }
  if (inn.target !== null) {
    const left = state.overs * BALLS_PER_OVER - inn.legalBalls;
    const rate = ((inn.target - inn.runs) * BALLS_PER_OVER) / Math.max(1, left);
    if (rate > 10) { w.six *= 1.5; w.four *= 1.2; w.wicket *= 1.25; w.dot *= 0.85; }
    if (rate < 6) { w.six *= 0.6; w.one *= 1.15; w.wicket *= 0.85; }
  }
  return w;
}

const SHOTS = {
  dot: [['a forward defence', 'the pitch'], ['a push', 'mid-off'], ['a cut', 'backward point'], ['a drive', 'cover'], ['a swing and a miss', 'the keeper'], ['a block', 'short leg']],
  one: [['a push', 'long-on'], ['a glance', 'fine leg'], ['a dab', 'third man'], ['a drive', 'long-off'], ['a tuck', 'square leg'], ['a punch', 'deep point']],
  two: [['a clip', 'deep midwicket'], ['a flick', 'deep square leg'], ['a drive', 'deep extra cover'], ['a guide', 'third man']],
  three: [['a drive', 'deep extra cover'], ['a flick', 'deep midwicket']],
  four: [['a cover drive', 'extra cover'], ['a square cut', 'backward point'], ['a pull', 'midwicket'], ['a straight drive', 'mid-off'], ['a late cut', 'third man'], ['a sweep', 'fine leg'], ['an upper cut', 'third man']],
  six: [['a slog sweep', 'cow corner'], ['a lofted drive', 'long-off'], ['a pull', 'deep square leg'], ['a pick-up shot', 'deep midwicket'], ['a straight hit', 'long-on'], ['a ramp', 'fine leg']],
};
const CATCHES = [['a lofted drive', 'long-off'], ['a pull', 'deep midwicket'], ['a slog', 'long-on'], ['an edge', 'slip'], ['a mistimed cut', 'point']];

/** @returns a delivery for applyBall() */
export function nextDelivery(state, { matchId = 'demo', script = state.game, force = null } = {}) {
  const inn = currentInnings(state);
  const rng = rngFor(`${matchId}|${script}|${state.innings}|${inn.deliveries}`);
  const bowler = chooseBowler(state, inn, rng);
  const fielders = state.teams[inn.bowlingTeam].players;
  const keeper = fielders[4];
  const spin = fielders.indexOf(bowler) % 2 === 1;
  const striker = inn.batters[inn.striker].name;
  const nonStriker = inn.batters[inn.nonStriker].name;

  const outcome = force ?? weighted(rng, outcomeWeights(state, inn));
  const colour = {
    length: pick(rng, spin ? ['full', 'good length', 'tossed up', 'flat', 'short'] : ['yorker', 'full', 'good length', 'back of a length', 'short', 'slower ball']),
    speedKph: Math.round(spin ? 78 + rng() * 17 : 122 + rng() * 25),
  };
  const base = { bowler, ...colour, runs: { bat: 0, extras: 0 }, extraType: null, wicket: null, shot: null, zone: null };
  const played = ([shot, zone], extra = {}) => ({ ...base, shot, zone, ...extra });
  const scoring = { dot: 0, one: 1, two: 2, three: 3, four: 4, six: 6 };

  if (outcome in scoring) return played(pick(rng, SHOTS[outcome]), { runs: { bat: scoring[outcome], extras: 0 } });
  if (outcome === 'wide') return { ...base, extraType: 'wide', runs: { bat: 0, extras: rng() < 0.08 ? 5 : 1 } };
  if (outcome === 'noball') {
    const hit = weighted(rng, { dot: 5, one: 4, four: 1.5, six: 0.8 });
    return played(pick(rng, SHOTS[hit]), { extraType: 'noball', runs: { bat: scoring[hit], extras: 1 } });
  }
  if (outcome === 'bye' || outcome === 'legbye') {
    return { ...base, extraType: outcome, zone: 'fine leg', runs: { bat: 0, extras: weighted(rng, { 1: 7, 4: 2, 2: 1 }) * 1 } };
  }

  // Wicket. Only a run out is possible off a free hit.
  const kind = inn.freeHit ? 'run out' : weighted(rng, { caught: 58, bowled: 19, lbw: 11, 'run out': 7, stumped: spin ? 8 : 0 });
  if (kind === 'run out') {
    const bat = rng() < 0.5 ? 1 : 0;
    const player = rng() < 0.5 ? striker : nonStriker;
    return played(['a push', 'cover'], { runs: { bat, extras: 0 }, wicket: { kind, player, fielder: pick(rng, fielders.filter((f) => f !== bowler)) } });
  }
  if (kind === 'caught') {
    const [shot, zone] = pick(rng, CATCHES);
    const fielder = zone === 'slip' && rng() < 0.6 ? keeper : pick(rng, fielders.filter((f) => f !== bowler && f !== keeper));
    return played([shot, fielder === keeper ? 'the keeper' : zone], { wicket: { kind, player: striker, fielder } });
  }
  return { ...base, zone: null, wicket: { kind, player: striker, fielder: kind === 'stumped' ? keeper : null } };
}
