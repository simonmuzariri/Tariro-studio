/**
 * The PCB Designer in the real app with the real KiCad (skipped when KiCad is not installed):
 * create a project from a template, see KiCad's drawings, run ERC/DRC, export fabrication files,
 * have the assistant design a board, and draw a schematic with the in-app editor's own tools.
 *
 * All in one file on purpose: the tests in a file run one after another, and two PCB engine jobs at
 * once (two app instances) stall each other in the Flatpak.
 */
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { buildView, connectivity, parseSchematic, sheetContext } from '@tariro-studio/core';
import { findKicad } from '../src/main/services/kicad';

const appDir = join(import.meta.dirname, '..');
const kicad = findKicad();
const shots = process.env['TARIRO_PCB_SHOTS'];

let app: ElectronApplication;
let page: Page;
let root: string;
let profile: string;

test.skip(!kicad || kicad.major < 8, 'KiCad 8 or later is not installed');
test.setTimeout(240_000);

test.beforeEach(async () => {
  // Under the home folder: a Flathub KiCad cannot see /tmp.
  const base = join(homedir(), '.cache');
  mkdirSync(base, { recursive: true });
  root = mkdtempSync(join(base, 'tariro-pcb-e2e-'));
  profile = mkdtempSync(join(base, 'tariro-pcb-e2e-profile-'));
  app = await electron.launch({ args: [appDir, `--user-data-dir=${profile}`, '--disable-gpu-vsync'], env: { ...process.env, TARIRO_PCB_ROOT: root, TARIRO_SERIAL_MOCK: '1' } as Record<string, string> });
  page = await app.firstWindow();
  await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
  // The start screen always opens first on a fresh profile; on a busy computer it can take a while.
  await page.getByTestId('start-pcb').waitFor({ timeout: 60_000 });
  if (shots) await page.screenshot({ path: join(shots, '0-home.png') });
  await page.getByTestId('start-pcb').click();
  // The panel's code loads on first open, which can take a while on a busy computer.
  await expect(page.getByTestId('pcb-panel')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('pcb-engine')).toContainText('PCB engine', { timeout: 60_000 });
});

test.afterEach(async () => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy())).catch(() => {});
  await app.close().catch(() => {});
  rmSync(root, { recursive: true, force: true });
  rmSync(profile, { recursive: true, force: true });
});

const shot = async (name: string) => {
  if (shots) await page.getByTestId('pcb-panel').screenshot({ path: join(shots, `${name}.png`) });
};

type Hook = {
  screenOf(p: { x: number; y: number }): { x: number; y: number } | null;
  pin(ref: string, n: string): { x: number; y: number } | null;
  refs(): string[];
  symbol(ref: string): { at: { x: number; y: number }; angle: number; mirror: string | null; value: string } | null;
  counts(): Record<string, number>;
  text(): string | null;
};
const hook = <T,>(f: (h: Hook) => T) => page.evaluate(`(${f.toString()})(window.__tariroSchematic)`) as Promise<T>;
/** A sheet point (mm) on screen. */
async function at(x: number, y: number) {
  const p = await page.evaluate(([x, y]) => (globalThis as unknown as { __tariroSchematic: Hook }).__tariroSchematic.screenOf({ x, y }), [x, y] as const);
  return p!;
}
async function pinOnScreen(ref: string, n: string) {
  const p = await page.evaluate(([ref, n]) => {
    const h = (globalThis as unknown as { __tariroSchematic: Hook }).__tariroSchematic;
    const q = h.pin(ref, n);
    return q ? h.screenOf(q) : null;
  }, [ref, n] as const);
  expect(p, `${ref} pin ${n}`).not.toBeNull();
  return p!;
}

