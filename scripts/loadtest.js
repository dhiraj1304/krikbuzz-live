// The brief's realtime test, for any running server:
//   npm run loadtest -- https://your-app.onrender.com [clients] [seconds]
import WebSocket from 'ws';

const base = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');
const clients = Number(process.argv[3] ?? 50);
const seconds = Number(process.argv[4] ?? 30);
const wsUrl = `${base.replace(/^http/, 'ws')}/ws?matchId=demo`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function connect(query = '') {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl + query);
    const got = new Map();
    const order = [];
    let hello = null;
    ws.on('message', (data) => {
      const m = JSON.parse(data);
      if (m.type === 'hello') { hello = m; resolve({ ws, got, order, hello }); }
      if (m.type === 'ball') { order.push(m.seq); got.set(m.seq, Date.now()); }
    });
    ws.on('error', reject);
    setTimeout(() => reject(new Error('no hello within 15 s')), 15_000).unref();
  });
}
const contiguous = (list) => list.every((n, i) => i === 0 || n === list[i - 1] + 1);

console.log(`${clients} clients on ${base} for ${seconds} s`);
const start = (await connect()).hello.latestSeq;
const fans = await Promise.all(Array.from({ length: clients }, () => connect(`&since=${start}`)));

const dropped = await connect(`&since=${start}`);
await sleep((seconds * 1000) / 3);
const lastSeen = dropped.order.at(-1) ?? start;
dropped.ws.close();
await sleep((seconds * 1000) / 3);
const back = await connect(`&since=${lastSeen}`);
await sleep((seconds * 1000) / 3);

const seqs = [...new Set(fans.flatMap((f) => f.order))].sort((a, b) => a - b);
const settled = seqs.slice(0, -1); // the newest ball may still be on its way
const spreads = settled.map((seq) => { const t = fans.map((f) => f.got.get(seq) ?? Infinity); return Math.max(...t) - Math.min(...t); });
const gaps = settled.slice(2).map((seq, i) => Math.min(...fans.map((f) => f.got.get(seq))) - Math.min(...fans.map((f) => f.got.get(settled[i + 1]))));
const merged = [...dropped.order, ...back.order];
const checks = {
  'every client got every ball': settled.length > 0 && fans.every((f) => settled.every((s) => f.got.has(s))),
  'in order, no repeats': fans.every((f) => contiguous(f.order)),
  'first to last client within 1 s': Math.max(...spreads) < 1000,
  'a ball at least every 3 s': gaps.length > 0 && Math.max(...gaps) <= 3000,
  'reconnect replays every missed ball': contiguous(merged) && back.order.length > 0,
};
console.log(`balls: ${settled.length}, slowest spread: ${Math.max(...spreads)} ms, longest gap: ${Math.max(...gaps)} ms, missed then replayed: ${back.hello.latestSeq - lastSeen}`);
for (const [name, ok] of Object.entries(checks)) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
for (const f of [...fans, back]) f.ws.terminate();
process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
