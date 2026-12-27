// Checks every route in the brief against any running server:
//   npm run contract -- https://your-app.onrender.com
// It signs up two throwaway fans and posts one chat message.
// Set ADMIN_EMAIL and ADMIN_PASSWORD to also check the admin route.
import WebSocket from 'ws';

const base = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');
const M = '/api/matches/demo';
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `  (${detail})`}`); };
const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const get = (path, token) => call('GET', path, { token });
const post = (path, body, token) => call('POST', path, { token, body });

check('GET /api/health', (await get('/api/health')).body?.status === 'ok');

const email = `check-${Date.now()}@example.com`;
const up = await post('/api/auth/signup', { email, password: 'check-pass-1', name: 'Contract check' });
check('signup returns token and user', up.status < 300 && up.body?.token && up.body?.user?.role === 'fan', up.status);
const login = await post('/api/auth/login', { email, password: 'check-pass-1' });
check('login returns token and user', login.status === 200 && login.body?.token && login.body?.user);
check('wrong password is 401', (await post('/api/auth/login', { email, password: 'nope-nope' })).status === 401);
const token = login.body.token;

const demo = (await get('/api/matches')).body?.matches?.find((m) => m.id === 'demo');
check('GET /api/matches has a live demo', demo?.status === 'live');
const all = (await get(`${M}/balls?since=0`)).body.balls;
const mid = all[Math.floor(all.length / 2)].seq;
const after = (await get(`${M}/balls?since=${mid}`)).body.balls;
check('balls?since returns only later balls, in order', after.every((b, i) => b.seq === mid + 1 + i) && after.length > 0);
check('every ball has commentary', all.every((b) => b.commentary));

const first = await new Promise((resolve) => {
  const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?matchId=demo&since=${mid}`);
  const seqs = [];
  ws.on('message', (d) => { const m = JSON.parse(d); if (m.type === 'ball') seqs.push(m.seq); if (seqs.length >= Math.min(5, after.length)) { ws.close(); resolve(seqs); } });
  setTimeout(() => resolve(seqs), 8000);
});
check('WebSocket replays from since', first.length > 0 && first.every((s, i) => s === mid + 1 + i), first.join());

const next = (await get('/api/matches')).body.matches.find((m) => m.id === 'demo').nextOver;
const target = next.over < 20 ? { ...next, over: next.over + 1 } : next; // one over later, so it cannot lock mid-check
check('prediction without login is 401', (await post(`${M}/predictions`, { ...target, bucket: '6-10' })).status === 401);
check('prediction is saved', (await post(`${M}/predictions`, { ...target, bucket: '6-10' }, token)).status < 300);
check('second prediction for the over is refused', (await post(`${M}/predictions`, { ...target, bucket: '0-5' }, token)).status === 409);
check('a bad bucket is refused', (await post(`${M}/predictions`, { ...target, bucket: '7-9' }, token)).status === 400);
if (next.innings === 1 && next.over > 1) check('a started over is locked', (await post(`${M}/predictions`, { innings: 1, over: 1, bucket: '0-5' }, token)).status === 409);
check('leaderboard', Array.isArray((await get(`${M}/leaderboard`)).body?.leaderboard));

check('abuse is blocked with 422', (await post(`${M}/chat`, { text: 'fuck you' }, token)).status === 422);
check('chat accepts a message', (await post(`${M}/chat`, { text: 'What an over!' }, token)).status < 300);
const other = (await post('/api/auth/signup', { email: `b-${email}`, password: 'check-pass-1', name: 'Rate check' })).body.token;
const burst = await Promise.all(Array.from({ length: 6 }, () => post(`${M}/chat`, { text: 'fuck' }, other)));
check('blocked messages are never sent', burst.every((r) => r.status === 422));

const ask = async (question) => (await post(`${M}/ask`, { question })).body;
const top = await ask('Who is the top scorer?');
check('ask answers from data', typeof top.answer === 'string' && !top.refused, top.answer);
const no = await ask('What is the weather in Paris?');
check('ask refuses what the data cannot answer', no.refused === true && !/\d/.test(no.answer), no.answer);

check('simulate without login is 401', (await post(`${M}/simulate`, {})).status === 401);
check('simulate as a fan is 403', (await post(`${M}/simulate`, {}, token)).status === 403);
if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
  const admin = (await post('/api/auth/login', { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD })).body?.token;
  check('simulate as admin works', (await post(`${M}/simulate`, { balls: 1 }, admin)).status === 200);
}
const { ai } = (await get('/api/status')).body;
console.log(ai.enabled ? `AI: ${ai.providers.map((p) => `${p.name} ${p.model}${p.resting ? ' (resting after an error)' : ''}`).join(', ')}, ${ai.callsToday} of ${ai.dailyLimit} calls used today` : 'AI: OFF, no key is set');
console.log(failed ? `${failed} failed` : 'All good');
process.exit(failed ? 1 : 0);
