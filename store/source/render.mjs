// Renders store images from the HTML in this folder.
// Usage: node source/render.mjs [only-name ...]   (run from store/, after setting up .tooling — see README)
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const store = path.resolve(here, '..');
const tooling = path.join(store, '.tooling');
const ext = process.env.OTPG_EXT || path.join(tooling, 'ext');
const require = createRequire(path.join(tooling, 'package.json'));
const { chromium } = require('playwright');
const PORT = +(process.env.PORT || 8765);

const JOBS = [
  ['screenshot-1', 1280, 800],
  ['screenshot-2', 1280, 800],
  ['screenshot-3', 1280, 800],
  ['screenshot-4', 1280, 800],
  ['screenshot-5', 1280, 800],
  ['promo-small-440x280', 440, 280],
];

// Stage: copy this folder into the served extension dir and build mocked popup/suggest pages.
const stage = path.join(ext, '_store');
fs.rmSync(stage, { recursive: true, force: true });
fs.cpSync(here, stage, { recursive: true });
const mockTag = '<head>\n    <script src="/_store/mock/mock.js"></script>';
for (const f of ['popup', 'suggest']) {
  const html = fs.readFileSync(path.join(ext, f + '.html'), 'utf8').replace('<head>', mockTag);
  fs.writeFileSync(path.join(stage, 'mock', f + '.html'), html);
}

const server = spawn('python3', ['-I', '-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ext, stdio: 'ignore' });
const base = `http://127.0.0.1:${PORT}`;
try {
  for (let i = 0; i < 50; i++) { try { await fetch(base + '/'); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
  const browser = await chromium.launch();
  const only = process.argv.slice(2);
  for (const [name, w, h] of JOBS) {
    if (only.length && !only.includes(name)) continue;
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: 'light' });
    await page.goto(`${base}/_store/${name}.html`, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(800); // let Vue in iframes mount + settle
    await page.screenshot({ path: path.join(store, name + '.png'), clip: { x: 0, y: 0, width: w, height: h } });
    console.log('rendered', name + '.png', `${w}x${h}`);
    await page.close();
  }
  await browser.close();
} finally {
  server.kill();
  fs.rmSync(stage, { recursive: true, force: true });
}