test('PCB: template project, KiCad previews, checks and fabrication files', async () => {
  await expect(page.getByTestId('pcb-engine')).toContainText('PCB engine ready');
  // The engine is never named in the interface.
  await expect(page.getByTestId('pcb-panel')).not.toContainText('KiCad');
  await shot('1-dashboard');
  await page.getByTestId('pcb-new-name').fill('Temp monitor');
  await page.getByTestId('pcb-template-temperature-monitor').click();
  // The schematic as KiCad draws it, and its components from the netlist.
  // The schematic opens in the editor, with its parts and their properties.
  await expect(page.getByTestId('sch-canvas')).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId('sch-parts-list')).toContainText('U1');
  await page.getByTestId('sch-parts-list').locator('button', { hasText: 'U2' }).click();
  await expect(page.getByTestId('sch-properties')).toContainText('DS18B20');
  await shot('2-schematic');

  await page.getByTestId('pcb-tab-board').click();
  await expect(page.getByTestId('brd-canvas')).toHaveAttribute('data-ready', 'yes', { timeout: 90_000 });
  await shot('3-board');

  await page.getByTestId('pcb-tab-3d').click();
  await expect(page.getByTestId('pcb-3d-canvas').locator('canvas')).toBeVisible({ timeout: 180_000 });
  // The 3D board is painted from several engine exports; the checks below queue behind them, so let them finish.
  await expect(page.getByTestId('pcb-3d-canvas')).toHaveAttribute('data-ready', 'yes', { timeout: 240_000 });
  await shot('4-3d');

  await page.getByTestId('pcb-tab-checks').click();
  await page.getByTestId('pcb-run-erc').click();
  await expect(page.getByTestId('pcb-report-erc')).toContainText('ERC: 0 errors', { timeout: 90_000 });
  await page.getByTestId('pcb-run-drc').click();
  // Generated boards are placed but not routed: DRC's only errors are the connections left to route.
  await expect(page.getByTestId('pcb-report-drc')).toContainText('0 schematic mismatches', { timeout: 90_000 });
  await page.getByTestId('pcb-run-review').click();
  await expect(page.getByTestId('pcb-review')).toBeVisible({ timeout: 60_000 });
  await shot('5-checks');

  await page.getByTestId('pcb-tab-export').click();
  await page.getByTestId('pcb-export-fabrication').click();
  await expect(page.getByTestId('pcb-export-result')).toContainText('-gerbers.zip', { timeout: 180_000 });
  await shot('6-export');
  await page.getByTestId('pcb-rail-history').click();
  await expect(page.getByTestId('pcb-history')).toBeVisible();
  await shot('6b-history');
  await page.getByTestId('pcb-rail-projects').click();
  const fab = join(root, 'Tariro PCB', 'Temp monitor', 'fabrication');
  expect(readdirSync(fab).some((f) => f.endsWith('-bom.csv'))).toBe(true);
  expect(existsSync(join(fab, 'gerbers'))).toBe(true);
});

test('PCB: the assistant designs the example board as a KiCad project', async () => {
  await page.getByTestId('pcb-tab-assistant').click();
  await page.getByTestId('pcb-ask').fill('Design a PCB for an ESP32-based temperature monitoring system with an OLED display and temperature sensor');
  await page.getByTestId('pcb-ask').press('Enter');
  await expect(page.getByTestId('pcb-proposal')).toContainText('DS18B20');
  await shot('7-assistant');
  await page.getByTestId('pcb-create-design').click();
  await expect(page.getByTestId('sch-canvas')).toBeVisible({ timeout: 90_000 });
  // The projects list lives in the Projects panel (the rail on the left switches panels).
  if (!(await page.getByTestId('pcb-explorer').isVisible())) await page.getByTestId('pcb-rail-projects').click();
  await expect(page.getByTestId('pcb-explorer')).toContainText('ESP32-based temperature monitoring system');

  // Questions answered from the project's real netlist.
  await page.getByTestId('pcb-tab-assistant').click();
  await page.getByTestId('pcb-ask').fill('What is connected to ONEWIRE?');
  await page.getByTestId('pcb-ask').press('Enter');
  await expect(page.locator('.pcb-turn.assistant').last()).toContainText('DQ', { timeout: 60_000 });
  await shot('8-assistant-answer');
  await expect(page.getByTestId('pcb-panel')).not.toContainText('KiCad');
});

test('PCB: KiCad library search draws a symbol', async () => {
  // Starter parts are drawn as their schematic symbols; the libraries are searched in the same panel.
  await page.getByTestId('pcb-rail-parts').click();
  await page.getByTestId('pcb-part-ds18b20').click();
  await expect(page.getByTestId('pcb-part-detail')).toContainText('4.7 kΩ');
  await shot('9-parts');
  await page.getByTestId('pcb-parts-libraries').click();
  await page.getByTestId('pcb-part-search').fill('AMS1117-3.3');
  await page.locator('.pcb-libresults button', { hasText: 'AMS1117-3.3' }).first().click({ timeout: 90_000 });
  await expect(page.locator('.pcb-libpreview img')).toBeVisible({ timeout: 60_000 });
  await shot('10-library');
});

