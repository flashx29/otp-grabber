// Converts <text> elements in an SVG to <path> outlines (Arial Black), so the logo
// renders identically everywhere. Usage: node scripts/outline-text.mjs in.svg out.svg
import opentype from 'opentype.js';
import { readFile, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';

const [input, output] = process.argv.slice(2);
const font = opentype.parse(readFileSync('/System/Library/Fonts/Supplemental/Arial Black.ttf').buffer);
const svg = await readFile(input, 'utf8');
const out = svg.replace(/<text([^>]*)>([^<]*)<\/text>/g, (_, attrs, str) => {
  if (!str) return '';
  const get = (n) => new RegExp(`${n}="([^"]*)"`).exec(attrs)?.[1];
  const x = Number(get('x')), y = Number(get('y')), size = Number(get('font-size'));
  const fill = get('fill') ?? '#000';
  const width = font.getAdvanceWidth(str, size);
  const path = font.getPath(str, x - width / 2, y, size);
  return `<path d="${path.toPathData(2)}" fill="${fill}"/>`;
});
await writeFile(output, out);
console.log(`${input} -> ${output}`);
