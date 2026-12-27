import { useCallback, useEffect, useState } from 'react';
import { BUCKETS, currentInnings, nextOpenOver } from '../../../shared/cricket.js';
import { api } from '../api.js';

const LABEL = { '0-5': '0 to 5', '6-10': '6 to 10', '11+': '11 or more' };

function lockText(card, next) {
  const inn = currentInnings(card);
  if (next.innings !== card.innings || !inn.over.balls.length) return 'Locks when the next ball is bowled.';
  const left = 6 - inn.over.legal;
  return `Locks after ${left} more ${left === 1 ? 'ball' : 'balls'}.`;
}

export default function Predict({ match, matchId, user, withLogin }) {
  const { scorecard: card, leaderboard, link } = match;
  const [mine, setMine] = useState([]);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  const next = card ? nextOpenOver(card) : null;

  const refresh = useCallback(() => {
    api(`/matches/${matchId}/predictions/me`).then((d) => setMine(d.predictions)).catch(() => {});
  }, [matchId]);
  useEffect(() => { if (user) refresh(); else setMine([]); }, [user, refresh, leaderboard]);
  useEffect(() => { setError(''); }, [next?.innings, next?.over]);

  const picked = next && mine.find((p) => p.game === card.game && p.innings === next.innings && p.over === next.over);
  const predict = (bucket) => withLogin(async () => {
    setBusy(bucket);
    setError('');
    try {
      await api(`/matches/${matchId}/predictions`, { method: 'POST', body: { ...next, bucket } });
    } catch (err) { setError(err.message); }
    setBusy(null);
    refresh();
  });

  return (
    <section className="predict">
      <h2>{next ? `Runs in over ${next.over}?` : 'Predictions'}</h2>
      {next ? (
        <>
          <p className="aside-text">{next.innings !== card.innings ? 'First over of the next innings. ' : ''}{lockText(card, next)} The right answer earns 10 points, one bucket off earns 3.</p>
          <div className="buckets" role="group" aria-label={`Runs in over ${next.over}`}>
            {BUCKETS.map((b) => (
              <button key={b} aria-pressed={picked?.bucket === b} disabled={Boolean(picked) || busy !== null || link === 'offline'} onClick={() => predict(b)}>{LABEL[b]}</button>
            ))}
          </div>
          <p role="status" className="picked">{picked ? `You picked ${LABEL[picked.bucket]} for over ${next.over}.` : link === 'offline' ? 'You can predict again once you are back online.' : ''}</p>
        </>
      ) : <p className="empty">{card ? 'No overs left to predict. The next match opens new ones.' : 'Predictions open when the match starts.'}</p>}
      {error && <p className="error" role="alert">{error}</p>}

      {mine.length > 0 && (
        <details>
          <summary>Your last {mine.length} {mine.length === 1 ? 'prediction' : 'predictions'}</summary>
          <ul className="mine">
            {mine.map((p) => (
              <li key={`${p.game}-${p.innings}-${p.over}`}>
                <span>Innings {p.innings}, over {p.over}: {LABEL[p.bucket]}</span>
                <strong>{p.status === 'scored' ? `${p.overRuns} runs, +${p.points}` : p.status === 'void' ? 'Not bowled' : 'Waiting'}</strong>
              </li>
            ))}
          </ul>
        </details>
      )}

      <h3>Leaderboard</h3>
      {leaderboard.length ? (
        <ol className="leaders">
          {leaderboard.slice(0, 10).map((r) => (
            <li key={r.userId} className={r.userId === user?.id ? 'me' : undefined}>
              <span className="rank">{r.rank}</span><span className="who">{r.name}{r.userId === user?.id && ' (you)'}</span><strong>{r.points}</strong>
            </li>
          ))}
        </ol>
      ) : <p className="empty">Nobody has predicted yet. Pick a bucket to go top.</p>}
    </section>
  );
}
