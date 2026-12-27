import { useState } from 'react';
import { oversText, runRate, strikeRate } from '../../../shared/cricket.js';

export default function Scorecard({ card }) {
  const [picked, setPicked] = useState(null);
  if (!card) return <p className="empty">The scorecard fills in once the match starts.</p>;
  const n = picked && card.inn[picked - 1] ? picked : card.innings;
  const inn = card.inn[n - 1];
  const e = inn.extras;
  const batted = inn.batters.filter((b) => b.status !== 'yet to bat');
  const waiting = inn.batters.filter((b) => b.status === 'yet to bat');
  return (
    <>
      <div className="row innings-pick" role="group" aria-label="Innings">
        {card.inn.map((i, idx) => i && (
          <button key={idx} className="outline" aria-pressed={n === idx + 1} onClick={() => setPicked(idx + 1)}>
            {card.teams[i.team].short} {i.runs}/{i.wickets} <small>({oversText(i.legalBalls)})</small>
          </button>
        ))}
      </div>
      <h2>{card.teams[inn.team].name}</h2>
      <div className="scroll" tabIndex={0} role="region" aria-label="Batting">
        <table>
          <thead><tr><th scope="col">Batter</th><th scope="col">Runs</th><th scope="col">Balls</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col">SR</th></tr></thead>
          <tbody>
            {batted.map((b) => (
              <tr key={b.name}><th scope="row">{b.name}<small>{b.status === 'out' ? b.how : 'not out'}</small></th>
                <td><strong>{b.runs}</strong></td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td><td>{strikeRate(b.runs, b.balls)}</td></tr>
            ))}
          </tbody>
          <tfoot><tr><th scope="row">Extras<small>{e.wide} wides, {e.noball} no-balls, {e.bye} byes, {e.legbye} leg byes</small></th><td><strong>{e.wide + e.noball + e.bye + e.legbye}</strong></td><td colSpan={4} /></tr></tfoot>
        </table>
      </div>
      {waiting.length > 0 && <p className="aside-text">Yet to bat: {waiting.map((b) => b.name).join(', ')}</p>}
      <h2>{card.teams[inn.bowlingTeam].name} bowling</h2>
      {inn.bowlers.length ? (
        <div className="scroll" tabIndex={0} role="region" aria-label="Bowling">
          <table>
            <thead><tr><th scope="col">Bowler</th><th scope="col">Overs</th><th scope="col">Maidens</th><th scope="col">Runs</th><th scope="col">Wickets</th><th scope="col">Econ</th></tr></thead>
            <tbody>
              {inn.bowlers.map((b) => (
                <tr key={b.name}><th scope="row">{b.name}</th><td>{oversText(b.balls)}</td><td>{b.maidens}</td><td>{b.runs}</td><td><strong>{b.wickets}</strong></td><td>{runRate(b.runs, b.balls)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="empty">Nobody has bowled yet.</p>}
      {inn.fow.length > 0 && (
        <>
          <h2>Fall of wickets</h2>
          <ol className="fow">{inn.fow.map((w) => <li key={w.wicket}><strong>{w.runs}/{w.wicket}</strong> {w.player}, {w.over} overs</li>)}</ol>
        </>
      )}
    </>
  );
}