// Not passing yet (20 December 2026): during the full run KiCad's PCB editor window opened by itself,
// the computer ran short of memory and DRC took over 5 minutes. See docs/SESSION_REFERENCE.md §16.
test.fixme('PCB: autorouter, board facts and rules, and the manufacturing wizard', async () => {
  test.setTimeout(1_500_000);
  const routerDir = join(appDir, '..', '..', 'resources', 'freerouting');
  test.skip(!existsSync(routerDir) || !readdirSync(routerDir).some((f) => f.endsWith('.jar')), 'The autorouter is not installed (node scripts/fetch-freerouting.mjs)');
  await page.getByTestId('pcb-new-name').fill('Route me');
  await page.getByTestId('pcb-template-temperature-monitor').click();
  await expect(page.getByTestId('sch-canvas')).toBeVisible({ timeout: 90_000 });

  // A generated board is unrouted: the wizard refuses to call it ready.
  await page.getByTestId('pcb-tab-export').click();
  await page.getByTestId('pcb-wizard-run').click();
  await expect(page.getByTestId('pcb-ready-no')).toBeVisible({ timeout: 900_000 });
  await expect(page.getByTestId('pcb-readiness')).toContainText('not routed');
  await shot('11-wizard-not-ready');

  // The autorouter routes a copy, reports, and applies only when asked.
  await page.getByTestId('pcb-tab-board').click();
  await page.getByTestId('pcb-open-autorouter').click();
  await page.getByTestId('pcb-autoroute-run').click();
  await page.waitForTimeout(5000);
  await shot('12a-routing');
  await expect(page.getByTestId('pcb-autoroute-result')).toBeVisible({ timeout: 900_000 });
  await expect(page.getByTestId('pcb-autoroute-result')).toContainText('Every connection routed');
  await shot('12-autorouted');
  await page.getByTestId('pcb-autoroute-apply').click();
  await expect(page.getByTestId('pcb-autorouter')).toContainText('The routes are on the board');

  // Board facts and rules.
  await page.getByTestId('pcb-tab-rules').click();
  await expect(page.getByTestId('pcb-board-facts')).toContainText('Copper layers', { timeout: 180_000 });
  await page.getByTestId('pcb-rule-minTrackMm').fill('0.15');
  await page.getByTestId('pcb-rules-save').click();
  await expect(page.getByTestId('pcb-rules')).toContainText('Rules saved');
  await shot('13-rules');

  // Routed: every connection passes now.
  await page.getByTestId('pcb-tab-export').click();
  await page.getByTestId('pcb-wizard-run').click();
  await expect(page.getByTestId('pcb-readiness')).toContainText('Every connection is routed', { timeout: 900_000 });
  await shot('14-wizard-after-routing');
  const fab = join(root, 'Tariro PCB', 'Route me', 'fabrication');
  expect(readdirSync(fab).some((f) => /-manufacturing(-NOT-READY)?\.zip$/.test(f))).toBe(true);
  await expect(page.getByTestId('pcb-panel')).not.toContainText('KiCad');
});

