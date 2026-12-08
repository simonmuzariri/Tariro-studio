/* global document, window, innerWidth, innerHeight -- used inside page.evaluate, which runs in the app’s window */
// Phase 10: a pass over every environment of the built desktop app (Electron), as a learner meets them.
// For each: it opens, nothing overflows the window, no page or console errors; a screenshot.
//
//   npm run build && node scripts/phase10-tour.mjs <screenshot folder>
//
// It runs the built app (packages/app/out) in the development Electron. The packaged app cannot be
// driven this way: its fuses refuse the inspector Playwright attaches through (as they should).
import { _electron as electron } from 'playwright-core';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const OUT = resolve(process.argv[2] ?? 'phase10-shots');
mkdirSync(OUT, { recursive: true });
const appDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'packages', 'app');
const exe = process.argv[3]; // optional: another Electron executable
const profile = mkdtempSync(join(tmpdir(), 'tariro-tour-'));
const app = exe
  ? await electron.launch({ executablePath: exe, args: [`--user-data-dir=${profile}`, '--disable-gpu-vsync'], env: { ...process.env, TARIRO_SERIAL_MOCK: '1' } })
  : await electron.launch({ args: [appDir, `--user-data-dir=${profile}`, '--disable-gpu-vsync'], env: { ...process.env, TARIRO_SERIAL_MOCK: '1' } });
const page = await app.firstWindow();
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1366, 768));
const errors = [];
// The app's own confirmations ("leave without saving?", "discard?") are answered yes, as a learner moving on would.
page.on('dialog', (d) => void d.accept());
page.on('pageerror', (e) => errors.push(`pageerror ${String(e).slice(0, 160)}`));
page.on('console', (m) => m.type() === 'error' && errors.push(`console ${m.text().slice(0, 160)}`));
const results = [];
const check = async (name, extra = {}) => {
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: innerWidth, sh: document.documentElement.scrollHeight, vh: innerHeight, title: document.title }));
  const shotPath = `${OUT}/PHASE10_${name}.png`;
  await page.screenshot({ path: shotPath, timeout: 240000, animations: 'disabled' });
  const errs = errors.splice(0);
  results.push({ name, fits: r.sw <= r.vw && r.sh <= r.vh, ...r, errors: errs, ...extra });
  console.log(name, JSON.stringify({ fits: r.sw <= r.vw && r.sh <= r.vh, w: `${r.sw}/${r.vw}`, h: `${r.sh}/${r.vh}`, errors: errs, ...extra }));
};
const step = async (name, fn, extra) => {
  try {
    await fn();
    await check(name, typeof extra === 'function' ? await extra() : extra);
  } catch (e) {
    console.log(name, 'FAIL', e.message.split('\n')[0]);
    results.push({ name, fail: e.message.split('\n')[0] });
    await page.screenshot({ path: `${OUT}/PHASE10_${name}_fail.png`, timeout: 240000, animations: 'disabled' }).catch(() => {});
  }
};
const home = async () => {
  if (!(await page.getByTestId('start-screen').isVisible().catch(() => false))) await page.getByTestId('home-button').click();
  await page.getByTestId('start-screen').waitFor({ timeout: 15000 });
};
const tid = (id) => page.getByTestId(id);

await tid('start-screen').waitFor({ timeout: 60000 });
await step('01_start', async () => {});
await step('02_blocks_upload', async () => {
  await tid('start-blocks').click();
  await tid('mode-upload').click();
}, async () => ({ upload: await tid('upload').count(), phoneUpload: await tid('phone-upload').isVisible() }));
await step('03_workbench', async () => {
  await tid('bench-toggle').click();
  await tid('bench-canvas').waitFor({ timeout: 30000 });
});
await step('04_part_creator', async () => {
  await tid('bench-part-creator').click();
  await tid('pc-template-sensor-housing').click();
  await tid('pc-new').click();
  await tid('pc-canvas').waitFor({ timeout: 30000 });
});
await step('05_shared_library', async () => {
  await tid('pc-back').click();
  await tid('pc-where-shared').click();
  await tid('shared-library').waitFor();
});
await step('06_vision', async () => {
  await tid('pc-close').click();
  await tid('bench-toggle').click();
  await tid('vision-toggle').click();
  await page.waitForTimeout(2000);
});
await step('07_ml', async () => {
  await tid('vision-close').click();
  await tid('ml-toggle').click();
});
await step('08_learn', async () => {
  await tid('ml-close').click();
  await tid('learn-toggle').click();
});
await step('09_stage', async () => {
  await tid('learn-toggle').click();
  await home();
  await tid('start-stage').click();
  await tid('cs-stage').waitFor({ timeout: 30000 });
});
await step('10_cpp', async () => {
  await home();
  await tid('start-cpp').click();
  await page.waitForTimeout(1500);
  await tid('confirm-discard').click().catch(() => {});
});
await step('11_python', async () => {
  await home();
  await tid('start-python').click();
  await tid('confirm-discard').click().catch(() => {});
});
await step('12_drones', async () => {
  await home();
  await tid('start-drone').click();
  await tid('confirm-discard').click().catch(() => {});
  await tid('drone-studio').waitFor({ timeout: 30000 });
});
await step('13_drone_flies', async () => {
  await tid('drone-fly').click();
  await page.waitForTimeout(6000);
}, async () => ({ drone: await page.evaluate(() => { const s = window.__tariroDrone?.state(); return s && { z: Math.round(s.z), phase: s.phase }; }) }));
// What the renderer can reach: only the contract's bridge, no Node.
const exposure = await page.evaluate(() => ({ require: typeof window.require, process: typeof window.process, studio: Object.keys(window.studio ?? {}).sort() }));
console.log('renderer exposure', JSON.stringify(exposure));
await app.close();
rmSync(profile, { recursive: true, force: true });
console.log('SUMMARY', JSON.stringify({ steps: results.length, failed: results.filter((r) => r.fail).length, overflow: results.filter((r) => r.fits === false).map((r) => r.name), withErrors: results.filter((r) => r.errors?.length).map((r) => r.name) }));
