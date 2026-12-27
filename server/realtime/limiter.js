// Sliding-window rate limiter. In memory for one instance, Redis when shared.
import { randomUUID } from 'node:crypto';

export function memoryLimiter(now = Date.now) {
  const windows = new Map();
  const sweep = setInterval(() => {
    for (const [key, w] of windows) if (w.hits.at(-1) <= now() - w.ms) windows.delete(key);
  }, 60_000);
  sweep.unref();
  return {
    async hit(key, limit, ms) {
      const t = now();
      const hits = (windows.get(key)?.hits ?? []).filter((at) => at > t - ms);
      if (hits.length >= limit) return { allowed: false, retryAfterMs: hits[0] + ms - t };
      hits.push(t);
      windows.set(key, { hits, ms });
      return { allowed: true, retryAfterMs: 0 };
    },
    close: () => clearInterval(sweep),
  };
}

const SCRIPT = `
local t = redis.call('TIME'); local now = t[1] * 1000 + math.floor(t[2] / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - ARGV[2])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[1]) then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return {0, oldest[2] + ARGV[2] - now}
end
redis.call('ZADD', KEYS[1], now, ARGV[3]); redis.call('PEXPIRE', KEYS[1], ARGV[2])
return {1, 0}`;

export function redisLimiter(redis) {
  const local = memoryLimiter();
  return {
    async hit(key, limit, ms) {
      try {
        const [ok, retry] = await redis.eval(SCRIPT, 1, `krik:rl:${key}`, limit, ms, randomUUID());
        return { allowed: ok === 1, retryAfterMs: Number(retry) };
      } catch {
        return local.hit(key, limit, ms); // Redis down: still limited, per instance
      }
    },
    close: () => local.close(),
  };
}