test('PCB: schematic editor: draw, wire, label, move, undo, save and check', async () => {
  // A blank project opens on its (empty) schematic.
  await page.getByTestId('pcb-new-name').fill('Editor test');
  await page.getByTestId('pcb-template-blank').click();
  await expect(page.getByTestId('sch-canvas')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('pcb-panel')).not.toContainText('KiCad');
  // Every schematic tool is there.
  for (const t of ['select', 'part', 'power', 'wire', 'bus', 'busentry', 'junction', 'noconnect', 'label', 'global', 'hier', 'text', 'line']) await expect(page.getByTestId(`sch-tool-${t}`)).toBeVisible();
  await shot('sch-1-empty');

  // Parts: a resistor and an LED from the starter set.
  await page.getByTestId('sch-tool-part').click();
  await expect(page.getByTestId('pcb-parts')).toBeVisible();
  await page.getByTestId('pcb-part-resistor').click();
  await expect(page.getByTestId('sch-options')).toContainText('Placing');
  let p = await at(101.6, 76.2);
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
  await page.getByTestId('pcb-part-led').click();
  p = await at(139.7, 76.2);
  await page.mouse.move(p.x, p.y);
  await page.mouse.click(p.x, p.y);
  // The blank board comes with its four mounting holes (H1–H4).
  await expect.poll(() => hook((h) => h.refs().filter((r) => !r.startsWith('H')))).toEqual(['R1', 'D1']);
  await shot('sch-2-parts');

  // A wire dragged out of R1's pin 2 to D1's pin 1 (the anode, on the left).
  await page.keyboard.press('Escape');
  const a = await pinOnScreen('R1', '2');
  const b = await pinOnScreen('D1', '2');
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, a.y + 40, { steps: 6 });
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => hook((h) => h.counts().wire ?? 0)).toBeGreaterThan(0);

  // Ground on D1's cathode, +5V on R1's pin 1.
  await page.keyboard.press('p');
  await page.getByTestId('sch-power-GND').click();
  const k = await pinOnScreen('D1', '1');
  await page.mouse.move(k.x, k.y);
  await page.mouse.click(k.x, k.y);
  await page.getByTestId('sch-power-+5V').click();
  const r1 = await pinOnScreen('R1', '1');
  await page.mouse.move(r1.x, r1.y);
  await page.mouse.click(r1.x, r1.y);
  await page.keyboard.press('Escape');

  // A label on the wire between them.
  await page.keyboard.press('l');
  await page.getByTestId('sch-label-text').fill('LED_A');
  await page.keyboard.press('Escape');
  const wireMid = await pinOnScreen('R1', '2');
  await page.mouse.move(wireMid.x, wireMid.y);
  await page.mouse.click(wireMid.x, wireMid.y);
  await page.keyboard.press('Escape');
  await shot('sch-3-wired');

  // Every pin is connected now.
  await expect(page.getByTestId('sch-open-pins')).toContainText('Every pin is connected');

  // Select R1, see its properties and pins, turn it, then undo.
  const body = await at(101.6, 76.2);
  await page.mouse.click(body.x, body.y);
  await expect(page.getByTestId('sch-properties')).toContainText('Reference');
  await expect(page.getByTestId('sch-prop-ref')).toHaveValue('R1');
  await expect(page.getByTestId('sch-pins')).toContainText('LED_A');
  await page.keyboard.press('r');
  await expect.poll(() => hook((h) => h.symbol('R1')?.angle)).toBe(90);
  await page.keyboard.press('Control+z');
  await expect.poll(() => hook((h) => h.symbol('R1')?.angle)).toBe(0);
  await page.keyboard.press('Control+y');
  await expect.poll(() => hook((h) => h.symbol('R1')?.angle)).toBe(90);
  await page.keyboard.press('Control+z');
  await expect.poll(() => hook((h) => h.symbol('R1')?.angle)).toBe(0);
  await page.mouse.click(body.x, body.y);
  // Change the value in the properties.
  await page.getByTestId('sch-prop-value').fill('330');
  await page.getByTestId('sch-prop-value').press('Enter');
  await expect.poll(() => hook((h) => h.symbol('R1')?.value)).toBe('330');
  await shot('sch-4-selected');

  // Move the LED by dragging it: its wire stretches and stays connected.
  await page.keyboard.press('Escape');
  const led = await at(139.7, 76.2);
  await page.mouse.move(led.x, led.y);
  await page.mouse.down();
  const to = await at(139.7, 96.52);
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => hook((h) => h.symbol('D1')?.at.y)).toBe(96.52);
  // The moved part stays selected; its pins show their nets.
  await expect(page.getByTestId('sch-pins')).toContainText('LED_A');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sch-open-pins')).toContainText('Every pin is connected');

  // Save, and read the file the way any other tool would.
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('sch-save')).toContainText('Saved');
  const dir = join(root, 'Tariro PCB', 'Editor test');
  const file = readdirSync(dir).find((f) => f.endsWith('.kicad_sch'))!;
  const saved = parseSchematic(readFileSync(join(dir, file), 'utf8'));
  const view = buildView(saved, sheetContext(saved, 'Editor-test'));
  const nets = connectivity(view).nets;
  expect(nets.find((n) => n.name === 'LED_A')!.pins.map((q) => `${q.ref}.${q.number}`).sort()).toEqual(['D1.2', 'R1.2']);
  expect(nets.find((n) => n.name === 'GND')!.pins.map((q) => `${q.ref}.${q.number}`)).toEqual(['D1.1']);
  expect(nets.find((n) => n.name === '+5V')!.pins.map((q) => `${q.ref}.${q.number}`)).toEqual(['R1.1']);
  await shot('sch-5-saved');

  // The real electrical rules check, with its results beside the sheet.
  if (kicad) {
    await page.getByTestId('sch-erc').click();
    await expect(page.getByTestId('sch-erc-results')).toBeVisible({ timeout: 120_000 });
    await expect(page.getByTestId('sch-erc-results')).toContainText('Check:');
    await shot('sch-6-checked');
  }
});

