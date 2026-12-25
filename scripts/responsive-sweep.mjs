/* global document, window, innerWidth, innerHeight, getComputedStyle -- used inside page.evaluate, which runs in the page */
// Every screen of the web/Android app at the sizes of real devices: nothing may overflow the page, no
// control may be cut off where it cannot be scrolled to, and touch controls must be big enough to press.
//
//   npm run build:web -w @tariro-studio/app && node scripts/responsive-sweep.mjs <folder> [device,device] [screen,screen]
//
// GL=1 draws with the graphics card: quicker, where there is one.
// The PCB editors need the desktop's PCB engine, so they are shown with a stand-in for it (a generated board).
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { Buffer } from 'node:buffer';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { generateKicadProject, gerberFiles, templateDesign } from '../packages/core/dist/index.js';

const OUT = resolve(process.argv[2] ?? 'responsive-shots');
const only = (i) => (process.argv[i] ? new Set(process.argv[i].split(',')) : null);
const onlyDevices = only(3);
const onlyScreens = only(4);
mkdirSync(OUT, { recursive: true });
const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', 'packages', 'app', 'out', 'web');

const DEVICES = {
  'phone-small': [320, 568, true],
  phone: [360, 740, true],
  'phone-large': [430, 932, true],
  'phone-sideways': [740, 360, true],
  'tablet-upright': [800, 1280, true],
  'tablet-sideways': [1024, 768, true],
  'tablet-large': [1280, 800, true],
  laptop: [1366, 768, false],
  desktop: [1920, 1080, false],
};

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.wasm': 'application/wasm', '.woff2': 'font/woff2' };
const server = createServer((q, r) => {
  const f = join(WEB, decodeURIComponent(new URL(q.url, 'http://x').pathname));
  const file = existsSync(f) && statSync(f).isDirectory() ? join(f, 'index.html') : f;
  if (!file.startsWith(WEB) || !existsSync(file)) return r.writeHead(404).end();
  r.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const URL_ = `http://127.0.0.1:${server.address().port}/`;

const files = generateKicadProject(templateDesign('esp32-starter', 'Sweep')).files;
const fileOf = (ext) => files[Object.keys(files).find((f) => f.endsWith(ext))];
const pcb = { board: fileOf('.kicad_pcb'), sch: fileOf('.kicad_sch') };

/** What the Gerber viewer is given to open. */
const gerbers = Object.entries(gerberFiles(pcb.board, 'Sweep', { edgeClearance: 0.5, clearance: 0.2 }, '2026-01-01T00:00:00Z').files).map(([name, text]) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(text) }));

