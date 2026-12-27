// Connects to MongoDB. With no MONGODB_URI (local work and tests) it starts a
// real MongoDB for you through mongodb-memory-server-core, which downloads it on
// first use.
// Transactions need a replica set: Atlas is one, and the local one is too.
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import mongoose from 'mongoose';
import { defineModels } from './models/index.js';

async function startLocalMongo(dataDir) {
  let MongoMemoryReplSet;
  try {
    ({ MongoMemoryReplSet } = await import('mongodb-memory-server-core'));
  } catch {
    throw new Error('Set MONGODB_URI, or run "npm install" with dev dependencies to use the local MongoDB.');
  }
  const dbPath = resolve(dataDir);
  await mkdir(dbPath, { recursive: true });
  return MongoMemoryReplSet.create({
    replSet: { name: 'krik', count: 1, storageEngine: 'wiredTiger' },
    instanceOpts: [{ dbPath, port: 27117 }],
  });
}

export async function openDatabase(config) {
  if (!config.mongoUri && config.production) {
    throw new Error('MONGODB_URI is not set. Add your MongoDB Atlas connection string to the environment.');
  }
  const local = config.mongoUri ? null : await startLocalMongo(config.dataDir);
  const uri = config.mongoUri ?? local.getUri();
  const named = /^mongodb(?:\+srv)?:\/\/[^/]+\/([^?]+)/.exec(uri)?.[1];
  const connection = await mongoose.createConnection(uri, {
    dbName: config.dbName ?? named ?? 'krikbuzz',
    maxPoolSize: 20, serverSelectionTimeoutMS: 15_000, autoIndex: false, autoCreate: false,
  }).asPromise();
  connection.on('error', (err) => console.error('[db]', err.message));

  const models = defineModels(connection);
  for (const model of Object.values(models)) {
    await model.createCollection().catch((err) => { if (err.codeName !== 'NamespaceExists') throw err; });
    await model.createIndexes();
  }
  return {
    ...models,
    kind: local ? 'local MongoDB' : 'MongoDB',
    connection,
    /** Run fn in a transaction. If another writer got there first, MongoDB
     *  reports a conflict and the whole function runs again on fresh data. */
    async transaction(fn) {
      const session = await connection.startSession();
      try {
        return await session.withTransaction(() => fn(session));
      } finally {
        await session.endSession();
      }
    },
    async close() {
      await connection.close();
      await local?.stop({ doCleanup: false });
    },
  };
}

export const isDuplicate = (err) => err?.code === 11000;

/** Read a stored setting, creating it once if missing (safe across instances). */
export async function storedSecret(db, key, create) {
  await db.Setting.updateOne({ _id: key }, { $setOnInsert: { value: create() } }, { upsert: true }).catch((err) => { if (!isDuplicate(err)) throw err; });
  return (await db.Setting.findById(key).lean()).value;
}
