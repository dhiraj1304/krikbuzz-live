// Reads and writes for matches and balls.
const ballView = ({ _id, ...ball }) => ({ type: 'ball', ...ball });

export function createMatchStore({ Match, Ball, InningsSummary }) {
  return {
    matches: () => Match.find().sort({ loop: -1, _id: 1 }).lean(),
    match: (id, session = null) => Match.findById(id).session(session).lean(),
    addMatch: ({ id, ...rest }) => Match.updateOne({ _id: id }, { $setOnInsert: rest }, { upsert: true }),

    /** Store a ball and the scorecard after it. Runs inside a transaction.
     *  The match document is written first: if another server has just bowled,
     *  that write conflicts and the transaction starts again on the new state. */
    async saveBall(session, ball, state) {
      const { matchedCount } = await Match.updateOne(
        { _id: ball.matchId, lastSeq: ball.seq - 1 },
        { $set: { lastSeq: ball.seq, game: state.game, status: state.status, state } },
        { session },
      );
      if (!matchedCount) throw new Error('the match moved on while this ball was being bowled');
      await Ball.create([ball], { session });
    },
    /** The demo never ends, so its oldest whole matches are dropped. */
    prune: (matchId, beforeGame) => Ball.deleteMany({ matchId, game: { $lt: beforeGame } }),

    async recentBalls(matchId, limit) {
      const { lastSeq } = await Match.findById(matchId, 'lastSeq').lean();
      const rows = await Ball.find({ matchId, seq: { $lte: lastSeq } }).sort({ seq: -1 }).limit(limit).lean();
      return { lastSeq, balls: rows.reverse().map(ballView) };
    },
    async ballsAfter(matchId, seq, limit = 100_000) {
      return (await Ball.find({ matchId, seq: { $gt: seq } }).sort({ seq: 1 }).limit(limit).lean()).map(ballView);
    },
    setCommentary: (matchId, seq, text) =>
      Ball.updateOne({ matchId, seq }, { $set: { commentary: text, commentarySource: 'ai' } }),
    fastestBall: (matchId, game) => Ball.findOne({ matchId, game }).sort({ speedKph: -1, seq: 1 }).lean(),

    saveSummary: (matchId, { game, innings, ...rest }) =>
      InningsSummary.updateOne({ matchId, game, innings }, { $set: rest }, { upsert: true }),
    summaries: async (matchId, limit = 4) =>
      (await InningsSummary.find({ matchId }).sort({ game: -1, innings: -1 }).limit(limit).lean())
        .map(({ game, innings, team, headline, highlights, source }) => ({ game, innings, team, headline, highlights, source })),
  };
}
