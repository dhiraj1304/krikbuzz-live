import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';

export default function AuthDialog({ open, onClose, onDone }) {
  const ref = useRef(null);
  const [mode, setMode] = useState('signup');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open && !ref.current.open) { setError(''); ref.current.showModal(); }
    if (!open && ref.current.open) ref.current.close();
  }, [open]);

  async function submit(event) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try { onDone(await api(`/auth/${mode}`, { method: 'POST', body })); } catch (err) { setError(err.message); }
    setBusy(false);
  }
  const signup = mode === 'signup';
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && onClose()} aria-labelledby="auth-title">
      <form onSubmit={submit}>
        <h2 id="auth-title">{signup ? 'Create your account' : 'Log in'}</h2>
        <p className="aside-text">You need an account to predict and chat.</p>
        {signup && <label>Name<input name="name" required maxLength={40} autoComplete="nickname" /></label>}
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Password<input name="password" type="password" required minLength={signup ? 6 : 1} autoComplete={signup ? 'new-password' : 'current-password'} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="solid" disabled={busy}>{signup ? 'Create account' : 'Log in'}</button>
        <button type="button" className="quiet" onClick={() => { setMode(signup ? 'login' : 'signup'); setError(''); }}>{signup ? 'I already have an account' : 'I need an account'}</button>
        <button type="button" className="quiet" onClick={onClose}>Cancel</button>
      </form>
    </dialog>
  );
}
