import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';

const IDEAS = ['Who is the top scorer?', 'What happened in the last over?', 'Who has the best bowling figures?', 'How many sixes so far?'];
const Recognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);

export default function Ask({ matchId, match }) {
  const [question, setQuestion] = useState('');
  const [items, setItems] = useState([]);
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState('');
  const recogniser = useRef(null);
  useEffect(() => () => { recogniser.current?.abort(); window.speechSynthesis?.cancel(); }, []);

  async function ask(text, aloud = false) {
    const q = text.trim();
    if (!q) return;
    setQuestion('');
    const id = Date.now();
    setItems((list) => [{ id, q }, ...list].slice(0, 12));
    const settle = (patch) => setItems((list) => list.map((it) => (it.id === id ? { ...it, ...patch } : it)));
    try {
      const r = await api(`/matches/${matchId}/ask`, { method: 'POST', body: { question: q } });
      settle({ answer: r.answer, asOf: r.asOf, refused: r.refused });
      if (aloud && window.speechSynthesis) {
        const speech = new SpeechSynthesisUtterance(r.answer);
        speech.lang = 'en-IN';
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(speech);
      }
    } catch (err) { settle({ failed: err.message }); }
  }

  function listen() {
    if (listening) { recogniser.current?.stop(); return; }
    setVoiceNote('');
    const r = new Recognition();
    recogniser.current = r;
    r.lang = 'en-IN';
    r.interimResults = true;
    r.onresult = (event) => {
      const text = [...event.results].map((x) => x[0].transcript).join('');
      setQuestion(text);
      if (event.results[event.results.length - 1].isFinal) ask(text, true);
    };
    r.onerror = (event) => setVoiceNote({ 'not-allowed': 'The microphone is blocked. Allow it in your browser settings.', 'no-speech': 'Nothing was heard. Press Speak and try again.' }[event.error] ?? 'Voice did not work this time. You can type instead.');
    r.onend = () => setListening(false);
    r.start();
    setListening(true);
  }

  return (
    <section className="ask">
      <h2>Ask the match</h2>
      <p className="aside-text">Answers come from this match's scorecard. If the scorecard doesn't have it, you'll be told so.</p>
      <form onSubmit={(e) => { e.preventDefault(); ask(question); }}>
        <label className="sr" htmlFor="ask-text">Your question</label>
        <input id="ask-text" value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={300} placeholder="Ask about a player, over or wicket" autoComplete="off" />
        {Recognition && <button type="button" className="outline" aria-pressed={listening} onClick={listen}>{listening ? 'Listening' : 'Speak'}</button>}
        <button className="solid" disabled={!question.trim() || match.link === 'offline'}>Ask</button>
      </form>
      {voiceNote && <p className="error" role="alert">{voiceNote}</p>}
      {!items.length && <ul className="ideas">{IDEAS.map((i) => <li key={i}><button className="outline" onClick={() => ask(i)}>{i}</button></li>)}</ul>}
      <ul className="answers" aria-live="polite">
        {items.map((it) => (
          <li key={it.id}>
            <p className="q">{it.q}</p>
            {it.failed ? <p className="error">{it.failed}</p> : it.answer ? <p>{it.answer}{!it.refused && it.asOf && <small>Scorecard after {it.asOf.overs} overs, innings {it.asOf.innings}</small>}</p> : <p className="waiting">Checking the scorecard</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
