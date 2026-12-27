const env = process.env;
const int = (value, fallback) => (Number.isFinite(parseInt(value, 10)) ? parseInt(value, 10) : fallback);

export function loadConfig(overrides = {}) {
  return {
    port: int(env.PORT, 3000),
    production: env.NODE_ENV === 'production',
    mongoUri: env.MONGODB_URI?.trim() || null,
    dbName: env.MONGODB_DB || null, // default: the name in the URI, else "krikbuzz"
    dataDir: env.DATA_DIR || '.data/mongo', // local MongoDB files, used when MONGODB_URI is empty
    redisUrl: env.REDIS_URL || null,
    jwtSecret: env.JWT_SECRET || null, // generated and stored in the database when empty
    adminEmail: (env.ADMIN_EMAIL || '').trim().toLowerCase() || null,
    adminPassword: env.ADMIN_PASSWORD || null,
    // The brief asks for a ball at least every 3 s; 2.5 s leaves room for a slow database.
    ballIntervalMs: int(env.BALL_INTERVAL_MS, 2500),
    simulator: env.SIMULATOR !== 'off',
    overs: int(env.DEMO_OVERS, 20),
    scripts: int(env.DEMO_SCRIPTS, 24), // the demo loops through this many different matches
    keepGames: int(env.DEMO_KEEP_GAMES, 8), // ball history kept for the looping demo
    aiDailyLimit: int(env.AI_DAILY_LIMIT, 450),
    moderationTimeoutMs: int(env.MODERATION_TIMEOUT_MS, 1500),
    ...overrides,
  };
}
