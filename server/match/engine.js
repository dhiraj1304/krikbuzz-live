// Bowls the balls. Every ball is one MongoDB transaction: read the match, work
// out the next ball, store the new score and the ball, settle predictions.
// Only after it commits is the ball sent to fans, so nobody sees a ball that
// a reconnect could not replay.
import { randomUUID } from 'node:crypto';
import { applyBall, newGame, scoreOf } from '../../shared/cricket.js';
import { nextDelivery, startGame } from './simulator.js';
import { isDuplicate } from '../db.js';
import { HttpError } from '../errors.js';

const LEASE_MS = 5_000; // after a crash another instance takes over within this time

export function createEngine({ db, store, bus, predictions, commentary, config, log = console, onBall = () => {} }) {
  const holder = randomUUID();
  let stopped = false;
  let leading = false;
  let timer = null;
  let leaseTimer = null;

  async function bowl(matchId, { force = null } = {}) {
    const done = await db.transaction(async (session) => {
      const match = await store.match(matchId, session);
      let { state } = match;
      let start = null;
      if (!state || state.status === 'completed') {
        if (state && !match.loop) throw new HttpError(409, 'match_over', 'This match has finished.');
        const previous = state
          ? { text: state.result.text, scores: state.inn.map((inn, i) => ({ team: state.teams[inn.team].short, ...scoreOf(state, i + 1) })) }
          : null;
        start = startGame({ matchId, game: match.game + 1, overs: config.overs, scripts: match.loop ? config.scripts : null, previous });
        state = newGame(start);
        state.script = start.script;
      }
      const applied = applyBall(state, nextDelivery(state, { matchId, script: state.script, force }));
      applied.state.script = state.script;
      const next = { type: 'ball', matchId, seq: match.lastSeq + 1, ...applied.ball, ts: new Date().toISOString() };
      if (start) next.start = start;
      Object.assign(next, commentary.lineFor(next));
      await store.saveBall(session, next, applied.state);
      await predictions.settle(session, next);
      return { ball: next, state: applied.state, pruneBefore: start && match.loop ? start.game - config.keepGames + 1 : 0 };
    });
    bus.publish({ kind: 'ball', matchId, ball: done.ball });
    // Everything slow (AI, push, leaderboard) hangs off here and is never awaited.
    onBall(done.ball, done.state);
    if (done.pruneBefore > 1) store.prune(matchId, done.pruneBefore).catch((err) => log.error('[engine] prune:', err.message));
    return done.ball;
  }

  /** True if we hold the lease. Uses the database's clock ($$NOW), so servers
   *  whose own clocks differ still agree on when it runs out. */
  async function takeLease() {
    const leases = db.Lease.collection;
    const mine = [{ $set: { holder, expiresAt: { $add: ['$$NOW', LEASE_MS] } } }];
    const { matchedCount } = await leases.updateOne({ _id: 'simulator', $or: [{ holder }, { $expr: { $lt: ['$expiresAt', '$$NOW'] } }] }, mine);
    if (matchedCount) return true;
    try {
      await leases.updateOne({ _id: 'simulator', holder }, mine, { upsert: true }); // nobody holds it: create it
      return true;
    } catch (err) {
      if (isDuplicate(err)) return false; // another server holds a fresh lease
      throw err;
    }
  }

  /** Only the lease holder runs the clock, so two instances never double the pace. */
  async function renewLease() {
    try {
      const now = await takeLease();
      if (now && !leading) {
        log.info('[engine] this instance is now bowling');
        leading = true;
        commentary.onLead?.();
        schedule(Date.now());
      }
      leading = now;
    } catch (err) {
      leading = false;
      log.error('[engine] lease:', err.message);
    }
    if (!stopped) leaseTimer = setTimeout(renewLease, leading ? LEASE_MS / 3 : 500);
  }

  function schedule(at) {
    clearTimeout(timer);
    if (stopped) return;
    timer = setTimeout(async () => {
      if (stopped || !leading) return;
      const started = Date.now();
      try {
        await bowl('demo');
      } catch (err) {
        log.error('[engine] ball failed, retrying:', err.message);
        return schedule(Date.now() + 500);
      }
      schedule(started + config.ballIntervalMs); // measured start to start, so slow work does not stretch the gap
    }, Math.max(0, at - Date.now()));
  }

  return {
    bowl,
    get leading() { return leading; },
    async seed() {
      await store.addMatch({ id: 'demo', name: 'Demo match', status: 'live', loop: true });
      await store.addMatch({ id: 'exhibition', name: 'Exhibition match', status: 'upcoming', loop: false });
    },
    start() { if (config.simulator) renewLease(); },
    async stop() {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(leaseTimer);
      await db.Lease.deleteOne({ _id: 'simulator', holder }).catch(() => {});
    },
  };
}
