import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');
const { createApp } = await import('./app.js');

let app;
try {
  app = await createApp();
} catch (err) {
  console.error(`Could not start: ${err.message}`);
  if (/ECONNREFUSED|ServerSelection|timed out|whitelist/i.test(`${err.name} ${err.message}`)) {
    console.error('Check MONGODB_URI, and in Atlas check that Network Access allows this server (0.0.0.0/0 for Render).');
  }
  process.exit(1);
}
const port = await app.listen();
const ai = app.llm.status();
console.info(`Krikbuzz Live is on http://localhost:${port}`);
console.info(`  database: ${app.db.kind}, AI: ${ai.enabled ? ai.providers.map((p) => `${p.name} (${p.model})`).join(', ') : 'off, no API key set'}`);

let closing = false;
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    setTimeout(() => process.exit(1), 8_000).unref();
    await app.close();
    process.exit(0);
  });
}
