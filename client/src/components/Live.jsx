import { useEffect, useState } from 'react';
import { ballSymbol } from '../../../shared/cricket.js';
import { api } from '../api.js';

const kind = (b) => (b.wicket ? 'wicket' : b.runs.bat === 6 ? 'six' : b.runs.bat === 4 ? 'four' : b.extraType ? 'extra' : b.runs.total === 0 ? 'dot' : 'run');

function WicketAlerts({ matchId, pushKey }) {
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const [on, setOn] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    if (supported) navigator.serviceWorker.getRegistration().then((r) => r?.pushManager.getSubscription()).then((s) => setOn(Boolean(s))).catch(() => {});
  }, [supported]);
  if (!supported || !pushKey) return null;

  async function toggle() {
    setNote('');
    try {
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      if (existing) {
        await api(`/matches/${matchId}/push`, { method: 'DELETE', body: { endpoint: existing.endpoint } });
        await existing.unsubscribe();
        return setOn(false);
      }
      if ((await Notification.requestPermission()) !== 'granted') return setNote('Notifications are blocked for this site. Allow them in your browser settings.');
      const subscription = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushKey });
      await api(`/matches/${matchId}/push`, { method: 'POST', body: { subscription: subscription.toJSON() } });
      return setOn(true);
    } catch {
      return setNote('Wicket alerts could not be turned on in this browser.');
    }
  }
  return (
    <div className="alerts">
      <button className="outline" aria-pressed={on} onClick={toggle}>{on ? 'Wicket alerts are on' : 'Alert me on wickets'}</button>
      {note && <p role="alert">{note}</p>}
    </div>
  );
}

function AdminTools({ matchId }) {
  const [message, setMessage] = useState('');
  const bowl = async (body) => {
    try {
      const { balls } = await api(`/matches/${matchId}/simulate`, { method: 'POST', body });
      setMessage(`Bowled ${balls.length}. Now ${balls.at(-1).score.runs}/${balls.at(-1).score.wickets}.`);
    } catch (err) { setMessage(err.message); }
  };
  return (
    <section className="admin" aria-label="Admin tools">
      <h3>Bowl extra balls</h3>
      <div className="row">
        <button className="outline" onClick={() => bowl({ balls: 1 })}>1 ball</button>
        <button className="outline" onClick={() => bowl({ balls: 6 })}>6 balls</button>
        <button className="outline" onClick={() => bowl({ outcome: 'four' })}>A four</button>
        <button className="outline" onClick={() => bowl({ outcome: 'six' })}>A six</button>
        <button className="outline" onClick={() => bowl({ outcome: 'wicket' })}>A wicket</button>
      </div>
      <p role="status">{message}</p>
    </section>
  );
}

function Summary({ summary, open }) {
  return (
    <details className="summary" open={open}>
      <summary>{summary.team}, innings {summary.innings} summary</summary>
      <p className="headline">{summary.headline}</p>
      <ul>{summary.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
    </details>
  );
}

export default function Live({ match, matchId, user }) {
  const { balls, summaries, scorecard } = match;
  const [shown, setShown] = useState(40);
  const list = balls.slice(-shown).reverse();
  const recent = summaries.filter((s) => scorecard && s.game >= scorecard.game - 1).slice(0, 2);
  // Open a summary while it is news, then fold it so the feed stays near the top.
  const fresh = (s) => balls.slice(-18).some((b) => b.inningsEnd?.innings === s.innings && b.game === s.game);
  return (
    <>
      <div className="live-head">
        <h2>Ball by ball</h2>
        <WicketAlerts matchId={matchId} pushKey={match.pushKey} />
      </div>
      {user?.role === 'admin' && <AdminTools matchId={matchId} />}
      {recent.map((s) => <Summary key={`${s.game}-${s.innings}-${fresh(s)}`} summary={s} open={fresh(s)} />)}
      {!list.length && <p className="empty">No balls yet. Commentary starts with the first delivery.</p>}
      <ol className="feed">
        {list.map((b) => (
          <li key={b.seq}>
            {b.result && <p className="feed-note">{b.result.text}.</p>}
            {b.overEnd && (
              <p className="feed-over">
                <strong>End of over {b.overEnd.over}</strong>
                <span>{b.overEnd.runs} {b.overEnd.runs === 1 ? 'run' : 'runs'}{b.overEnd.wickets ? `, ${b.overEnd.wickets} ${b.overEnd.wickets === 1 ? 'wicket' : 'wickets'}` : ''}</span>
                <span>{b.battingTeam} {b.score.runs}/{b.score.wickets}</span>
              </p>
            )}
            <div className={`feed-ball feed-${kind(b)}`}>
              <span className="label">{b.label}</span>
              <span className={`ball ball-${kind(b)}`}>{ballSymbol(b)}</span>
              <p>{b.commentary}{b.commentarySource === 'ai' && <span className="ai" title="Written by AI from this ball's data">AI</span>}</p>
            </div>
            {b.start?.previous && <p className="feed-note">New match. In the last one, {b.start.previous.text}.</p>}
          </li>
        ))}
      </ol>
      {balls.length > shown && <button className="outline wide" onClick={() => setShown(shown + 60)}>Show earlier balls</button>}
    </>
  );
}
