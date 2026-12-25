/* global document, localStorage -- used inside page.evaluate, which runs in the page */
/**
 * From a layout to the files a manufacturer needs, online, in a real browser against a running server:
 *   node scripts/online-pcb-make.mjs <address> <session token file> <folder for pictures> [phone]
 * It routes a starter board, fills its zones, follows it in the 3D window (floating, and out in a window
 * of its own), opens the 3D view, makes the manufacturing package, reads the files back and looks at
 * them in the Gerber viewer. Give it a real graphics card (GL=1) for the 3D pictures.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { chromium } from 'playwright';
import { readDrill, readGerber } from '../packages/core/dist/index.js';

const [base, tokenFile, out, size] = process.argv.slice(2);
const phone = size === 'phone';
const token = readFileSync(tokenFile, 'utf8').trim();
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: process.env.GL ? ['--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist'] : [] });
const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, acceptDownloads: true } : { viewport: { width: 1440, height: 900 }, acceptDownloads: true });
await context.addInitScript((t) => localStorage.setItem('tariro.online.token', t), token);
const page = await context.newPage();
page.setDefaultTimeout(12_000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
let failed = 0;
const check = (what, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail === '' ? '' : ` (${detail})`}`);
};
const id = (t) => page.getByTestId(t);
const shot = (name) => page.screenshot({ path: join(out, `make-${phone ? 'phone-' : ''}${name}.png`) });
const status = (re) => page.waitForFunction((r) => new RegExp(r).test(document.querySelector('[data-testid="brd-status"]')?.textContent ?? ''), re, { timeout: 25_000 });
/** The board painted, in the page or in a window of its own. */
const painted = (p, within = '') => p.waitForSelector(`${within} [data-testid="pcb-3d-canvas"][data-ready]`, { timeout: 25_000 });

try {
  await page.goto(base);
  await page.getByRole('button', { name: /PCB Designer/ }).first().click();
  await page.getByText('Saved in your account').waitFor({ state: 'attached' });
  await id('pcb-new-name').fill(`Make ${Date.now() % 1_000_000}`);
  await id('pcb-template-led-indicator').click();
  await id('sch-editor').waitFor();
  await id('pcb-tab-board').click();
  await id('brd-canvas').waitFor();
  check('the layout opens on its layers', (await id('brd-look-layers').getAttribute('aria-pressed')) === 'true');
  await id('brd-autoroute').click();
  await status('Routed');
  await id('brd-fill').click();
  await status('Zones filled');
  await shot('1-filled');

  await id('brd-3d').click();
  await painted(page, '[data-testid="pcb-window-3d"]');
  await page.waitForTimeout(500);
  await shot('2-3d-window');
  if (!phone) {
    const box = await id('pcb-window-3d').boundingBox();
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 100, box.y - 60, { steps: 4 });
    await page.mouse.up();
    const moved = await id('pcb-window-3d').boundingBox();
    check('the 3D window moves by its title', Math.round(box.x - moved.x) === 140 && Math.round(box.y - moved.y) === 80);
    const [other] = await Promise.all([page.waitForEvent('popup'), id('pcb-win-out').click()]);
    await painted(other);
    await other.waitForTimeout(500);
    await other.screenshot({ path: join(out, 'make-3-own-window.png') });
    check('the layout is clear while the 3D board has its own window', (await id('pcb-window-3d').count()) === 0);
    await other.getByTestId('pcb-win-back').click();
    await id('pcb-window-3d').waitFor();
    check('its own window closes when it is put back', other.isClosed());
  }
  await id('pcb-win-close').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="brd-save"]')?.textContent === 'Saved', undefined, { timeout: 15_000 });

  await id('pcb-tab-3d').click();
  await painted(page);
  await page.waitForTimeout(500);
  check('the 3D view shows the board', true);
  await shot('4-3d-view');

  await id('pcb-tab-export').click();
  await id('pcb-wizard-run').click();
  await id('pcb-readiness').waitFor({ timeout: 25_000 });
  check('the board is ready to be made', await id('pcb-ready-yes').isVisible(), (await id('pcb-readiness').innerText()).split('\n').slice(0, 1).join());
  await shot('5-package');
  const download = async (button) => {
    const [d] = await Promise.all([page.waitForEvent('download'), id(button).click()]);
    const file = join(out, d.suggestedFilename());
    await d.saveAs(file);
    return unzipSync(new Uint8Array(readFileSync(file)));
  };
  const files = await download('pcb-package-download');
  const names = Object.keys(files);
  const text = (end) => strFromU8(files[names.find((n) => n.endsWith(end))] ?? new Uint8Array());
  const gerbers = names.filter((n) => n.endsWith('.gbr')).map((n) => ({ n, g: readGerber(strFromU8(files[n])) }));
  check('nine Gerber layers that read back', gerbers.length === 9 && gerbers.every((x) => x.g.fileFunction && !x.g.problems.length), gerbers.map((x) => x.g.shapes.length).join(' '));
  check('copper on both sides', ['F_Cu.gbr', 'B_Cu.gbr'].every((e) => readGerber(text(e)).shapes.length > 0));
  check('holes in the drill file', readDrill(text('-PTH.drl')).hits.length >= 6, `${readDrill(text('-PTH.drl')).hits.length}`);
  check('parts list, positions and the readiness report', ['-bom.csv', '-positions.csv', 'READINESS-REPORT.txt'].every((e) => text(e).length > 20));
  for (const kind of ['gerbers', 'drill', 'fabrication', 'svg']) check(`${kind} downloads`, Object.keys(await download(`pcb-export-${kind}`)).length > 0);

  await id('pcb-package-look').click();
  await page.waitForSelector('[data-testid="pcb-gerber-canvas"][data-ready]');
  await page.waitForTimeout(300);
  await shot('6-gerbers');
  await page.getByRole('button', { name: 'From below' }).click();
  await page.waitForTimeout(300);
  await shot('7-gerbers-below');
  await page.keyboard.press('Escape');
  check('Escape closes the viewer and not the designer', (await id('pcb-gerber-viewer').count()) === 0 && (await id('pcb-panel').isVisible()));
} catch (e) {
  failed++;
  console.log('STOPPED:', e.message.split('\n').slice(0, 6).join('\n'));
  await shot('stopped').catch(() => {});
}
console.log('page errors:', errors.length ? [...new Set(errors)].slice(0, 8) : 'none');
await browser.close();
process.exitCode = failed ? 1 : 0;
