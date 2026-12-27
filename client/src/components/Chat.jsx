import { useLayoutEffect, useRef, useState } from 'react';
import { api } from '../api.js';

export default function Chat({ match, matchId, user, withLogin }) {
  const { chat } = match;
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const list = useRef(null);
  const pinned = useRef(true);

  useLayoutEffect(() => { if (pinned.current && list.current) list.current.scrollTop = list.current.scrollHeight; }, [chat]);
  const onScroll = () => { const el = list.current; pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; };

  const send = (event) => {
    event.preventDefault();
    const message = text.trim();
    if (!message || sending) return;
    withLogin(async () => {
      setSending(true);
      setError('');
      try {
        await api(`/matches/${matchId}/chat`, { method: 'POST', body: { text: message } });
        setText('');
        pinned.current = true;
      } catch (err) { setError(err.message); }
      setSending(false);
    });
  };

  return (
    <section className="chat">
      <h2>Fan chat</h2>
      <div className="messages" ref={list} onScroll={onScroll} role="log" aria-label="Messages" tabIndex={0}><ul>
        {!chat.length && <li className="empty">No messages yet. Say something about that last ball.</li>}
        {chat.map((m) => <li key={m.id} className={m.userId === user?.id ? 'me' : undefined}><strong>{m.name}</strong> <span>{m.text}</span></li>)}
      </ul></div>
      {error && <p className="error" role="alert">{error}</p>}
      <form onSubmit={send}>
        <label className="sr" htmlFor="chat-text">Message</label>
        <input id="chat-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={280} placeholder="Message other fans" autoComplete="off" />
        <button className="solid" disabled={!text.trim() || sending}>Send</button>
      </form>
    </section>
  );
}
