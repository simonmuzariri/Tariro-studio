#!/usr/bin/env node
/**
 * Pictures of the workbench's own parts (LED, resistor, sensors, the robot cars…) for the parts list,
 * made from the bench's real 3D models so the picture is what lands on the bench. Each part is added
 * from the parts list of the web app, then drawn on its own (`__tariroBench.thumbnail`) and saved as
 * workbench-parts/catalogue/thumbs/builtin-<kind>.png.
 *
 * Needs the web app's dev server: npx vite --config packages/app/vite.web.config.ts --port 5199
 * Run:  CHROME=/usr/bin/google-chrome node scripts/workbench-builtin-thumbs.mjs [http://localhost:5199/]
 * (ONLY=led,battery makes just those; ONLY=breadboard the two breadboards.)
 */
/* global localStorage, document, HTMLElement -- used in code that runs in the page */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const THUMBS = join(ROOT, 'workbench-parts/catalogue/thumbs');
const URL = process.argv[2] ?? 'http://localhost:5199/';
/** The parts list's buttons (data-testid after "bench-add-") and the picture each one makes. */
const PARTS = [
  'led', 'resistor', 'button', 'switch', 'potentiometer', 'buzzer', 'rgb-led', 'traffic-light', 'lcd', 'battery',
  'ldr', 'ir-obstacle', 'ultrasonic', 'speed-sensor', 'soil-moisture', 'colour-sensor', 'dc-motor', 'servo', 'water-pump',
];
const CARS = [['chassis', 'chassis'], ['4wd', 'chassis-4wd'], ['sensor-car', 'chassis-sensors']];
/** The kits that stand on the table. */
const KITS = ['servo-arm', 'pca9685', 'battery-pack', 'block'].map((k) => [`kit-${k}`, `kit-${k}`]);

mkdirSync(THUMBS, { recursive: true });
const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
page.on('pageerror', (e) => console.error('page error:', e.message));

/** A fresh bench: the app with an empty project, on the Workbench tab. */
async function freshBench() {
  await page.goto(URL);
  await page.evaluate(() => localStorage.clear());
  await page.goto(URL);
  await page.getByRole('button', { name: /^Blocks/ }).first().click({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Workbench', exact: true }).click();
  await page.waitForFunction(() => !!globalThis.__tariroBench, null, { timeout: 30_000 });
  // A new project's bench may start empty: parts in the breadboard need one.
  if ((await page.getByTestId('bench-breadboard-half').getAttribute('aria-pressed')) !== 'true') await page.getByTestId('bench-breadboard-half').click();
}

/** Add a part with its parts-list button; returns the new part's id (or kit id). */
async function add(testId) {
  const before = await page.evaluate(() => {
    const l = globalThis.__tariroBench.layout();
    return [...(l?.parts ?? []).map((p) => p.id), ...(l?.fixtures ?? []).map((f) => f.id)];
  });
  await page.getByTestId(`bench-add-${testId}`).click();
  await page.waitForTimeout(400);
  return page.evaluate((known) => {
    const l = globalThis.__tariroBench.layout();
    const all = [...(l?.parts ?? []), ...(l?.fixtures ?? [])];
    return all.find((p) => !known.includes(p.id) && p.kind !== 'dc-motor')?.id ?? all.find((p) => !known.includes(p.id))?.id;
  }, before);
}

async function shoot(id, file) {
  // Models load in the background: wait until the picture stops changing.
  let last = '';
  for (let i = 0; i < 30; i++) {
    await page.waitForTimeout(500);
    const url = await page.evaluate((x) => globalThis.__tariroBench.thumbnail(x, 256), id);
    if (url && url === last) break;
    last = url ?? '';
  }
  if (!last) throw new Error(`No picture for ${file}`);
  writeFileSync(join(THUMBS, file), Buffer.from(last.split(',')[1], 'base64'));
  console.log(file);
}

await freshBench();
// ONLY=led,battery makes just those pictures.
const only = process.env.ONLY?.split(',');
for (const [testId, file] of [...PARTS.map((k) => [k, k]), ...CARS, ...KITS].filter(([t]) => !only || only.includes(t))) {
  const id = await add(testId);
  if (!id) throw new Error(`Adding ${testId} put nothing on the bench`);
  await shoot(id, `builtin-${file}.png`);
  // Take it off again (it is selected), so the next one has the bench to itself.
  await page.locator('.bench-view').click({ position: { x: 5, y: 5 }, trial: true }).catch(() => undefined);
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : undefined));
  await page.keyboard.press('Delete');
  await page.waitForTimeout(300);
  const left = await page.evaluate(() => {
    const l = globalThis.__tariroBench.layout();
    return (l?.parts ?? []).filter((p) => p.kind !== 'dc-motor').length + (l?.fixtures ?? []).length;
  });
  if (left) throw new Error(`${testId} was not taken off the bench`);
}
// The breadboards, each size on its own (nothing on it).
if (!only || only.includes('breadboard')) {
  for (const size of ['half', 'full']) {
    if ((await page.getByTestId(`bench-breadboard-${size}`).getAttribute('aria-pressed')) !== 'true') await page.getByTestId(`bench-breadboard-${size}`).click();
    await page.waitForTimeout(800);
    await shoot('breadboard', `builtin-breadboard-${size}.png`);
  }
}
await browser.close();
