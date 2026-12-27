import { useEffect, useRef, useState } from 'react';
import { currentInnings, oversText, scoreOf, strikeRate } from '../../../shared/cricket.js';

/** A number on tin plates, one per digit. A plate flips only when its digit changes. */
function Plates({ value, small }) {
  const digits = String(value).split('');
  return (
    <span className={small ? 'plates plates-small' : 'plates'} aria-hidden="true">
      {digits.map((d, i) => (d === '.' ? <b key="dot" className="point">.</b> : <b key={`${digits.length - i}:${d}`} className="plate">{d}</b>))}
    </span>
  );
}

const symbolKind = (s) => (s === 'W' ? 'wicket' : s === '6' ? 'six' : s === '4' ? 'four' : s === '0' ? 'dot' : /[a-z]/.test(s) ? 'extra' : 'run');

/** Speaks only what matters, so a screen reader is not read every dot ball. */
function Announcer({ balls }) {
  const [text, setText] = useState('');
  const last = balls.at(-1);
  const seen = useRef(last?.seq);
  useEffect(() => {
    if (!last || last.seq === seen.current) return;
    seen.current = last.seq;
    const s = last.score;
    if (last.wicket || last.runs.bat >= 4) setText(`${last.commentary} ${s.runs} for ${s.wickets}.`);
    else if (last.overEnd) setText(`End of over ${last.overEnd.over}. ${s.runs} for ${s.wickets}.`);
  }, [last]);
  return <p className="sr" aria-live="polite">{text}</p>;
}

export default function Scoreboard({ match }) {
  const { scorecard: card, balls, phase, savedAt, link } = match;
  if (phase === 'loading') {
    return <section className="board board-empty" aria-busy="true"><div className="board-main"><p className="team">Loading the score</p><div className="score-row"><Plates value="000" /></div></div><div className="seam" /></section>;
  }
  if (!card) {
    return <section className="board board-empty"><div className="board-main"><p className="team">This match has not started</p><p>The score appears here with the first ball.</p></div><div className="seam" /></section>;
  }

  const inn = currentInnings(card);
  const s = scoreOf(card);
  const team = card.teams[inn.team];
  const over = inn.over.balls.length ? inn.over : inn.overs.at(-1) ?? inn.over;
  const bowlerName = inn.bowler ?? inn.lastBowler;
  const bowler = inn.bowlers.find((b) => b.name === bowlerName);
  const batters = [inn.striker, inn.nonStriker].sort((a, b) => a - b).map((i) => ({ ...inn.batters[i], onStrike: i === inn.striker }));
  const done = card.status === 'completed';

  return (
    <section className="board" aria-label="Scoreboard">
      <div className="board-main">
        {savedAt && link !== 'live' && <p className="stale">You are offline. This is the score from {new Date(savedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}.</p>}
        <div className="score-row">
          <div>
            <h2 className="team">{team.name}</h2>
            <p className="score">
              <span className="sr">{s.runs} runs for {s.wickets} wickets after {s.overs} overs</span>
              <Plates value={s.runs} /><span className="slash" aria-hidden="true">/</span><Plates value={s.wickets} />
            </p>
          </div>
          <div className="overs">
            <p>Overs</p>
            <Plates value={s.overs} small />
          </div>
        </div>

        <p className="chase">
          {done ? `${card.result.text}.`
            : s.target !== null ? <>Need <strong>{s.need}</strong> from <strong>{s.ballsLeft}</strong> balls. Required rate {s.requiredRate}, current rate {s.runRate}.</>
              : <>Innings {card.innings}, run rate {s.runRate}. {card.teams[card.toss.winner].name} won the toss and chose to {card.toss.decision}.</>}
        </p>

        <div className="crease">
          <ul>
            {batters.map((b) => (
              <li key={b.name} className={b.onStrike && !done ? 'striker' : undefined}>
                <span>{b.name}{b.onStrike && !done && <span className="sr"> (on strike)</span>}</span>
                <strong>{b.runs}</strong><small>{b.balls} {b.balls === 1 ? 'ball' : 'balls'}, SR {strikeRate(b.runs, b.balls)}</small>
              </li>
            ))}
          </ul>
          {bowler && <p className="bowler"><span>{bowler.name}</span><strong>{bowler.wickets}/{bowler.runs}</strong><small>{oversText(bowler.balls)} overs</small></p>}
        </div>
      </div>

      <div className="seam">
        <p>Over {over.no ?? 1}</p>
        <ol aria-label={`Balls in over ${over.no}`}>
          {over.balls.map((b, i) => <li key={i} className={`ball ball-${symbolKind(b)}`}>{b}</li>)}
          {over === inn.over && !done && Array.from({ length: Math.max(0, 6 - inn.over.legal) }, (_, i) => <li key={`e${i}`} className="ball ball-empty" aria-hidden="true" />)}
        </ol>
        <p className="over-runs">{over.runs} {over.runs === 1 ? 'run' : 'runs'}</p>
      </div>
      <Announcer balls={balls} />
    </section>
  );
}
