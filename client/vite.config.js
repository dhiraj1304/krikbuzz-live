import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Emits sw.js with the list of built files, so the app opens offline after one visit.
const serviceWorker = () => ({
  name: 'service-worker',
  generateBundle(_options, bundle) {
    const files = Object.keys(bundle).filter((f) => f.startsWith('assets/') && !f.endsWith('.woff')).map((f) => `/${f}`);
    const list = JSON.stringify(['/', '/manifest.webmanifest', '/icon-192.png', ...files]);
    const version = createHash('sha256').update(list).digest('hex').slice(0, 10);
    const source = readFileSync(fileURLToPath(new URL('./src/sw.js', import.meta.url)), 'utf8')
      .replace('__VERSION__', version).replace('__FILES__', list);
    this.emitFile({ type: 'asset', fileName: 'sw.js', source });
  },
});

export default defineConfig({
  plugins: [react(), serviceWorker()],
  server: { fs: { allow: ['..'] }, proxy: { '/api': 'http://localhost:3000', '/ws': { target: 'ws://localhost:3000', ws: true } } },
  build: { outDir: 'dist', emptyOutDir: true },
});