const launch = () => chromium.launch({ executablePath: '/usr/bin/google-chrome', args: process.env.GL ? ['--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

const mockPcb = ({ board, sch }) => {
  const project = { id: 'sweep', name: 'Sweep', folder: '', path: '/Sweep', modifiedAt: new Date().toISOString(), hasSchematic: true, hasBoard: true, external: false };
  const p = window.studio.pcb;
  const status = { found: true, version: '10.0.9', major: 10, location: 'x', editors: true, libraries: { symbols: 'x', footprints: 'x', models: 'x' }, root: '/' };
  Object.assign(p, {
    status: async () => status,
    list: async () => ({ root: '/', folders: [], projects: [project] }),
    recent: async () => [project],
    open: async () => project,
    files: async () => [],
    snapshots: async () => [],
    boardRead: async () => ({ text: board, file: 'Sweep.kicad_pcb', project: 'Sweep' }),
    boardWrite: async () => ({ ok: true }),
    schematicRead: async () => ({ text: sch, file: 'Sweep.kicad_sch', project: 'Sweep' }),
    schematicWrite: async () => ({ ok: true }),
  });
};

const openPcb = async (page) => page.getByTestId('start-pcb').click();
const pcbProject = async (page) => {
  await page.evaluate(mockPcb, pcb);
  await openPcb(page);
  await page.getByTestId('pcb-panel').waitFor();
  if (!(await page.locator('.pcb-side').isVisible())) await page.getByTestId('pcb-rail-projects').click();
  await page.locator('.pcb-side').getByText('Sweep', { exact: true }).click();
};
const more = async (page) => {
  const m = page.getByTestId('phone-more');
  if (await m.isVisible()) await m.click();
};
const blocks = async (page) => {
  await page.getByTestId('start-blocks').click();
  await page.waitForTimeout(800);
};
const tool = (id) => async (page) => {
  await blocks(page);
  await more(page);
  await page.getByTestId(id).click();
};
const SCREENS = {
  start: async () => {},
  blocks,
  menu: async (page) => {
    await blocks(page);
    await more(page);
  },
  bench: tool('bench-toggle'),
  'part-creator': async (page) => {
    await tool('bench-toggle')(page);
    await page.waitForTimeout(2500);
    // On a narrow bench the parts list is folded away: its button opens it.
    if (!(await page.getByTestId('bench-part-creator').isVisible())) await page.locator('.bench-reopen.left').click();
    await page.getByTestId('bench-part-creator').click();
  },
  vision: tool('vision-toggle'),
  'teach-ai': tool('ml-toggle'),
  learn: tool('learn-toggle'),
  stage: async (page) => page.getByTestId('start-stage').click(),
  cpp: async (page) => page.getByTestId('start-cpp').click(),
  python: async (page) => page.getByTestId('start-python').click(),
  drone: async (page) => page.getByTestId('start-drone').click(),
  'pcb-start': openPcb,
  'pcb-assistant': async (page) => {
    await openPcb(page);
    await page.getByTestId('pcb-tab-assistant').click();
  },
  ...Object.fromEntries(
    ['track', 'impedance', 'resistor', 'units'].map((s) => [
      `calc-${s}`,
      async (page) => {
        await openPcb(page);
        await page.getByTestId('pcb-tab-calc').click();
        await page.getByTestId(`calc-${s}`).click();
      },
    ]),
  ),
  'pcb-project': pcbProject,
  'pcb-schematic': async (page) => {
    await pcbProject(page);
    await page.getByTestId('pcb-tab-schematic').click();
  },
  ...Object.fromEntries(
    ['props', 'layers', 'nets', 'checks', 'board'].map((s) => [
      `board-${s}`,
      async (page) => {
        await pcbProject(page);
        await page.getByTestId('pcb-tab-board').click();
        await page.getByTestId('brd-canvas').waitFor();
        // Small screens start with the details folded away.
        if (!(await page.getByTestId('brd-inspector').isVisible())) await page.getByTestId('brd-details').click();
        await page.getByTestId(`brd-panel-${s}`).click();
      },
    ]),
  ),
  'board-3d-window': async (page) => {
    await pcbProject(page);
    await page.getByTestId('pcb-tab-board').click();
    await page.getByTestId('brd-3d').click();
    await page.getByTestId('pcb-window-3d').waitFor();
  },
  'pcb-gerbers': async (page) => {
    await pcbProject(page);
    await page.getByTestId('pcb-tab-export').click();
    await page.getByTestId('pcb-gerber-any').click();
    await page.getByTestId('pcb-gerber-open').setInputFiles(gerbers);
    await page.locator('.gbv-layers').waitFor();
  },
  'board-route': async (page) => {
    await pcbProject(page);
    await page.getByTestId('pcb-tab-board').click();
    await page.getByTestId('brd-tool-route').click();
  },
};

const measure = (touch) => {
  const cut = [];
  const small = [];
  const name = (e) => e.dataset.testid || e.getAttribute('aria-label') || (e.textContent || e.className || e.tagName).toString().trim().slice(0, 40);
  const dialogs = [...document.querySelectorAll('[aria-modal="true"]')].filter((d) => d.getBoundingClientRect().width);
  const scope = dialogs[dialogs.length - 1] ?? document;
  for (const e of scope.querySelectorAll('button, input, select, textarea, a[href], canvas')) {
    const r = e.getBoundingClientRect();
    const cs = getComputedStyle(e);
    if (!r.width || !r.height || cs.visibility === 'hidden' || cs.opacity === '0' || e.closest('.blocklyWidgetDiv, .blocklyDropDownDiv, .blocklySvg, [aria-hidden="true"]')) continue;
    if (e.type === 'file' || r.width < 3) continue;
    let box = { l: 0, t: 0, r: innerWidth, b: innerHeight };
    let sx = false;
    let sy = false;
    const lim = [];
    for (let a = e.parentElement; a && cs.position !== 'fixed'; a = a.parentElement) {
      const s = getComputedStyle(a);
      const q = a.getBoundingClientRect();
      if (!sx && /auto|scroll/.test(s.overflowX) && a.scrollWidth > a.clientWidth + 1) sx = true;
      if (!sy && /auto|scroll/.test(s.overflowY) && a.scrollHeight > a.clientHeight + 1) sy = true;
      if (!sx && /hidden|clip/.test(s.overflowX)) lim.push(['x', q]);
      if (!sy && /hidden|clip/.test(s.overflowY)) lim.push(['y', q]);
      if (s.position === 'fixed') break;
    }
    for (const [ax, q] of lim) {
      if (ax === 'x') box = { ...box, l: Math.max(box.l, q.left), r: Math.min(box.r, q.right) };
      else box = { ...box, t: Math.max(box.t, q.top), b: Math.min(box.b, q.bottom) };
    }
    const dx = sx ? 0 : Math.max(box.l - r.left, r.right - box.r);
    const dy = sy ? 0 : Math.max(box.t - r.top, r.bottom - box.b);
    if (dx > 2 || dy > 2) cut.push(`${name(e)} (${dx > 2 ? `${Math.round(dx)}px across` : ''}${dy > 2 ? ` ${Math.round(dy)}px down` : ''})`);
    if (touch && e.tagName === 'BUTTON' && Math.min(r.width, r.height) < 28) small.push(`${name(e)} ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  const canvases = [...document.querySelectorAll('.brd-canvas, .sch-canvas')].map((c) => c.getBoundingClientRect()).filter((r) => r.width);
  for (const c of canvases) if (c.width < 200 || Math.min(c.bottom, innerHeight) - Math.max(c.top, 0) < 140) cut.push(`drawing area only ${Math.round(c.width)}x${Math.round(Math.min(c.bottom, innerHeight) - Math.max(c.top, 0))} on screen`);
  return { page: [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight], cut: [...new Set(cut)], small: [...new Set(small)] };
};

let bad = 0;
for (const [dev, [width, height, touch]] of Object.entries(DEVICES)) {
  if (onlyDevices && !onlyDevices.has(dev)) continue;
  const browser = await launch(); // a fresh one each: software 3D uses a lot of memory
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch, deviceScaleFactor: 1 });
  for (const [scr, go] of Object.entries(SCREENS)) {
    if (onlyScreens && !onlyScreens.has(scr)) continue;
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
    page.on('dialog', (d) => void d.accept());
    try {
      await page.goto(URL_);
      await page.getByTestId('start-screen').waitFor({ timeout: 60000 });
      await go(page);
      await page.waitForTimeout(scr === 'bench' || scr === 'drone' || scr === 'part-creator' ? 3500 : 900);
      const m = await page.evaluate(measure, touch);
      await page.screenshot({ path: join(OUT, `${scr}__${dev}.png`), animations: 'disabled', timeout: 90000 });
      const problems = [...(m.page[0] > 1 ? [`page ${m.page[0]}px too wide`] : []), ...(m.page[1] > 1 ? [`page ${m.page[1]}px too tall`] : []), ...m.cut, ...errors];
      if (problems.length || m.small.length) console.log(`${problems.length ? 'BAD ' : 'small'} ${dev} ${scr}: ${problems.slice(0, 8).join(' | ')}${problems.length > 8 ? ` +${problems.length - 8}` : ''}${m.small.length ? ` || SMALL ${m.small.length}: ${m.small.slice(0, 4).join(', ')}` : ''}`);
      if (problems.length) bad++;
    } catch (e) {
      bad++;
      console.log(`FAIL ${dev} ${scr}: ${e.message.split('\n')[0]}`);
      await page.screenshot({ path: join(OUT, `${scr}__${dev}_FAIL.png`) }).catch(() => {});
    }
    await page.close();
  }
  await browser.close();
  console.log(`-- ${dev} done`);
}
server.close();
console.log(bad ? `${bad} screens with problems` : 'every screen fits');
process.exitCode = bad ? 1 : 0;
