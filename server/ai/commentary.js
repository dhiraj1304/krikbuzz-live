// One line of commentary per ball, without ever holding a ball up.
//
//   ball bowled -> goes out at once with a line: the AI line if one is already
//                  written for these exact facts, else a plain factual line
//               -> if it was the plain one, the ball joins a queue; the AI line
//                  follows a few seconds later as a "commentary" message
//
// The demo never stops: about 34,000 balls a day, against a free AI allowance
// of a few hundred calls. Two things make that work. Up to 20 balls share one
// call, and every line is saved under a hash of the ball's facts, so when the
// demo comes round to the same match again its lines cost nothing. Spare room
// in each call is used to write lines for balls that are coming up.
import { createHash } from 'node:crypto';
import { applyBall, newGame } from '../../shared/cricket.js';
import { nextDelivery, startGame } from '../match/simulator.js';
import { checkCommentary } from './guard.js';

const BATCH = 20;
const LIVE_EVERY_MS = 5_000;
const AHEAD_EVERY_MS = 20_000;
const MAX_TRIES = 2; // a ball whose lines keep failing the checks keeps its factual line

/** The only things the model is told about a ball. */
export function ballFacts(b) {
  return {
    ball: b.label, batter: b.batter, bowler: b.bowler,
    runsOffBat: b.runs.bat, extra: b.extraType, extraRuns: b.runs.extras,
    wicket: b.wicket ? { kind: b.wicket.kind, out: b.wicket.player, fielder: b.wicket.fielder } : null,
    shot: b.shot, towards: b.zone, length: b.length, speedKph: b.speedKph, freeHit: b.freeHit,
    team: b.battingTeam, score: `${b.score.runs}/${b.score.wickets}`,
  };
}
const keyOf = (facts) => createHash('sha256').update(JSON.stringify(facts)).digest('base64url').slice(0, 24);

export function templateLine(b) {
  const to = `${b.bowler} to ${b.batter}`;
  if (b.wicket) {
    const { kind, player, fielder } = b.wicket;
    return {
      bowled: `${to}: bowled! ${player} is out.`,
      lbw: `${to}: lbw, ${player} is out.`,
      caught: `${to}: caught by ${fielder}, ${player} is out.`,
      stumped: `${to}: stumped by ${fielder}, ${player} is out.`,
      'run out': `${to}: ${player} is run out by ${fielder}.`,
    }[kind];
  }
  if (b.extraType === 'wide') return `${to}: wide, ${b.runs.extras} to the total.`;
  if (b.extraType === 'noball') return `${to}: no-ball${b.runs.bat ? `, and ${b.runs.bat} off the bat` : ''}. Free hit next.`;
  if (b.extraType) return `${to}: ${b.runs.extras} ${b.extraType === 'bye' ? 'bye' : 'leg bye'}${b.runs.extras > 1 ? 's' : ''}.`;
  const runs = { 0: 'no run', 1: '1 run', 4: 'FOUR', 6: 'SIX' }[b.runs.bat] ?? `${b.runs.bat} runs`;
  return `${to}: ${runs}, ${b.shot}${b.zone ? ` towards ${b.zone}` : ''}.`;
}

const SYSTEM = `You write live cricket commentary. For each ball in the input write ONE lively line of 8 to 22 words, in English a fan in India would enjoy.
Rules:
- Use only the facts given for that ball. Never add a number, name, milestone, record or replay detail that is not in them.
- Do not say six, four, boundary or wicket unless that is what happened.
- "shot" and "towards" say where the ball went. If they are null, do not describe a shot.
- Vary the openings. No emojis, no hashtags.
Reply with JSON only: {"lines":[{"id":0,"text":"..."}]}, one entry per ball.`;

