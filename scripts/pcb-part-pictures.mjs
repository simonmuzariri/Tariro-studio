#!/usr/bin/env node
/**
 * The pictures of the PCB Designer's part list, made from the same 3D bodies the board shows
 * (packages/app/src/renderer/src/pcb/partBodies.ts) and saved with the app, so the list opens at once
 * on any computer: packages/app/src/renderer/src/assets/pcb/parts/<part>.webp.
 *
 * Needs the web app's dev server: npx vite --config packages/app/vite.web.config.ts --port 5199
 * Run:  CHROME=/usr/bin/google-chrome node scripts/pcb-part-pictures.mjs [http://localhost:5199/]
 * (ONLY=led,resistor makes just those.) Run it again after changing a body or adding a part.
 */
/* global document, Image -- used in code that runs in the page */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'packages/app/src/renderer/src/assets/pcb/parts');
const URL = process.argv[2] ?? 'http://localhost:5199/';
const only = process.env.ONLY?.split(',') ?? null;
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.error('page error:', e.message));
await page.goto(new globalThis.URL('@vite/client', URL).href);
const ids = await page.evaluate(async (root) => {
  const core = await import(`/@fs${root}/packages/core/src/index.ts`);
  const { openStudio } = await import(`/@fs${root}/packages/app/src/renderer/src/pcb/partStudio.ts`);
  const studio = openStudio();
  const parts = core.pickerParts(true);
  globalThis.shoot = async (id) => {
    const p = parts.find((x) => x.id === id);
    const image = new Image();
    image.src = globalThis.URL.createObjectURL(await studio.angled(core.partLook(p.footprint, { value: p.value })));
    await image.decode();
    const c = document.createElement('canvas');
    c.width = c.height = image.width;
    c.getContext('2d').drawImage(image, 0, 0);
    return c.toDataURL('image/webp', 0.9);
  };
  return parts.map((p) => p.id);
}, ROOT);
for (const id of ids.filter((x) => !only || only.includes(x))) {
  const url = await page.evaluate((x) => globalThis.shoot(x), id);
  writeFileSync(join(OUT, `${id}.webp`), Buffer.from(url.split(',')[1], 'base64'));
  console.log(id);
}
await browser.close();
