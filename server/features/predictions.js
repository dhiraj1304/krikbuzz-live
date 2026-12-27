import { BUCKETS, nextOpenOver, overStarted, pointsFor } from '../../shared/cricket.js';
import { isDuplicate } from '../db.js';
import { HttpError, badRequest } from '../errors.js';

const view = ({ game, innings, over, bucket, status, overRuns, points }) => ({ game, innings, over, bucket, status, overRuns, points });

export function createPredictions({ Match, Prediction }) {
  /** Scoring happens inside the transaction that stores the over's last ball,
   *  so an over is scored exactly once, whichever server bowled it. */
  async function settle(session, ball) {
    const where = { matchId: ball.matchId, game: ball.game, status: 'pending' };
    if (ball.overEnd) {
      const { innings, over, runs } = ball.overEnd;
      for (const bucket of BUCKETS) {
        await Prediction.updateMany({ ...where, innings, over, bucket }, { $set: { status: 'scored', overRuns: runs, points: pointsFor(bucket, runs) } }, { session });
      }
    }
    if (ball.result) await Prediction.updateMany(where, { $set: { status: 'void' } }, { session }); // overs that will never be bowled
    else if (ball.inningsEnd) await Prediction.updateMany({ ...where, innings: ball.innings }, { $set: { status: 'void' } }, { session });
  }

  const locked = (state, over) => new HttpError(409, 'over_locked', `Over ${over} has already started. Pick the next one.`, { nextOver: nextOpenOver(state) });

  async function predict(matchId, user, body = {}) {
    const innings = Number(body.innings);
    const over = Number(body.over);
    const { bucket } = body;
    if (![1, 2].includes(innings)) throw badRequest('innings must be 1 or 2.');
    if (!Number.isInteger(over) || over < 1) throw badRequest('over must be a whole number, starting at 1.');
    if (!BUCKETS.includes(bucket)) throw badRequest(`bucket must be one of ${BUCKETS.join(', ')}.`);

    const before = await Match.findById(matchId, 'game state').lean();
    if (!before.state) throw new HttpError(409, 'not_started', 'This match has not started yet.');
    if (over > before.state.overs) throw badRequest(`This match has ${before.state.overs} overs an innings.`);
    if (overStarted(before.state, innings, over)) throw locked(before.state, over);

    // The over could start right here, between the check and the save. So:
    // save first as "checking", then look at the match again. If the over still
    // has not started, this prediction was in the database before its first
    // ball, and it counts. If it has started, take the prediction back.
    // Only "pending" predictions are ever scored, so a crash half way is safe.
    const key = { matchId, game: before.game, innings, over, userId: user._id };
    const save = () => Prediction.create({ ...key, bucket });
    let saved;
    try {
      saved = await save().catch(async (err) => {
        if (!isDuplicate(err)) throw err;
        const { deletedCount } = await Prediction.deleteOne({ ...key, status: 'checking', createdAt: { $lt: new Date(Date.now() - 10_000) } }); // left by a crash
        if (!deletedCount) throw err;
        return save();
      });
    } catch (err) {
      if (isDuplicate(err)) throw new HttpError(409, 'already_predicted', `You have already predicted over ${over}.`);
      throw err;
    }
    const after = await Match.findById(matchId, 'game state').lean();
    if (after.game !== before.game || overStarted(after.state, innings, over)) {
      await Prediction.deleteOne({ _id: saved._id });
      throw locked(after.state, over);
    }
    await Prediction.updateOne({ _id: saved._id }, { $set: { status: 'pending' } });
    return view({ ...saved.toObject(), status: 'pending' });
  }

  async function leaderboard(matchId, { game = null, limit = 50 } = {}) {
    const rows = await Prediction.aggregate([
      { $match: { matchId, status: { $ne: 'checking' }, ...(game === null ? {} : { game }) } },
      { $group: {
        _id: '$userId',
        points: { $sum: '$points' },
        predictions: { $sum: { $cond: [{ $eq: ['$status', 'void'] }, 0, 1] } },
        correct: { $sum: { $cond: [{ $eq: ['$points', 10] }, 1, 0] } },
        first: { $min: '$createdAt' },
      } },
      { $sort: { points: -1, correct: -1, predictions: 1, first: 1 } },
      { $limit: limit },
      { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user', pipeline: [{ $project: { name: 1 } }] } },
    ]);
    return rows.map((r, i) => ({ rank: i + 1, userId: String(r._id), name: r.user[0]?.name ?? 'Fan', points: r.points, predictions: r.predictions, correct: r.correct }));
  }

  const mine = async (matchId, userId) =>
    (await Prediction.find({ matchId, userId, status: { $ne: 'checking' } }).sort({ createdAt: -1 }).limit(20).lean()).map(view);

  return { settle, predict, leaderboard, mine };
}
