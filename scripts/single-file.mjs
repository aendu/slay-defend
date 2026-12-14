// Turns the Vite build in dist/ into one self-contained HTML file: dist/slay-defend.html (also copied to docs/index.html for GitHub Pages).
// The JS and CSS are inlined, so the file runs offline when opened on a phone.
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dist = 'dist';
let html = readFileSync(join(dist, 'index.html'), 'utf8');

html = html.replace(/<script type="module" crossorigin src="\.\/([^"]+)"><\/script>/, (_, src) => {
  const js = readFileSync(join(dist, src), 'utf8').replace(/<\/script/gi, '<\\/script');
  return `<script type="module">\n${js}\n</script>`;
});
html = html.replace(/<link rel="stylesheet" crossorigin href="\.\/([^"]+)">/, (_, href) => {
  const css = readFileSync(join(dist, href), 'utf8');
  return `<style>\n${css}\n</style>`;
});

if (/src="\.\/assets|href="\.\/assets/.test(html)) throw new Error('Some assets were not inlined');
writeFileSync(join(dist, 'slay-defend.html'), html);
// docs/index.html is what GitHub Pages serves.
mkdirSync('docs', { recursive: true });
writeFileSync(join('docs', 'index.html'), html);
// Files from public/ (manifest, icons, service worker) make the page installable as an app;
// public/tutorial/ holds the How to play videos.
for (const f of readdirSync('public')) cpSync(join(dist, f), join('docs', f), { recursive: true });
// Installed apps compare this with their own version to see that an update is out.
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
writeFileSync(join('docs', 'version.json'), JSON.stringify({ version }) + '\n');
console.log(`dist/slay-defend.html and docs/index.html (${(html.length / 1024).toFixed(1)} kB)`);
