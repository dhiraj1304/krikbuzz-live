// Wires the pieces together. index.js runs it; the tests start it in-process.
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import { loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { HttpError } from './errors.js';
import { createBus } from './realtime/bus.js';
import { memoryLimiter, redisLimiter } from './realtime/limiter.js';
import { Hub } from './realtime/hub.js';
import { createMatchStore } from './match/store.js';
import { createEngine } from './match/engine.js';
import { createAuth } from './features/auth.js';
import { createPredictions } from './features/predictions.js';
import { createChat } from './features/chat.js';
import { createPush } from './features/push.js';
import { createLLM, providersFromEnv } from './ai/llm.js';
import { createCommentary } from './ai/commentary.js';
import { createAsk } from './ai/ask.js';
import { createModeration } from './ai/moderation.js';
import { createSummaries } from './ai/summary.js';
import { authRoutes } from './routes/auth.js';
import { matchRoutes } from './routes/matches.js';

const CLIENT = fileURLToPath(new URL('../client/dist', import.meta.url));

export async function createApp(overrides = {}) {
  const config = loadConfig(overrides);
  const log = config.log ?? console;
  const db = await openDatabase(config);
  const bus = await createBus(config, log);
  const limiter = bus.redis ? redisLimiter(bus.redis) : memoryLimiter();
  const store = createMatchStore(db);
  const llm = createLLM({ db, providers: config.providers ?? providersFromEnv(), dailyLimit: config.aiDailyLimit, log });
  await llm.load();

  const auth = await createAuth({ db, config, limiter });
  const predictions = createPredictions(db);
  const moderation = createModeration({ llm, timeoutMs: config.moderationTimeoutMs, log });
  const chat = createChat({ ChatMessage: db.ChatMessage, bus, limiter, moderation });
  const push = await createPush({ db, config, log });
  const commentary = createCommentary({ db, store, bus, llm, config, log });
  const summarise = createSummaries({ store, bus, llm });
  const ask = createAsk({ store, llm });
  await commentary.loadCache();

  const background = (name, promise) => Promise.resolve(promise).catch((err) => log.error(`[${name}]`, err.message));
  const engine = createEngine({
    db, store, bus, predictions, commentary, config, log,
    onBall(ball, state) {
      commentary.onBall(ball, state);
      background('push', push.onBall(ball));
      background('summary', summarise(ball, state));
      if (ball.overEnd) leaderboardSoon(ball.matchId);
    },
  });

  // Thousands of fans predict in the same few seconds, so changes are gathered
  // and the board goes out at most once a second per match.
  const boardTimers = new Map();
  async function sendLeaderboard(matchId) {
    bus.publish({ kind: 'message', matchId, message: { type: 'leaderboard', matchId, leaderboard: await predictions.leaderboard(matchId) } });
  }
  function leaderboardSoon(matchId) {
    if (boardTimers.has(matchId)) return;
    boardTimers.set(matchId, setTimeout(() => {
      boardTimers.delete(matchId);
      background('leaderboard', sendLeaderboard(matchId));
    }, 1000));
  }

  await engine.seed();
  const hub = new Hub({ store, bus, log });
  for (const m of await store.matches()) await hub.load(m._id);

  // ---- HTTP

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], connectSrc: ["'self'", 'ws:', 'wss:'], imgSrc: ["'self'", 'data:'], styleSrc: ["'self'", "'unsafe-inline'"], upgradeInsecureRequests: null } },
  }));
  app.use(cors()); // tokens travel in a header, never a cookie, so any origin may call the API
  app.use(compression());
  app.use(express.json({ limit: '10kb' }));

  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/api/status', (_req, res) => res.json({
    uptimeSeconds: Math.round(process.uptime()), database: db.kind, bus: bus.kind, instance: hub.instance.slice(0, 8),
    bowling: engine.leading, latestSeq: hub.latestSeq('demo'), viewers: hub.viewers('demo'), ai: llm.status(),
  }));
  app.use('/api/auth', authRoutes({ auth }));
  app.use('/api/matches', matchRoutes({ config, store, engine, hub, auth, predictions, chat, ask, push, limiter, leaderboardSoon }));
  app.use('/api', () => { throw new HttpError(404, 'not_found', 'There is no such API route.'); });

  if (existsSync(CLIENT)) {
    app.use('/assets', express.static(`${CLIENT}/assets`, { immutable: true, maxAge: '1y' }));
    app.use(express.static(CLIENT, { maxAge: 0 }));
    app.get('/{*path}', (_req, res) => res.sendFile(`${CLIENT}/index.html`));
  }

  app.use((err, _req, res, _next) => {
    if (err instanceof HttpError) {
      if (err.extra.retryAfter) res.set('Retry-After', String(err.extra.retryAfter));
      return res.status(err.status).json({ error: { code: err.code, message: err.message, ...err.extra } });
    }
    const status = err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) log.error('[http]', err);
    res.status(status).json({ error: { code: status === 500 ? 'server_error' : 'bad_request', message: status === 500 ? 'Something broke on our side. Try again.' : 'The request could not be read.' } });
  });

  const server = createServer(app);
  server.on('upgrade', (req, socket, head) => { socket.on('error', () => {}); hub.handleUpgrade(req, socket, head); });

  return {
    config, db, store, engine, hub, llm, predictions, commentary, server,
    async listen(port = config.port) {
      await new Promise((resolve, reject) => server.once('error', reject).listen(port, resolve));
      commentary.start();
      engine.start();
      return server.address().port;
    },
    async close() {
      await engine.stop();
      commentary.stop();
      boardTimers.forEach(clearTimeout);
      hub.close();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      limiter.close();
      await bus.close();
      await db.close();
    },
  };
}