test('PCB: the board in 3D, made a workbench part, wired and lit on the bench', async () => {
  test.setTimeout(420_000);
  await page.getByTestId('pcb-new-name').fill('LED board');
  await page.getByTestId('pcb-template-led-indicator').click();
  await expect(page.getByTestId('sch-canvas')).toBeVisible({ timeout: 90_000 });

  // The board painted from its own copper, mask and silkscreen, with its parts' models.
  await page.getByTestId('pcb-tab-3d').click();
  await expect(page.getByTestId('pcb-3d-canvas')).toHaveAttribute('data-ready', 'yes', { timeout: 240_000 });
  await expect(page.getByTestId('pcb-panel')).not.toContainText('could not be read');
  await shot('3d-1-board');

  // Made into a part for the workbench: in My parts, with its connector pins and its own parts simulated.
  await page.getByTestId('pcb-3d-to-bench').click();
  const result = page.getByTestId('pcb-3d-bench-result');
  await expect(result).toContainText('is in My parts', { timeout: 120_000 });
  await expect(result).toContainText('2 pins');
  await expect(result).toContainText('R1, D1 working in the simulator');
  await shot('3d-2-made-part');
  await page.getByTestId('pcb-3d-open-bench').click();
  await expect(page.getByTestId('pcb-panel')).toHaveCount(0);

  // On the bench: selected, with its board panel; its model loads; then wired 5 V and GND from the board.
  const canvas = page.getByTestId('bench-canvas');
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('bench-custom')).toContainText('Circuit board', { timeout: 30_000 });
  type L = { board?: boolean; fixtures?: Array<{ id: string; kind: string; part?: string }>; customParts?: Array<{ id: string; category: string; pins: Array<{ id: string }> }>; wires: Array<{ from: string; to: string }> };
  const layout = () => page.evaluate<L>('window.__tariroBench.layout()');
  const fixture = (await layout()).fixtures!.find((f) => f.kind === 'custom')!;
  const def = (await layout()).customParts!.find((d) => d.id === fixture.part)!;
  expect(def.category).toBe('pcb');
  expect(def.pins.map((p) => p.id)).toEqual(['J1-1', 'J1-2']);
  // The project's board on the bench (its tile toggles it: only when it is not there yet).
  if (!(await layout()).board) {
    const id = await page.getByTestId('board-button').getAttribute('data-board');
    await page.getByTestId(`bench-board-${id}`).click();
  }
  await expect.poll(async () => (await layout()).board).toBe(true);
  await page.waitForTimeout(1000);
  if (shots) await page.screenshot({ path: join(shots, '3d-3-on-bench.png') });
  const box = (await canvas.boundingBox())!;
  const screen = async (expr: string) => {
    const p = await page.evaluate<{ x: number; y: number }>(`window.__tariroBench.${expr}`);
    expect(p, expr).toBeTruthy();
    return { x: box.x + p.x, y: box.y + p.y };
  };
  await page.getByTestId('bench-tool-wire').click();
  for (const [a, b] of [
    ['pin:5V', `fx:${fixture.id}:J1-1`],
    ['pin:GND', `fx:${fixture.id}:J1-2`],
  ] as const) {
    const p = await screen(`screenOf(${JSON.stringify(a)})`);
    await page.mouse.click(p.x, p.y);
    const q = await screen(`screenOfConnection(${JSON.stringify(b)})`);
    await page.mouse.click(q.x, q.y);
  }
  // Esc puts the Wire tool down.
  await page.keyboard.press('Escape');
  if (shots) await page.screenshot({ path: join(shots, '3d-4-wired.png') });
  await expect.poll(async () => (await layout()).wires.map((w) => [w.from, w.to].sort().join(' ')).sort()).toEqual([`fx:${fixture.id}:J1-1 pin:5V`, `fx:${fixture.id}:J1-2 pin:GND`]);

  // Select the board (its panel shows what its parts do while the program runs), then Run: the board's
  // own LED lights through its own 330 Ω resistor (about 9 mA from 5 V).
  // (screenOfFixture answers in page coordinates.)
  const f = (await page.evaluate<{ x: number; y: number }>(`window.__tariroBench.screenOfFixture(${JSON.stringify(fixture.id)})`))!;
  await page.mouse.click(f.x, f.y);
  await expect(page.getByTestId('bench-custom')).toContainText('Circuit board');
  await page.getByTestId('bench-run').click();
  type S = { level: number; milliamps: number } | undefined;
  const d1 = () => page.evaluate<S>(`window.__tariroBench.simPart(${JSON.stringify(`${fixture.id}/D1`)})`);
  await expect.poll(async () => (await d1())?.level ?? 0, { timeout: 60_000 }).toBeGreaterThan(0.2);
  const ma = (await d1())!.milliamps;
  expect(ma).toBeGreaterThan(6);
  expect(ma).toBeLessThan(12);
  if (shots) await page.screenshot({ path: join(shots, '3d-5-bench-lit.png') });
  await expect(page.getByTestId('bench-board-readings')).toContainText('lit', { timeout: 20_000 });
  await page.getByTestId('bench-stop').click();
});

