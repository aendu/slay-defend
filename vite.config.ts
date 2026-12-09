import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

export default defineConfig({
  base: './',
  // Shown in the About dialog; bump "version" in package.json for each release.
  define: { __APP_VERSION__: JSON.stringify(version) },
});
