/**
 * The PCB Designer in the real app with the real KiCad (skipped when KiCad is not installed):
 * create a project from a template, see KiCad's drawings, run ERC/DRC, export fabrication files,
 * and have the assistant design a board.
 */
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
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

test('PCB: template project, KiCad previews, checks and fabrication files', async () => {
  await expect(page.getByTestId('pcb-engine')).toContainText('PCB engine ready');
  // The engine is never named in the interface.
  await expect(page.getByTestId('pcb-panel')).not.toContainText('KiCad');
  await shot('1-dashboard');
  await page.getByTestId('pcb-new-name').fill('Temp monitor');
  await page.getByTestId('pcb-template-temperature-monitor').click();
  // The schematic as KiCad draws it, and its components from the netlist.
  await expect(page.getByTestId('pcb-drawing').locator('img')).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('.pcb-components')).toContainText('U1');
  await page.locator('.pcb-components button', { hasText: 'U2' }).click();
  await expect(page.getByTestId('pcb-properties')).toContainText('DS18B20');
  await shot('2-schematic');

  await page.getByTestId('pcb-tab-board').click();
  await expect(page.getByTestId('pcb-drawing').locator('img')).toBeVisible({ timeout: 90_000 });
  await shot('3-board');

  await page.getByTestId('pcb-tab-3d').click();
  await expect(page.getByTestId('pcb-3d-canvas').locator('canvas')).toBeVisible({ timeout: 180_000 });
  await page.waitForTimeout(1500);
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
  await expect(page.getByTestId('pcb-drawing').locator('img')).toBeVisible({ timeout: 90_000 });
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
  await page.getByTestId('pcb-lib-search').fill('AMS1117-3.3');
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
  await expect(page.getByTestId('pcb-drawing').locator('img')).toBeVisible({ timeout: 90_000 });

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