export function createCommentary({ db, store, bus, llm, config, log = console }) {
  const lines = new Map(); // factKey -> AI line
  const tries = new Map(); // factKey -> rejected attempts
  const wanted = (key) => !lines.has(key) && (tries.get(key) ?? 0) < MAX_TRIES;
  let queue = [];
  let running = false;
  let lastCall = 0;
  let timer = null;
  let demo = null; // latest demo state, for writing ahead

  async function loadCache() {
    for (const { _id, line } of await db.CommentaryLine.find().sort({ createdAt: -1 }).limit(20_000).lean()) lines.set(_id, line);
  }

  /** Called inside the ball transaction: memory only, cannot block. */
  function lineFor(ball) {
    const line = lines.get(keyOf(ballFacts(ball)));
    return line ? { commentary: line, commentarySource: 'ai' } : { commentary: templateLine(ball), commentarySource: 'template' };
  }

  const players = (state) => state.teams.flatMap((t) => t.players);

  /** Balls the demo is about to bowl whose lines are not written yet. */
  function upcoming(limit) {
    if (!demo || !config.scripts) return [];
    const found = [];
    let state = demo;
    let script = demo.script;
    for (let step = 0; step < 700 && found.length < limit; step++) {
      if (state.status === 'completed') {
        const start = startGame({ matchId: 'demo', game: state.game + 1, overs: config.overs, scripts: config.scripts });
        state = newGame(start);
        script = start.script;
      }
      const applied = applyBall(state, nextDelivery(state, { matchId: 'demo', script }));
      const facts = ballFacts(applied.ball);
      const key = keyOf(facts);
      if (wanted(key)) found.push({ facts, key, players: players(state) });
      state = applied.state;
    }
    return found;
  }

  async function write(items) {
    const reply = await llm.json({
      purpose: 'commentary', system: SYSTEM, maxTokens: 4000, timeoutMs: 20_000,
      user: JSON.stringify({ balls: items.map((it, id) => ({ id, ...it.facts })) }),
    });
    let kept = 0;
    for (const { id, text } of Array.isArray(reply.lines) ? reply.lines : []) {
      const item = items[id];
      const line = item && checkCommentary(text, item.facts, item.players);
      if (!line) continue;
      kept += 1;
      lines.set(item.key, line);
      db.CommentaryLine.updateOne({ _id: item.key }, { $setOnInsert: { line } }, { upsert: true }).catch(() => {});
      if (item.seq) {
        await store.setCommentary(item.matchId, item.seq, line);
        bus.publish({ kind: 'commentary', matchId: item.matchId, seq: item.seq, text: line });
      }
    }
    if (tries.size > 20_000) tries.clear();
    for (const { key } of items) if (!lines.has(key)) tries.set(key, (tries.get(key) ?? 0) + 1);
    if (kept < items.length) log.info(`[ai] commentary: kept ${kept} of ${items.length} lines`);
  }

  async function tick() {
    const waited = Date.now() - lastCall;
    const due = queue.length ? waited >= LIVE_EVERY_MS : waited >= AHEAD_EVERY_MS;
    if (running || !due || !llm.available('commentary')) return;
    const live = queue.splice(0, BATCH);
    const items = live.concat(live.length < BATCH ? upcoming(BATCH - live.length) : []);
    lastCall = Date.now();
    if (!live.length && items.length < BATCH) return; // no hurry: wait until a call would be full
    running = true;
    try {
      await write(items);
    } catch (err) {
      // Try live balls once more while they are still recent, then let the factual line stand.
      queue = live.filter((b) => !b.retried).map((b) => ({ ...b, retried: true })).concat(queue).slice(-BATCH * 2);
      log.warn('[ai] commentary:', err.message);
    } finally {
      running = false;
    }
  }

  return {
    lineFor,
    loadCache,
    onLead: () => loadCache().catch((err) => log.error('[ai] cache:', err.message)),
    onBall(ball, state) {
      if (ball.matchId === 'demo') demo = state;
      if (ball.commentarySource === 'ai' || !llm.enabled) return;
      const facts = ballFacts(ball);
      const key = keyOf(facts);
      if (!wanted(key)) return;
      queue.push({ matchId: ball.matchId, seq: ball.seq, facts, key, players: players(state) });
      if (queue.length > BATCH * 2) queue.shift(); // AI is behind: keep to recent balls
    },
    start() { if (llm.enabled) timer = setInterval(tick, 500); },
    stop: () => clearInterval(timer),
  };
}
