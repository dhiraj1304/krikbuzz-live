import { useCallback, useEffect, useRef, useState } from 'react';
import { api, hasToken, setToken } from './api.js';
import { useMatch } from './useMatch.js';
import AuthDialog from './components/AuthDialog.jsx';
import Scoreboard from './components/Scoreboard.jsx';
import Live from './components/Live.jsx';
import Scorecard from './components/Scorecard.jsx';
import Predict from './components/Predict.jsx';
import Chat from './components/Chat.jsx';
import Ask from './components/Ask.jsx';

const TABS = { live: 'Live', card: 'Scorecard', predict: 'Predict', chat: 'Chat', ask: 'Ask' };

function useWide() {
  const [wide, setWide] = useState(() => matchMedia('(min-width: 1024px)').matches);
  useEffect(() => {
    const query = matchMedia('(min-width: 1024px)');
    const update = () => setWide(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return wide;
}

function LinkStatus({ link, viewers }) {
  const text = {
    live: viewers > 1 ? `Live, ${viewers.toLocaleString('en-IN')} watching` : 'Live',
    connecting: 'Connecting', 'catching-up': 'Catching up', offline: 'Offline',
  }[link];
  return <p className={`link link-${link}`} role="status">{text}</p>;
}

export default function App() {
  const [matchId, setMatchId] = useState(() => new URLSearchParams(location.search).get('match') || 'demo');
  const [matches, setMatches] = useState([]);
  const [user, setUser] = useState(null);
  const [tab, setTab] = useState('live');
  const [askingLogin, setAskingLogin] = useState(false);
  const afterLogin = useRef(null);
  const tabRefs = useRef({});
  const wide = useWide();
  const match = useMatch(matchId);

  useEffect(() => {
    if (hasToken()) api('/auth/me').then((d) => setUser(d.user)).catch((e) => e.status === 401 && setToken(null));
    api('/matches').then((d) => setMatches(d.matches)).catch(() => {});
  }, []);

  /** Run an action now, or after the fan logs in. */
  const withLogin = useCallback((action) => {
    if (user) return action();
    afterLogin.current = action;
    setAskingLogin(true);
    return undefined;
  }, [user]);

  const loggedIn = ({ token, user: who }) => {
    setToken(token);
    setUser(who);
    setAskingLogin(false);
    afterLogin.current?.();
    afterLogin.current = null;
  };
  const switchMatch = (id) => {
    history.replaceState(null, '', id === 'demo' ? '/' : `/?match=${id}`);
    setMatchId(id);
  };

  const tabs = wide ? ['live', 'card', 'ask'] : ['live', 'card', 'predict', 'chat', 'ask'];
  const current = tabs.includes(tab) ? tab : 'live';
  const onTabKey = (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const next = step ? tabs[(tabs.indexOf(current) + step + tabs.length) % tabs.length] : { Home: tabs[0], End: tabs.at(-1) }[event.key];
    if (!next) return;
    event.preventDefault();
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  const shared = { match, matchId, user, withLogin };
  const panels = {
    live: <Live {...shared} />, card: <Scorecard card={match.scorecard} />, predict: <Predict {...shared} />, chat: <Chat {...shared} />, ask: <Ask {...shared} />,
  };

  return (
    <div className="app">
      <a className="skip" href="#panel">Skip to the match</a>
      <header className="top">
        <h1 className="brand">Krikbuzz Live</h1>
        {match.error?.status !== 404 && <LinkStatus link={match.link} viewers={match.viewers} />}
        {user
          ? <button className="quiet" onClick={() => { setToken(null); setUser(null); }} title={`Logged in as ${user.name}`}>Log out</button>
          : <button className="quiet" onClick={() => setAskingLogin(true)}>Log in</button>}
      </header>

      {matches.length > 1 && (
        <nav className="matches" aria-label="Matches">
          {matches.map((m) => (
            <button key={m.id} aria-current={m.id === matchId ? 'true' : undefined} onClick={() => switchMatch(m.id)}>
              {m.id === matchId && match.scorecard ? match.scorecard.teams.map((t) => t.short).join(' v ') : m.teams.length ? m.teams.map((t) => t.short).join(' v ') : m.name}
              <small>{{ live: 'Live', upcoming: 'Not started', completed: 'Finished' }[m.id === matchId && match.scorecard ? match.scorecard.status === 'live' || m.id === 'demo' ? 'live' : 'completed' : m.status]}</small>
            </button>
          ))}
        </nav>
      )}

      {match.phase === 'error' ? (
        <section className="notice" role="alert">
          <h2>{match.error?.status === 404 ? 'There is no match at this link' : 'The match could not be loaded'}</h2>
          <p>{match.error?.message}</p>
          <button className="solid" onClick={match.error?.status === 404 ? () => switchMatch('demo') : match.retry}>
            {match.error?.status === 404 ? 'Open the live match' : 'Try again'}
          </button>
        </section>
      ) : (
        <main className={`layout view-${current}`}>
          <Scoreboard {...shared} />
          <div className="tabs" role="tablist" aria-label="Match views" onKeyDown={onTabKey}>
            {tabs.map((id) => (
              <button key={id} ref={(el) => { tabRefs.current[id] = el; }} role="tab" id={`tab-${id}`} aria-controls="panel"
                aria-selected={id === current} tabIndex={id === current ? 0 : -1} onClick={() => setTab(id)}>{TABS[id]}</button>
            ))}
          </div>
          <section id="panel" className="panel" role="tabpanel" aria-labelledby={`tab-${current}`} tabIndex={-1}>
            {match.phase === 'loading' ? <Loading /> : panels[current]}
          </section>
          {wide && (
            <aside className="side" aria-label="Predictions and chat">
              {match.phase === 'loading' ? <Loading /> : <>{panels.predict}{panels.chat}</>}
            </aside>
          )}
        </main>
      )}
      <AuthDialog open={askingLogin} onClose={() => { setAskingLogin(false); afterLogin.current = null; }} onDone={loggedIn} />
    </div>
  );
}

const Loading = () => (
  <div className="loading" role="status">
    <span className="sr">Loading the match</span>
    {[80, 60, 90, 70, 50].map((w) => <i key={w} style={{ width: `${w}%` }} />)}
  </div>
);