type BoardHook = {
  screenOf(p: { x: number; y: number }): { x: number; y: number } | null;
  pad(ref: string, n: string): { x: number; y: number; net: string } | null;
  footprint(ref: string): { at: { x: number; y: number }; angle: number; side: string; uuid: string } | null;
  counts(): { footprints: number; tracks: number; vias: number; zones: number; graphics: number; unrouted: number; shorts: number; outline: number; copper: string[] } | null;
  drc(): { errors: number; warnings: number; codes: string[] } | null;
  dirty(): boolean;
};
const board = <T,>(f: (h: BoardHook) => T) => page.evaluate(`(${f.toString()})(window.__tariroBoard)`) as Promise<T>;
async function padOnScreen(ref: string, n: string) {
  const p = await page.evaluate(([ref, n]) => {
    const h = (globalThis as unknown as { __tariroBoard: BoardHook }).__tariroBoard;
    const q = h.pad(ref, n);
    return q ? { ...h.screenOf(q)!, net: q.net } : null;
  }, [ref, n] as const);
  expect(p, `${ref} pad ${n}`).not.toBeNull();
  return p!;
}

test('PCB: board editor: route by hand, autoroute, fill the ground plane, check, flip, undo and save', async () => {
  test.setTimeout(420_000);
  await page.getByTestId('pcb-new-name').fill('Layout board');
  await page.getByTestId('pcb-template-led-indicator').click();
  await expect(page.getByTestId('sch-canvas')).toBeVisible({ timeout: 90_000 });
  await page.getByTestId('pcb-tab-board').click();
  const canvas = page.getByTestId('brd-canvas');
  await expect(canvas).toHaveAttribute('data-ready', 'yes', { timeout: 90_000 });
  const before = (await board((h) => h.counts()))!;
  expect(before.footprints).toBeGreaterThanOrEqual(3);
  expect(before.unrouted).toBeGreaterThan(0);
  expect(before.outline).toBe(1);
  await shot('brd-1-opened');

  // Route one connection by hand: from R1's pad to the other pad on its net.
  const r1 = await padOnScreen('R1', '1');
  const pads = await board((h) => ['J1', 'D1', 'R1'].flatMap((ref) => ['1', '2'].map((n) => ({ ref, n, p: h.pad(ref, n) }))));
  const other = pads.find((x) => x.p && x.p.net === r1.net && !(x.ref === 'R1' && x.n === '1'))!;
  const target = await padOnScreen(other.ref, other.n);
  await page.getByTestId('brd-tool-route').click();
  await page.mouse.click(r1.x, r1.y);
  await page.mouse.move((r1.x + target.x) / 2, (r1.y + target.y) / 2 + 3);
  await page.mouse.move(target.x, target.y, { steps: 4 });
  await page.waitForTimeout(300);
  await page.mouse.click(target.x, target.y);
  await expect.poll(async () => (await board((h) => h.counts()))!.unrouted, { timeout: 10_000 }).toBe(before.unrouted - 1);
  expect((await board((h) => h.counts()))!.tracks).toBeGreaterThan(before.tracks);
  await shot('brd-2-routed-by-hand');

  // The rest with the in-app autorouter (the ground net is left to its zone), then the zone poured by the engine.
  await page.keyboard.press('Escape');
  await page.getByTestId('brd-autoroute').click();
  await expect(page.getByTestId('brd-status')).toContainText('Routed', { timeout: 60_000 });
  await page.getByTestId('brd-fill').click();
  await expect(page.getByTestId('brd-status')).toContainText('Zones filled', { timeout: 120_000 });

  // The 3D window follows the board beside the layout, and goes out to a real window and back.
  await page.getByTestId('brd-3d').click();
  const inPage = page.getByTestId('pcb-window-3d');
  await expect(inPage.getByTestId('pcb-3d-canvas')).toHaveAttribute('data-ready', 'yes', { timeout: 60_000 });
  const [own] = await Promise.all([page.waitForEvent('popup'), page.getByTestId('pcb-win-out').click()]);
  await expect(own.getByTestId('pcb-3d-canvas')).toHaveAttribute('data-ready', 'yes', { timeout: 60_000 });
  await expect(inPage).toHaveCount(0);
  await own.getByTestId('pcb-win-back').click();
  await expect(inPage).toBeVisible();
  await page.getByTestId('pcb-win-close').click();
  await expect.poll(async () => (await board((h) => h.counts()))!.unrouted, { timeout: 10_000 }).toBe(0);
  const drc = (await board((h) => h.drc()))!;
  expect(drc.codes.filter((c) => ['clearance', 'shorting_items', 'unconnected_items', 'copper_edge_clearance', 'track_width'].includes(c))).toEqual([]);
  await expect(page.getByTestId('brd-unrouted')).toContainText('Every connection routed');
  await shot('brd-3-autorouted-and-poured');

  // Flip R1 to the bottom, then undo.
  await page.getByTestId('brd-tool-select').click();
  const r1fp = (await board((h) => h.footprint('R1')))!;
  const r1c = await page.evaluate((p) => (globalThis as unknown as { __tariroBoard: BoardHook }).__tariroBoard.screenOf(p), r1fp.at);
  await page.mouse.click(r1c!.x, r1c!.y);
  await expect(page.getByTestId('brd-props-footprint')).toContainText('R1');
  await page.keyboard.press('f');
  await expect.poll(async () => (await board((h) => h.footprint('R1')))!.side).toBe('bottom');
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await board((h) => h.footprint('R1')))!.side).toBe('top');

  // Saved to the project's board file: the routes and the poured zone are there for the 3D view and the exports.
  await page.keyboard.press('Control+s');
  await expect.poll(() => board((h) => h.dirty())).toBe(false);
  const file = join(root, 'Tariro PCB', 'Layout board', 'Layout-board.kicad_pcb');
  const saved = readFileSync(file, 'utf8');
  expect(saved).toMatch(/\(segment/);
  expect(saved).toMatch(/\(filled_polygon/);
  await shot('brd-4-saved');

  // The calculators: 1 A on a 1 oz outer track with a 10 °C rise needs about 0.3 mm, and says how it knows.
  await page.getByTestId('pcb-tab-calc').click();
  await page.getByTestId('calc-current').fill('1');
  await expect(page.getByTestId('calc-result').first()).toContainText('0.3 mm');
  await expect(page.getByTestId('calc-result').first()).toContainText('IPC-2221');
  await page.getByTestId('calc-impedance').click();
  await expect(page.getByTestId('calc-result').first()).toContainText('Ω');
  await shot('brd-5-calculators');
});
