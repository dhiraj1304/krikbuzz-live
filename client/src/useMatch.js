// Keeps one match live in the browser.
//
// Load a snapshot (scorecard at seq N), open the socket with since=N, then
// apply each ball with the same scoring code the server uses. After a network
// drop, reconnect with the last seq we applied and the server replays the rest.
import { useEffect, useReducer, useState } from 'react';
import { applyBall, newGame } from '../../shared/cricket.js';
import { api, storage } from './api.js';

const KEEP = 150;
const SILENT_MS = 16_000; // the server speaks at least every 5 s

const EMPTY = { phase: 'loading', match: null, scorecard: null, seq: 0, balls: [], chat: [], leaderboard: [], summaries: [], viewers: 0, pushKey: null, savedAt: null, error: null };

function applyMessages(prev, messages) {
  let next = { ...prev };
  for (const m of messages) {
    if (m.type === 'ball') {
      if (m.seq !== next.seq + 1) continue;
      let card = m.start ? newGame(m.start) : next.scorecard;
      ({ state: card } = applyBall(card, m));
      next = { ...next, seq: m.seq, scorecard: card, balls: [...next.balls, m].slice(-KEEP) };
    } else if (m.type === 'commentary') {
      next.balls = next.balls.map((b) => (b.seq === m.seq ? { ...b, commentary: m.text, commentarySource: m.source } : b));
    } else if (m.type === 'chat') {
      if (!next.chat.some((c) => c.id === m.message.id)) next.chat = [...next.chat, m.message].slice(-100);
    } else if (m.type === 'chat_removed') next.chat = next.chat.filter((c) => c.id !== m.id);
    else if (m.type === 'leaderboard') next.leaderboard = m.leaderboard;
    else if (m.type === 'summary') next.summaries = [m.summary, ...next.summaries].slice(0, 4);
    else if (m.type === 'viewers') next.viewers = m.count;
    else if (m.type === 'hello') { next.viewers = m.viewers; next.savedAt = null; }
  }
  return next;
}

function reducer(state, action) {
  switch (action.type) {
    case 'reset': return EMPTY;
    case 'snapshot': {
      const s = action.data;
      return { ...state, phase: 'ready', match: s.match, scorecard: s.state, seq: s.seq, balls: s.balls, chat: s.chat ?? state.chat, leaderboard: s.leaderboard ?? state.leaderboard, summaries: s.summaries, pushKey: s.pushKey ?? state.pushKey, savedAt: action.savedAt ?? null, error: null };
    }
    case 'messages': return applyMessages(state, action.messages);
    case 'failed': return state.phase === 'ready' ? state : { ...state, phase: 'error', error: action.error };
    default: return state;
  }
}

export function useMatch(matchId) {
  const [state, dispatch] = useReducer(reducer, EMPTY);
  const [link, setLink] = useState('connecting'); // connecting | live | catching-up | offline
  const [attempt, retry] = useReducer((n) => n + 1, 0);

  useEffect(() => {
    let stopped = false;
    let ws = null;
    let seq = 0;
    let target = 0; // seq we must reach to be up to date after a reconnect
    let failures = 0;
    let ready = false; // true once we have a scorecard to continue from
    let queue = [];
    let flushTimer = null;
    let retryTimer = null;
    let heardAt = Date.now();
    const cacheKey = `krik.match.${matchId}`;
    dispatch({ type: 'reset' });
    setLink('connecting');

    const flush = () => {
      flushTimer = null;
      const messages = queue;
      queue = [];
      if (!stopped && messages.length) dispatch({ type: 'messages', messages });
    };

    async function snapshot() {
      const data = await api(`/matches/${matchId}`);
      if (stopped) return;
      queue = [];
      seq = data.seq;
      dispatch({ type: 'snapshot', data });
    }

    function again() {
      if (stopped) return;
      clearTimeout(retryTimer);
      setLink('offline');
      const wait = Math.min(1000 * 2 ** failures++, 15_000) * (0.6 + Math.random() * 0.6); // jitter: fans must not all return at once
      retryTimer = setTimeout(connect, wait);
    }

    function connect() {
      if (stopped) return;
      clearTimeout(retryTimer);
      const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${seq}`);
      ws = socket;
      heardAt = Date.now();
      socket.onmessage = async (event) => {
        if (stopped || socket !== ws) return;
        heardAt = Date.now();
        const m = JSON.parse(event.data);
        if (m.type === 'hello') {
          failures = 0;
          target = m.latestSeq;
          if (m.latestSeq < seq) return resync(); // the server's history was reset
          setLink(seq < target ? 'catching-up' : 'live');
        }
        if (m.type === 'ball') {
          if (m.seq <= seq) return;
          if (m.seq > seq + 1) return resync(); // away longer than the server keeps: start from a snapshot
          seq = m.seq;
          if (seq >= target) setLink('live');
        }
        queue.push(m);
        flushTimer ??= setTimeout(flush, 30);
      };
      socket.onclose = () => { if (socket === ws) { ws = null; again(); } };
    }

    async function resync() {
      const old = ws;
      ws = null;
      old?.close();
      try { await snapshot(); connect(); } catch { again(); }
    }

    async function begin() {
      try {
        await snapshot();
      } catch (error) {
        if (stopped) return;
        const saved = storage.get(cacheKey);
        if (!saved || error.status === 404) {
          dispatch({ type: 'failed', error });
          setLink('offline');
          return;
        }
        seq = saved.data.seq;
        dispatch({ type: 'snapshot', data: saved.data, savedAt: saved.at });
      }
      ready = true;
      connect();
    }
    begin();

    const hurry = () => {
      if (stopped || document.visibilityState === 'hidden') return;
      if (ws && Date.now() - heardAt > SILENT_MS) { const dead = ws; ws = null; dead.close(); connect(); }
      else if (!ws && ready) connect();
    };
    const watch = setInterval(hurry, 4_000);
    const lost = () => { if (ws) { const dead = ws; ws = null; dead.close(); } setLink('offline'); };
    addEventListener('online', hurry);
    addEventListener('offline', lost);
    document.addEventListener('visibilitychange', hurry);
    return () => {
      stopped = true;
      clearTimeout(flushTimer);
      clearTimeout(retryTimer);
      clearInterval(watch);
      removeEventListener('online', hurry);
      removeEventListener('offline', lost);
      document.removeEventListener('visibilitychange', hurry);
      ws?.close();
    };
  }, [matchId, attempt]);

  // Save the scorecard so it opens without a network.
  useEffect(() => {
    if (state.phase !== 'ready' || !state.scorecard || state.savedAt) return undefined;
    const timer = setTimeout(() => storage.set(`krik.match.${matchId}`, {
      at: Date.now(),
      data: { match: state.match, state: state.scorecard, seq: state.seq, balls: state.balls.slice(-40), summaries: state.summaries },
    }), 400);
    return () => clearTimeout(timer);
  }, [matchId, state]);

  return { ...state, link, retry };
}
