import { randomBytes } from 'node:crypto';
import { after } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import WebSocket from 'ws';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { createApp } from '../server/app.js';

// One MongoDB for the whole test file, one database per app. Set
// TEST_MONGODB_URI to run against another server (it must be a replica set).
let mongo = null;
async function mongoUri() {
  if (process.env.TEST_MONGODB_URI) return process.env.TEST_MONGODB_URI;
  mongo ??= MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  return (await mongo).getUri();
}
after(async () => { if (mongo) await (await mongo).stop(); });

const quiet = { info() {}, warn() {}, error() {} };

export async function startApp(overrides = {}) {
  const app = await createApp({
    mongoUri: await mongoUri(), dbName: `krik_test_${randomBytes(5).toString('hex')}`, simulator: false, providers: [],
    adminEmail: 'admin@test.in', adminPassword: 'admin-pass', jwtSecret: 'test', log: quiet, ...overrides,
  });
  const port = await app.listen(0);
  const base = `http://localhost:${port}`;
  const call = async (method, path, { token, body } = {}) => {
    const res = await fetch(base + path, {
      method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json(), headers: res.headers };
  };
  let n = 0;
  return {
    ...app, base, port,
    close: async () => { await app.db.connection.dropDatabase(); await app.close(); },
    get: (path, token) => call('GET', path, { token }),
    post: (path, body, token) => call('POST', path, { token, body }),
    async fan(name = `Fan ${++n}`) {
      const { body } = await call('POST', '/api/auth/signup', { body: { email: `fan${++n}-${Math.random().toString(36).slice(2)}@test.in`, password: 'secret12', name } });
      return body.token;
    },
    admin: async () => (await call('POST', '/api/auth/login', { body: { email: 'admin@test.in', password: 'admin-pass' } })).body.token,
    bowl: async (count = 1, force = null, id = 'demo') => { let ball; for (let i = 0; i < count; i++) ball = await app.engine.bowl(id, { force }); return ball; },
    socket: (query) => openSocket(`ws://localhost:${port}/ws?${query}`),
  };
}

export async function openSocket(url) {
  const ws = new WebSocket(url);
  const messages = [];
  ws.on('message', (data) => messages.push({ ...JSON.parse(data), at: Date.now() }));
  await Promise.race([once(ws, 'open'), once(ws, 'close')]);
  return {
    ws, messages,
    seqs: () => messages.filter((m) => m.type === 'ball').map((m) => m.seq),
    close: async () => { if (ws.readyState < 2) { ws.close(); await once(ws, 'close'); } },
  };
}

export async function until(check, ms = 5000, what = 'condition') {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 15));
  }
}

export const range = (a, b) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i);

/** A fake OpenAI-compatible provider. `reply(kind, input)` returns the JSON to send, or {httpStatus}. */
export async function fakeLLM(reply) {
  const calls = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const { messages } = body;
    const system = messages[0].content;
    const kind = system.includes('live cricket commentary') ? 'commentary' : system.includes('moderate') ? 'moderation' : system.includes('route a cricket') ? 'ask' : 'summary';
    const input = JSON.parse(messages[1].content);
    calls.push({ kind, input, body });
    const out = await reply(kind, input, body);
    if (out?.httpStatus) { res.writeHead(out.httpStatus); return res.end('{}'); }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: `\`\`\`json\n${JSON.stringify(out)}\n\`\`\`` } }] }));
  }).listen(0);
  await once(server, 'listening');
  return {
    calls, count: (kind) => calls.filter((c) => c.kind === kind).length,
    provider: { name: 'fake', apiKey: 'k', url: `http://localhost:${server.address().port}`, model: 'fake', extra: {} },
    close: () => { server.closeAllConnections(); server.close(); },
  };
}
