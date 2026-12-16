// Renders the logo to extension icon sizes: `pnpm icons` (optional arg: output dir)
// 16/32 px use the single "OTP" padlock (branding/logo-small.svg) so it stays readable in the toolbar;
// 48 px+ use the three O·T·P padlocks (branding/logo.svg).
// Letters are outlined paths: edit branding/*.source.svg (real <text>), then run
//   node scripts/outline-text.mjs branding/logo.source.svg branding/logo.svg   (same for logo-small)
import sharp from 'sharp';
import { mkdir, readFile, copyFile } from 'node:fs/promises';

const root = new URL('..', import.meta.url).pathname;
const out = process.argv[2] ?? `${root}public/icon`;
await mkdir(out, { recursive: true });
const big = await readFile(`${root}branding/logo.svg`);
const small = await readFile(`${root}branding/logo-small.svg`);

for (const size of [16, 32, 48, 96, 128]) {
  const svg = size <= 32 ? small : big;
  await sharp(svg, { density: 72 * (size / 128) * 8 }).resize(size, size).png().toFile(`${out}/${size}.png`);
}
if (!process.argv[2]) {
  await copyFile(`${root}branding/logo.svg`, `${root}public/logo.svg`);
  await copyFile(`${root}branding/logo-small.svg`, `${root}public/logo-small.svg`);
}
console.log(`icons written to ${out}`);
