// Dev server for recording the tutorial videos (not part of the game build).
// Start it with: npx vite --config tutorial/vite.record.config.ts --port 5174
// then open http://localhost:5174/tutorial/record.html and press Record.
// The page posts each finished video (and its poster picture) to /__save, which writes it to public/tutorial/.
import { mkdirSync, writeFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

const OUT = new URL('../public/tutorial/', import.meta.url);

const save: Plugin = {
  name: 'save-tutorial-video',
  configureServer(server) {
    server.middlewares.use('/__save', (req, res) => {
      const name = new URL(req.url ?? '', 'http://x').searchParams.get('name') ?? '';
      if (req.method !== 'POST' || !/^[a-z0-9-]+\.(mp4|jpg)$/.test(name)) {
        res.statusCode = 400;
        res.end('bad request');
        return;
      }
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        mkdirSync(OUT, { recursive: true });
        writeFileSync(new URL(name, OUT), Buffer.concat(chunks));
        res.end('ok');
      });
    });
  },
};

export default defineConfig({
  plugins: [save],
  // Saved videos land in public/: don't serve or watch it, or each save would reload the page mid-recording.
  publicDir: false,
  server: { host: 'localhost', watch: { ignored: ['**/public/**', '**/docs/**', '**/dist/**'] } },
  define: { __APP_VERSION__: '"tutorial"' },
});
