import { Router } from 'express';
import { nextOpenOver, scoreOf } from '../../shared/cricket.js';
import { HttpError, badRequest } from '../errors.js';
import { FORCEABLE } from '../match/simulator.js';

export function matchRoutes({ config, store, engine, hub, auth, predictions, chat, ask, push, limiter, leaderboardSoon }) {
  const router = Router();

  const loadMatch = async (req, _res, next) => {
    req.match = await store.match(req.params.id);
    if (!req.match) throw new HttpError(404, 'match_not_found', 'There is no match with that id.');
    next();
  };
  const matchView = (m) => {
    const { state } = m;
    return {
      id: m._id, name: state ? `${state.teams[0].name} v ${state.teams[1].name}` : m.name,
      status: m.status, live: m.status === 'live', game: m.game, seq: m.lastSeq,
      teams: state?.teams.map(({ name, short }) => ({ name, short })) ?? [],
      battingTeam: state ? state.teams[state.inn[state.innings - 1].team].short : null,
      innings: state?.innings ?? null, overs: state?.overs ?? config.overs,
      score: state ? scoreOf(state) : null, nextOver: state ? nextOpenOver(state) : null,
      result: state?.result?.text ?? null, viewers: hub.viewers(m._id),
    };
  };

  router.get('/', async (_req, res) => res.json({ matches: (await store.matches()).map(matchView) }));

  /** Everything the page needs to open: scorecard at `seq`, recent balls, chat, leaderboard. */
  router.get('/:id', loadMatch, async (req, res) => {
    const { match } = req;
    const id = match._id;
    const [balls, summaries, messages, leaderboard] = await Promise.all([
      store.ballsAfter(id, match.lastSeq - 60, 60), store.summaries(id), chat.recent(id), predictions.leaderboard(id),
    ]);
    // Only balls up to the scorecard's seq, so the browser can apply later ones on top.
    res.json({ match: matchView(match), seq: match.lastSeq, state: match.state, balls: balls.filter((b) => b.seq <= match.lastSeq), summaries, chat: messages, leaderboard, pushKey: push.publicKey });
  });

  router.get('/:id/balls', loadMatch, async (req, res) => {
    const since = String(req.query.since ?? '0');
    if (!/^\d{1,9}$/.test(since)) throw badRequest('since must be a whole number, 0 or more.');
    const texts = await hub.textsAfter(req.match._id, Number(since));
    res.type('application/json').send(`{"balls":[${texts.join(',')}]}`);
  });

  router.post('/:id/predictions', auth.requireUser, loadMatch, async (req, res) => {
    res.status(201).json({ prediction: await predictions.predict(req.match._id, req.user, req.body) });
    leaderboardSoon(req.match._id);
  });
  router.get('/:id/predictions/me', auth.requireUser, loadMatch, async (req, res) =>
    res.json({ predictions: await predictions.mine(req.match._id, req.user._id) }));
  router.get('/:id/leaderboard', loadMatch, async (req, res) =>
    res.json({ leaderboard: await predictions.leaderboard(req.match._id, { game: req.query.scope === 'game' ? req.match.game : null }) }));

  router.get('/:id/chat', loadMatch, async (req, res) => res.json({ messages: await chat.recent(req.match._id) }));
  router.post('/:id/chat', auth.requireUser, loadMatch, async (req, res) =>
    res.status(201).json({ message: await chat.send(req.match._id, req.user, req.body) }));

  router.post('/:id/ask', loadMatch, async (req, res) => {
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question) throw badRequest('Ask a question first.');
    if (question.length > 300) throw badRequest('Keep questions under 300 characters.');
    const user = await auth.userFrom(req).catch(() => null); // logging in is optional here
    const slot = await limiter.hit(`ask:${user?._id ?? req.ip}`, 20, 60_000);
    if (!slot.allowed) throw new HttpError(429, 'slow_down', 'That is a lot of questions. Try again in a minute.', { retryAfter: Math.ceil(slot.retryAfterMs / 1000) });
    res.json(await ask(req.match._id, question));
  });

  router.get('/:id/summaries', loadMatch, async (req, res) => res.json({ summaries: await store.summaries(req.match._id) }));

  /** Admin: bowl extra balls now. {balls: 1-60, outcome: "wicket" ...} both optional. */
  router.post('/:id/simulate', auth.requireAdmin, loadMatch, async (req, res) => {
    const count = req.body?.balls === undefined ? 1 : Number(req.body.balls);
    const outcome = req.body?.outcome ?? null;
    if (!Number.isInteger(count) || count < 1 || count > 60) throw badRequest('balls must be a whole number from 1 to 60.');
    if (outcome !== null && !FORCEABLE.includes(outcome)) throw badRequest(`outcome must be one of ${FORCEABLE.join(', ')}.`);
    const balls = [];
    for (let i = 0; i < count; i++) {
      const ball = await engine.bowl(req.match._id, { force: outcome });
      balls.push({ seq: ball.seq, label: ball.label, runs: ball.runs.total, wicket: ball.wicket, score: ball.score });
      if (ball.result && !req.match.loop) break;
    }
    res.json({ balls, seq: balls.at(-1).seq });
  });

  router.post('/:id/push', loadMatch, async (req, res) => { await push.subscribe(req.match._id, req.body?.subscription); res.status(201).json({ ok: true }); });
  router.delete('/:id/push', loadMatch, async (req, res) => { await push.unsubscribe(req.body?.endpoint); res.json({ ok: true }); });
  return router;
}
