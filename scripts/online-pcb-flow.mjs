/* global document, window, localStorage -- used inside page.evaluate, which runs in the page */
/**
 * The PCB Designer online, end to end, in a real browser against a running Tariro server:
 *   node scripts/online-pcb-flow.mjs <address> <session token file> <folder for pictures>
 * It draws a small circuit, makes the board from it, routes it, checks it, reloads the page to see it
 * was all kept, edits it from two pages at once, and takes the project out and in again as a zip.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const [base, tokenFile, out] = process.argv.slice(2);
const token = readFileSync(tokenFile, 'utf8').trim();
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
await context.addInitScript((t) => localStorage.setItem('tariro.online.token', t), token);
/** Its own name each time, so it can run again on the same server. */
const NAME = `Blink ${Date.now() % 1_000_000}`;
let failed = 0;
const check = (what, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail === '' ? '' : ` (${detail})`}`);
};
const errors = [];
const openDesigner = async () => {
  const p = await context.newPage();
  p.setDefaultTimeout(8_000);
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  p.on('dialog', (d) => void d.accept());
  await p.goto(base);
  await p.getByRole('button', { name: /PCB Designer/ }).first().click();
  await p.getByTestId('pcb-panel').waitFor();
  await p.getByText('Saved in your account').waitFor();
  return p;
};
const id = (p, t) => p.getByTestId(t);
const shot = (p, name) => p.screenshot({ path: join(out, `${name}.png`) });
const saved = (p, t) => p.waitForFunction((x) => document.querySelector(`[data-testid="${x}"]`)?.textContent === 'Saved', t, { timeout: 20_000 });

try {
  const page = await openDesigner();
  await shot(page, '1-start');
  const words = await id(page, 'pcb-panel').innerText();
  check('no engine or other tool is named', !/KiCad|EasyEDA|not installed|Full editor/i.test(words));
  await id(page, 'pcb-new-name').fill(NAME);
  await id(page, 'pcb-template-blank').click();
  await id(page, 'sch-editor').waitFor();

  // Draw: a resistor, an LED and a two-pin header, in a loop.
  const place = async (starter, x, y, turned = false) => {
    await id(page, 'sch-tool-part').click();
    await id(page, `pcb-part-${starter}`).click();
    await page.waitForFunction(() => document.querySelector('.sch-armed'));
    const at = await page.evaluate(([a, b]) => window.__tariroSchematic.screenOf({ x: a, y: b }), [x, y]);
    await page.mouse.move(at.x, at.y);
    if (turned) await page.keyboard.press('r');
    await page.mouse.click(at.x, at.y);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  };
  const starters = await page.evaluate(() => 0).then(async () => {
    await id(page, 'sch-tool-part').click();
    return page.locator('.pcb-tiles [data-testid^="pcb-part-"]').evaluateAll((l) => l.map((e) => e.dataset.testid.slice(9)));
  });
  console.log('starters:', starters.join(' '));
  const pick = (re) => starters.find((s) => re.test(s));
  await place(pick(/^resistor|^r-|^res/), 101.6, 76.2, true);
  await place(pick(/^led/), 121.92, 76.2);
  // The header is found by typing what it is, and dragged onto the sheet.
  await page.keyboard.press('a');
  await page.keyboard.type('header');
  const header = pick(/header|conn/);
  await id(page, `pcb-part-${header}`).waitFor();
  const from = await id(page, `pcb-part-${header}`).boundingBox();
  const to = await page.evaluate(() => window.__tariroSchematic.screenOf({ x: 101.6, y: 101.6 }));
  await page.mouse.move(from.x + 40, from.y + 40);
  await page.mouse.down();
  await page.mouse.move(from.x + 80, from.y + 50, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.waitForTimeout(300);
  await shot(page, '2a-dragging');
  await page.mouse.up();
  await page.waitForFunction(() => window.__tariroSchematic.refs().some((r) => /^J|^P/.test(r)));
  await id(page, 'pcb-part-search').fill('');
  await id(page, 'pcb-part-search').blur();
  // Every panel folds away for the drawing, and comes back.
  const wide = () => id(page, 'sch-canvas').evaluate((e) => e.getBoundingClientRect().width);
  const before = await wide();
  await id(page, 'pcb-only').click();
  const alone = await wide();
  await id(page, 'pcb-only').click();
  check('the drawing takes the window when the panels are put away', alone > 1380 && (await wide()) === before, `${before} → ${alone} of 1440`);
  // Not the blank board's mounting holes.
  const refs = (await page.evaluate(() => window.__tariroSchematic.refs())).filter((r) => !r.startsWith('H'));
  check('three parts were placed', refs.length === 3, refs.join(' '));
  await shot(page, '2-schematic');

  const [R, D, J] = [refs.find((r) => r.startsWith('R')), refs.find((r) => r.startsWith('D')), refs.find((r) => /^J|^P/.test(r))];
  const pin = (ref, n) => page.evaluate(([r, k]) => window.__tariroSchematic.pin(r, k), [ref, n]);
  const wire = async (...points) => {
    await id(page, 'sch-tool-wire').click();
    for (const q of points) {
      const at = await page.evaluate((x) => window.__tariroSchematic.screenOf(x), q);
      await page.mouse.click(at.x, at.y);
    }
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
  };
  const [r1, r2] = [await pin(R, '1'), await pin(R, '2')];
  const [left, right] = r1.x < r2.x ? [r1, r2] : [r2, r1];
  const [k, anode, j1, j2] = [await pin(D, '1'), await pin(D, '2'), await pin(J, '1'), await pin(J, '2')];
  await wire(j1, { x: j1.x, y: left.y }, left);
  await wire(right, { x: right.x, y: right.y + 10.16 }, { x: anode.x, y: right.y + 10.16 }, anode);
  await wire(k, { x: k.x, y: 109.22 }, { x: j2.x - 5.08, y: 109.22 }, { x: j2.x - 5.08, y: j2.y }, j2);
  await saved(page, 'sch-save');
  check('the schematic saved by itself', true);
  await id(page, 'sch-erc').click();
  await id(page, 'sch-erc-results').waitFor();
  console.log('check:', (await id(page, 'sch-erc-results').innerText()).replace(/\n+/g, ' | ').slice(0, 300));
  await shot(page, '3-wired');

  // One press to the board.
  await id(page, 'sch-to-board').click();
  await id(page, 'brd-editor').waitFor();
  await page.waitForFunction(() => /part/.test(document.querySelector('[data-testid="brd-status"]')?.textContent ?? ''), undefined, { timeout: 20_000 });
  console.log('board:', await id(page, 'brd-status').innerText(), '|', (await id(page, 'brd-statusbar').innerText()).replace(/\n+/g, ' '));
  await shot(page, '4-board');
  check('the board has the three nets', /3 connections to route/.test(await id(page, 'brd-unrouted').innerText()));
  await id(page, 'brd-autoroute').click();
  await page.waitForFunction(() => /Routed/.test(document.querySelector('[data-testid="brd-status"]')?.textContent ?? ''), undefined, { timeout: 30_000 });
  check('every connection is routed', /Every connection routed/.test(await id(page, 'brd-unrouted').innerText()), await id(page, 'brd-status').innerText());
  await saved(page, 'brd-save');
  await shot(page, '5-routed');

  await id(page, 'pcb-tab-checks').click();
  await id(page, 'pcb-run-erc').click();
  await id(page, 'pcb-report-erc').waitFor();
  await id(page, 'pcb-run-drc').click();
  await id(page, 'pcb-report-drc').waitFor();
  await id(page, 'pcb-run-review').click();
  await id(page, 'pcb-review').waitFor();
  await shot(page, '6-checks');
  console.log('drc:', (await id(page, 'pcb-report-drc').innerText()).replace(/\n+/g, ' | ').slice(0, 300));

  // The libraries.
  if (!(await id(page, 'pcb-parts').isVisible())) await id(page, 'pcb-rail-parts').click();
  await id(page, 'pcb-parts-libraries').click();
  await id(page, 'pcb-part-search').fill('NE555');
  await page.locator('.pcb-libresults button').first().waitFor({ timeout: 25_000 });
  await page.locator('.pcb-libresults button').first().click();
  await page.locator('.pcb-libpreview img').waitFor();
  await shot(page, '7-library-symbol');
  // With the board open the same search finds footprints.
  await id(page, 'pcb-tab-board').click();
  await id(page, 'pcb-part-search').fill('DIP-8_W7.62mm');
  await page.locator('.pcb-libresults button').first().waitFor({ timeout: 25_000 });
  await id(page, 'pcb-lib-select').selectOption('Package_DIP');
  await page.locator('.pcb-libresults button', { hasText: /^DIP-8_W7.62mm / }).first().click();
  await page.locator('.pcb-libpreview img').waitFor();
  await shot(page, '8-library-footprint');
  await page.keyboard.press('Escape');

  for (const t of ['rules', 'export', 'overview', 'calc', 'assistant']) {
    await id(page, `pcb-tab-${t}`).click();
    await page.waitForTimeout(500);
    await shot(page, `9-${t}`);
  }
  await id(page, 'pcb-tab-export').click();
  const download = async (kind) => {
    const [d] = await Promise.all([page.waitForEvent('download'), id(page, `pcb-export-${kind}`).click()]);
    const file = join(out, d.suggestedFilename());
    await d.saveAs(file);
    return file;
  };
  console.log(readFileSync(await download('bom'), 'utf8'));
  console.log(readFileSync(await download('pos'), 'utf8'));
  const zip = await download('project-zip');

  // A phone, meanwhile.
  const onPhone = (async () => {
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await phone.addInitScript((t) => localStorage.setItem('tariro.online.token', t), token);
    const small = await phone.newPage();
    await small.goto(base);
    await small.waitForTimeout(3000);
    await shot(small, '13-phone-app');
    small.setDefaultTimeout(8_000);
    await small.getByRole('button', { name: /PCB Designer/ }).first().click();
    await small.getByText('Saved in your account').waitFor();
    await shot(small, '14-phone-start');
    await small.getByRole('button', { name: NAME }).first().click();
    for (const [t, ready] of [['schematic', 'sch-editor'], ['board', 'brd-canvas']]) {
      await id(small, `pcb-tab-${t}`).click();
      await id(small, ready).waitFor();
      await small.waitForTimeout(800);
      await shot(small, `15-phone-${t}`);
    }
  })();
  onPhone.catch(() => undefined); // Reported where it is awaited.

  // Two pages on one design.
  const other = await openDesigner();
  const openSchematic = async (p) => {
    if (!(await id(p, 'pcb-explorer').isVisible())) await id(p, 'pcb-rail-projects').click();
    await id(p, 'pcb-project').filter({ hasText: NAME }).first().click();
    await id(p, 'pcb-tab-schematic').click();
    await p.waitForFunction(() => window.__tariroSchematic?.refs().length >= 3);
  };
  await openSchematic(other);
  check('another page opens the same design', (await other.evaluate(() => window.__tariroSchematic.refs().length)) === 7);
  await openSchematic(page);
  const move = async (p, ref) => {
    const at = await p.evaluate((r) => window.__tariroSchematic.screenOf(window.__tariroSchematic.symbol(r).at), ref);
    await p.mouse.click(at.x, at.y);
    await p.keyboard.press('r');
  };
  const first = await page.evaluate((r) => window.__tariroSchematic.symbol(r).angle, R);
  await move(page, R);
  await saved(page, 'sch-save');
  check('a part was turned in the first page', (await page.evaluate((r) => window.__tariroSchematic.symbol(r).angle, R)) !== first);
  await move(other, D);
  await id(other, 'pcb-conflict').waitFor({ timeout: 20_000 });
  await shot(other, '10-conflict');
  await id(other, 'pcb-conflict-keep').click();
  await saved(other, 'sch-save');
  const angles = (p) => p.evaluate(([r, d]) => [window.__tariroSchematic.symbol(r).angle, window.__tariroSchematic.symbol(d).angle].join(), [R, D]);
  const mine = await angles(other);
  await id(other, 'pcb-rail-history').click();
  await other.locator('.pcb-snaps li').first().waitFor();
  await shot(other, '11-history');
  await other.locator('.pcb-snaps li button').first().click();
  await other.waitForFunction(([was, r, d]) => [window.__tariroSchematic.symbol(r).angle, window.__tariroSchematic.symbol(d).angle].join() !== was, [mine, R, D]);
  check('the version that was replaced comes back from History', (await angles(other)) === (await angles(page)), await angles(other));

  // Offline for a moment: nothing is lost.
  await context.setOffline(true);
  await move(other, D);
  const offline = await angles(other);
  await id(other, 'pcb-tab-calc').click();
  await other.waitForTimeout(1500);
  await context.setOffline(false);
  await id(other, 'pcb-tab-schematic').click();
  await other.waitForFunction(() => window.__tariroSchematic?.refs().length >= 3);
  check('work done offline is still there', (await angles(other)) === offline);
  await saved(other, 'sch-save');
  await other.close();

  // Out and in again.
  await page.reload();
  await page.getByRole('button', { name: /PCB Designer/ }).first().click();
  await id(page, 'pcb-import').waitFor();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), id(page, 'pcb-import').click()]);
  await chooser.setFiles(zip);
  await page.getByText(/^Imported/).waitFor();
  await id(page, 'pcb-tab-board').click();
  await id(page, 'brd-statusbar').waitFor();
  check('the imported copy has the routed board', /Every connection routed/.test(await id(page, 'brd-statusbar').innerText()));
  await shot(page, '12-imported');

  await onPhone;
} catch (e) {
  failed++;
  console.log('STOPPED:', e.message.split('\n').slice(0, 6).join('\n'));
  for (const [n, c] of browser.contexts().entries()) for (const [i, p] of c.pages().entries()) await p.screenshot({ path: join(out, `stopped-${n}-${i}.png`) }).catch(() => {});
}
console.log('page errors:', errors.length ? [...new Set(errors)].slice(0, 8) : 'none');
await browser.close();
process.exitCode = failed ? 1 : 0;
