// Innings summary with three highlights. Our code finds the highlights; the
// model may only reword them, and each reworded line is checked on its own.
import { oversText, runRate, scoreOf, strikeRate } from '../../shared/cricket.js';
import { checkSentence } from './guard.js';

export function inningsFacts(state, n) {
  const inn = state.inn[n - 1];
  const s = scoreOf(state, n);
  const team = state.teams[inn.team].name;
  const bat = [...inn.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const bowl = [...inn.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const over = [...inn.overs].sort((a, b) => b.runs - a.runs)[0];
  const sixes = inn.batters.reduce((t, b) => t + b.sixes, 0);
  const fours = inn.batters.reduce((t, b) => t + b.fours, 0);
  const highlights = [
    { score: bat.runs, facts: { batter: bat.name, runs: bat.runs, balls: bat.balls, fours: bat.fours, sixes: bat.sixes }, text: `${bat.name} led the batting with ${bat.runs} off ${bat.balls} (strike rate ${strikeRate(bat.runs, bat.balls)}).` },
    { score: bowl.wickets * 14, facts: { bowler: bowl.name, wickets: bowl.wickets, runs: bowl.runs, overs: oversText(bowl.balls) }, text: `${bowl.name} was the pick of the bowlers with ${bowl.wickets}/${bowl.runs} from ${oversText(bowl.balls)} overs.` },
    { score: over.runs * 1.8, facts: { over: over.no, runs: over.runs, bowler: over.bowler, balls: over.balls }, text: `Over ${over.no} was the biggest, ${over.runs} runs off ${over.bowler}.` },
    { score: sixes * 4, facts: { team, sixes, fours }, text: `${team} hit ${sixes} sixes and ${fours} fours.` },
  ].sort((a, b) => b.score - a.score).slice(0, 3);
  const outcome = state.result ? state.result.text : null;
  const headline = { facts: { team, runs: s.runs, wickets: s.wickets, overs: s.overs, runRate: runRate(inn.runs, inn.legalBalls), target: n === 1 ? s.runs + 1 : inn.target, outcome }, text: outcome ? `${outcome}. ${team} finished on ${s.runs}/${s.wickets} in ${s.overs} overs.` : `${team} finish on ${s.runs}/${s.wickets} in ${s.overs} overs. The target is ${s.runs + 1}.` };
  return { team, headline, highlights };
}

const SYSTEM = `You polish a cricket innings summary. Input: a headline and exactly 3 highlights, each with facts and a plain draft.
Rewrite each as one lively sentence of at most 24 words. Keep every name and number exactly as given, add no other number, name or claim.
Reply with JSON only: {"headline":"...","highlights":["...","...","..."]}`;

export function createSummaries({ store, bus, llm }) {
  return async function onBall(ball, state) {
    if (!ball.inningsEnd) return;
    const n = ball.innings;
    const { team, headline, highlights } = inningsFacts(state, n);
    const summary = { game: ball.game, innings: n, team, headline: headline.text, highlights: highlights.map((h) => h.text), source: 'template' };
    try {
      const reply = await llm.json({ purpose: 'summary', system: SYSTEM, timeoutMs: 12_000, maxTokens: 1000, user: JSON.stringify({ headline, highlights: highlights.map(({ facts, text }) => ({ facts, text })) }) });
      const players = state.teams.flatMap((t) => t.players);
      const better = (raw, item) => { const ok = checkSentence(raw, item, players); if (ok) summary.source = 'ai'; return ok ?? item.text; };
      summary.headline = better(reply.headline, headline);
      summary.highlights = highlights.map((h, i) => better(reply.highlights?.[i], h));
    } catch { /* AI unavailable: the plain version is complete and correct */ }
    await store.saveSummary(ball.matchId, summary);
    bus.publish({ kind: 'message', matchId: ball.matchId, message: { type: 'summary', matchId: ball.matchId, summary } });
  };
}
