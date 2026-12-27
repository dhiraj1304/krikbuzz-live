// Carries events between instances. An instance always tells its own fans
// directly; Redis only passes the event on to the other instances, so losing
// Redis never slows down fans of the server that is bowling.
import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';

const CHANNEL = 'krik:events';

export async function createBus(config, log = console) {
  const listeners = new Set();
  const deliver = (event) => { for (const fn of listeners) fn(event); };
  const subscribe = (fn) => listeners.add(fn);
  if (!config.redisUrl) {
    return { kind: 'local', redis: null, healthy: true, publish: deliver, subscribe, close: async () => {} };
  }
  const me = randomUUID();
  const options = { retryStrategy: (n) => Math.min(n * 200, 2000) };
  const pub = new Redis(config.redisUrl, { ...options, maxRetriesPerRequest: 1, commandTimeout: 500, enableOfflineQueue: false });
  const sub = new Redis(config.redisUrl, { ...options, maxRetriesPerRequest: null });
  for (const client of [pub, sub]) client.on('error', (err) => log.error('[redis]', err.message || err.code));
  sub.on('message', (_channel, text) => {
    const { from, event } = JSON.parse(text);
    if (from !== me) deliver(event);
  });
  sub.subscribe(CHANNEL).catch((err) => log.error('[redis] subscribe:', err.message)); // resubscribes by itself after a drop
  return {
    kind: 'redis',
    redis: pub,
    /** While false, the hub polls the database for balls bowled elsewhere. */
    get healthy() { return pub.status === 'ready' && sub.status === 'ready'; },
    publish(event) {
      deliver(event);
      pub.publish(CHANNEL, JSON.stringify({ from: me, event })).catch(() => {});
    },
    subscribe,
    close: async () => { pub.disconnect(); sub.disconnect(); },
  };
}
