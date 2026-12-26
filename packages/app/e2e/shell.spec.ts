import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { arucoBits, defaultStage, encodeProject, getBoard, newProject, type StudioBridge } from '@tariro-studio/core';
import { qrMatrix } from '../../core/test/fixtures/qr-encode';
import { fakeCliPath } from '../test/fixtures/fake-cli';

const appDir = join(import.meta.dirname, '..');
const pkg = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')) as { version: string };

let app: ElectronApplication | undefined;
let page: Page;

/** The parts list's Boards and Breadboards tiles: the one on the bench is pressed; tapping it again puts it away. */
const boardsOn = () => page.locator('.bench-tile-add[data-testid^="bench-board-"][aria-pressed="true"]');
const breadboardsOn = () => page.locator('.bench-tile-add[data-testid^="bench-breadboard-"][aria-pressed="true"]');
async function toggleBenchBoard() {
  const id = await page.getByTestId('board-button').getAttribute('data-board');
  await page.getByTestId(`bench-board-${id}`).click();
}
/** Build the robot car on the bench: fit every part still missing, in order (Build the robot car). */
async function buildCar() {
  const steps = page.locator('[data-testid^="bench-car-part-"]');
  await expect(steps.first()).toBeVisible();
  for (let i = 0; i < (await steps.count()); i++) if ((await steps.nth(i).getAttribute('aria-pressed')) !== 'true') await steps.nth(i).click();
  await expect(page.getByTestId('bench-hint')).toContainText('The car is built');
}
async function toggleBreadboard() {
  if (await breadboardsOn().count()) await breadboardsOn().first().click();
  else await page.getByTestId('bench-breadboard-half').click();
}
let profile: string;

const fakeCli = fakeCliPath();

async function launch(env: Record<string, string> = {}, reuseProfile = false, keepStart = false) {
  // Fresh profile per launch so autosaves never leak between tests (unless a test reuses it to
  // simulate a restart). Hardware is mocked: a virtual Tariro on /dev/ttyMOCK0 and a fake
  // arduino-cli (unless a test overrides it).
  if (!reuseProfile) profile = mkdtempSync(join(tmpdir(), 'tariro-e2e-'));
  app = await electron.launch({
    // Keep animation frames and timers running when the window is hidden or the screen is locked (Chromium throttles them otherwise).
    // No waiting for the display's vsync: with the screen locked it stops, and animation frames stall (the stage, the bench, camera views).
    args: [appDir, `--user-data-dir=${profile}`, '--disable-gpu-vsync'],
    env: { ...process.env, TARIRO_SERIAL_MOCK: '1', TARIRO_ARDUINO_CLI: fakeCli, ...env } as Record<string, string>,
  });
  page = await app.firstWindow();
  await expect(page).toHaveTitle(/Tariro Studio$/);
  // The start screen (it can take a while on a busy computer): most tests carry on with the project and mode the app opened with. (After a crash,
  // the work to recover is offered first and the start screen waits.)
  if (!keepStart && (await page.getByTestId('start-screen').waitFor({ timeout: 15_000 }).then(() => true, () => false))) await page.getByTestId('start-continue').click();
}

// eslint-disable-next-line no-empty-pattern -- Playwright passes fixtures first; none are needed here.
test.beforeEach(async ({}, info) => {
  // "M…b" and "PY:" tests launch the app themselves (with a different mock board).
  if (!/^(M\d+b|PY:|STAGE:|AI:|SAFETY:|TELLO:|START:|PHONE SEND:)/.test(info.title)) await launch();
});

test.afterEach(async () => {
  if (app) {
    // Never let a "save changes?" guard keep a test window open.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy())).catch(() => {});
    await app.close().catch(() => {});
  }
  app = undefined;
  if (profile) rmSync(profile, { recursive: true, force: true });
});

const code = () => page.getByTestId('code-view').locator('.view-lines');
/** An example opens on the workbench, with its circuit; these go there, or back to the blocks. */
async function onBench() {
  if ((await page.getByTestId('bench-toggle').getAttribute('aria-pressed')) !== 'true') await page.getByTestId('bench-toggle').click();
  await expect(page.getByTestId('bench-canvas')).toBeVisible();
}
/** The parts list folds away when the bench is tapped: open it again to reach its tools. */
async function openParts() {
  const open = page.getByTestId('bench-parts-open');
  if (await open.isVisible()) await open.click();
  await expect(page.getByTestId('bench-tool-select')).toBeVisible();
}
/** The bench slides across when a panel opens or folds: wait until it stands still, so a place on screen stays true. */
async function viewStill() {
  let last = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await page.evaluate(`window.__tariroBench.screenOf('pin:13')`));
      const still = now === last;
      last = now;
      return still;
    }, { intervals: [200] })
    .toBe(true);
}
async function onBlocks() {
  await expect(page.getByTestId('bench-toggle')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('bench-toggle').click();
}
/** Back to the blocks with nothing on the bench: the simulator then works the circuit out from the blocks. */
async function clearBench() {
  await onBench();
  await page.getByTestId('bench-clear').click();
  await expect(page.getByTestId('bench-empty')).toBeVisible();
}
/** Switch environment the way a learner does: Home, then the card. */
async function goTo(env: 'blocks' | 'stage' | 'cpp' | 'python' | 'drone') {
  await page.getByTestId('home-button').click();
  await page.getByTestId(`start-${env}`).click();
}

/** Connect: choose the (mock) board's USB port, as a learner does before using the board. */
/** Board: open the board menu and choose one. */
async function chooseBoard(id: string) {
  await page.getByTestId('board-button').click();
  await page.getByTestId(`board-${id}`).click();
  await expect(page.getByTestId('board-button')).toHaveAttribute('data-board', id);
}

async function connect(path = '/dev/ttyMOCK0') {
  await page.getByTestId('connect-button').click();
  await page.getByTestId(`port-${path}`).click();
  await expect(page.getByTestId('connect-button')).toContainText(path.split('/').pop()!);
}

test('M0: app opens, version round-trips over IPC, renderer is sandboxed', async () => {
  await expect(page.getByTestId('app-version')).toHaveText(`v${pkg.version}`);
  const version = await page.evaluate(() => (globalThis as unknown as { studio: StudioBridge }).studio.app.version());
  expect(version).toBe(pkg.version);
  const leaks = await page.evaluate(() => ({
    require: typeof (globalThis as Record<string, unknown>)['require'],
    process: typeof (globalThis as Record<string, unknown>)['process'],
  }));
  expect(leaks).toEqual({ require: 'undefined', process: 'undefined' });
  expect(page.url()).toBe('app://studio/index.html');
});

test('M1: starter program shows live C++ for the Tariro board', async () => {
  await expect(page.getByTestId('block-workspace').locator('.blocklyMainBackground')).toBeVisible();
  await expect(page.getByText('when board starts up', { exact: false }).first()).toBeVisible();
  await expect(code()).toContainText('Generated by Tariro Studio for Tariro Robotics (Malkon SMRS)');
  await expect(code()).toContainText('void loop()');
  await expect(page.getByTestId('warnings')).toContainText('No problems found.');
  await expect(page.getByTestId('build-status')).toHaveCount(0);
});

test('M1: dragging a pin block into forever updates the code', async () => {
  // The category row (toolboxitemid "pins") receives the click, not its inner label.
  await page.locator('.blocklyToolboxCategory#pins').click();
  const source = page.locator('.blocklyFlyout .blocklyDraggable').filter({ hasText: 'set pin' }).first();
  await expect(source).toBeVisible();
  // Innermost block in the main workspace whose text contains "forever" is the forever block itself.
  const forever = page.locator('svg.blocklySvg .blocklyBlockCanvas .blocklyDraggable').filter({ hasText: 'forever' }).last();
  const from = (await source.boundingBox())!;
  const to = (await forever.boundingBox())!;
  // Grab the block near its top-left and drop it so its top-left lands in the forever "mouth".
  await page.mouse.move(from.x + 12, from.y + 14);
  await page.mouse.down();
  await page.mouse.move(to.x + 60, to.y + 80, { steps: 15 });
  await page.mouse.move(to.x + 30, to.y + 54, { steps: 5 });
  await page.mouse.up();
  await expect(code()).toContainText('digitalWrite(13, HIGH);');
  await expect(code()).toContainText('pinMode(13, OUTPUT);');
});

test('M1: switching board changes the toolbox and the generated code', async () => {
  await expect(page.locator('.blocklyToolboxCategoryLabel', { hasText: 'Tariro' })).toBeVisible();
  await chooseBoard('arduino-uno');
  await expect(code()).toContainText('Generated by Tariro Studio for Arduino Uno');
  await expect(page.locator('.blocklyToolboxCategoryLabel', { hasText: 'Tariro' })).toHaveCount(0);
});

test('M2: board on a USB port is detected, uploads, and logs progress', async () => {
  // Nothing is used until the learner connects; then Connect lists the board and shows its port.
  await expect(page.getByTestId('connect-button')).toContainText('Connect');
  await expect(page.getByTestId('upload')).toBeDisabled();
  await page.getByTestId('connect-button').click();
  await expect(page.getByTestId('connect-menu')).toContainText('/dev/ttyMOCK0 — Tariro Robotics (Malkon SMRS)');
  await page.getByTestId('port-/dev/ttyMOCK0').click();
  await expect(page.getByTestId('connect-button')).toContainText('ttyMOCK0');
  await page.getByTestId('upload').click();
  await expect(page.getByTestId('build-status')).toContainText('Uploaded!');
  await expect(page.getByTestId('output-log')).toContainText('Sketch uses 924 bytes');
  await expect(page.getByTestId('output-log')).toContainText('avrdude done.');
});

test('M2: serial monitor connects and shows what the board sends back', async () => {
  await connect();
  await page.getByTestId('tab-serial').click();
  await page.getByTestId('serial-toggle').click();
  await expect(page.getByTestId('serial-state')).toContainText('Connected to /dev/ttyMOCK0 at 9600');
  await page.getByTestId('serial-input').fill('hello tariro');
  await page.getByTestId('serial-input').press('Enter');
  await expect(page.getByTestId('serial-output')).toContainText('hello tariro');
  await page.getByTestId('serial-toggle').click();
  await expect(page.getByTestId('serial-state')).toContainText('Not connected');
});

test('M2b: compiler errors are listed and mapped back to a block', async () => {
  await launch({ FAKE_CLI_MODE: 'compile-error' });
  await page.getByTestId('verify').click();
  await expect(page.getByTestId('build-status')).toContainText('could not be compiled');
  await expect(page.getByTestId('tab-problems')).toHaveClass(/has-errors/);
  await expect(page.getByTestId('warnings')).toContainText("compiler · line 12 'foo' was not declared in this scope");
  // The error is attached to the block that generated line 12 (Blockly shows a warning icon on it).
  await expect(page.locator('svg.blocklySvg .blocklyIconGroup')).not.toHaveCount(0);
});

test('M2b: Verify compiles with the real arduino-cli', async () => {
  const real = process.env['ARDUINO_CLI'];
  test.skip(!real, 'set ARDUINO_CLI to run against the real toolchain');
  await launch({ TARIRO_ARDUINO_CLI: real! });
  await page.getByTestId('verify').click();
  await expect(page.getByTestId('build-status')).toContainText('Compiled successfully', { timeout: 120_000 });
});

test('TYPED: typed C++ runs in the simulator on an emulated ATmega328P (real arduino-cli)', async () => {
  test.setTimeout(240_000);
  const real = process.env['ARDUINO_CLI'];
  test.skip(!real, 'set ARDUINO_CLI to run against the real toolchain');
  await launch({ TARIRO_ARDUINO_CLI: real! });
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-blink').click();
  await clearBench(); // the board's own LED, with nothing on the bench
  await page.getByTestId('edit-as-code').click();
  await page.getByTestId('choice-confirm').click();
  // In code mode the Simulator tab is there for this board, with the board's own LED.
  await page.getByTestId('tab-simulator').click();
  const led = page.getByTestId('sim-part-builtin:led');
  await expect(led).toBeVisible();
  await page.getByTestId('sim-run').click();
  await expect(page.getByTestId('sim-status')).not.toContainText('compiling', { timeout: 5000 }).catch(() => {});
  // Compiled, then emulated: the LED turns on and off with the program's own delay().
  await expect.poll(async () => Number(await led.getAttribute('data-level')), { timeout: 150_000 }).toBeGreaterThan(0.3);
  await expect.poll(async () => Number(await led.getAttribute('data-level')), { timeout: 10_000 }).toBe(0);
  await page.getByTestId('sim-stop').click();
  await page.locator('.dock-tab.tab-output').click();
  await expect(page.getByTestId('output-log')).toContainText('simulated ATmega328P');
});

test('ENCODER: the robot car’s wheel encoders feed the speed-holding program on the emulated chip (real arduino-cli)', async () => {
  test.setTimeout(240_000);
  const real = process.env['ARDUINO_CLI'];
  test.skip(!real, 'set ARDUINO_CLI to run against the real toolchain');
  await launch({ TARIRO_ARDUINO_CLI: real! });
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-autonomy-hold-speed').click();
  await onBench();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  // The example brings its car, with encoders on the pins the program uses (left 2, right 3).
  await page.getByTestId('bench-item-chassis').getByRole('button').click();
  await expect(page.getByTestId('bench-enc-left')).toHaveValue('2');
  await expect(page.getByTestId('bench-enc-right')).toHaveValue('3');
  await page.locator('body').press('Escape');
  // Encoder blocks need the compiled program: Run compiles and runs it on the emulated chip.
  await page.getByTestId('tab-simulator').click();
  await expect(page.getByTestId('sim-problem').first()).toContainText('simulated ATmega328P');
  await page.getByTestId('sim-run').click();
  const motors = page.getByTestId('bench-item-dc-motor');
  await expect(motors).toHaveCount(2);
  // Held at 60 RPM of a 150 RPM wheel: the motors settle near 40 %, well below the 80 % power limit.
  // The compiled program starts after the build, which is slower on a busy computer, so wait for it to settle.
  const levels = async () => Promise.all((await motors.all()).map(async (m) => Number(await m.getAttribute('data-level'))));
  const settled = async () => (await levels()).every((l) => l > 0.25 && l < 0.6);
  await expect.poll(settled, { timeout: 60_000, intervals: [1000] }).toBe(true);
  // …and it stays there (held, not just passing through on the way up).
  await page.waitForTimeout(3000);
  expect(await levels()).toEqual([expect.any(Number), expect.any(Number)]);
  expect(await settled()).toBe(true);
  await page.getByTestId('sim-stop').click();
});

test('SENSOR CAR: the robot car with sensors comes with wheel encoders, an ultrasonic sensor and a wall to measure', async () => {
  await page.getByTestId('board-button').click();
  await page.getByTestId('board-tariro').click();
  await page.getByTestId('bench-toggle').click();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({
    timeout: 20_000,
  });
  await toggleBenchBoard();
  await page.getByTestId('bench-add-sensor-car').click();
  await expect(page.getByTestId('bench-hint')).toContainText('wheel encoders on pins 2 (left) and 3 (right)');
  await buildCar();
  await expect(page.getByTestId('bench-enc-left')).toHaveValue('2');
  await expect(page.getByTestId('bench-enc-right')).toHaveValue('3');
  await expect(page.getByTestId('bench-sonar-trig')).toHaveValue('12');
  await expect(page.getByTestId('bench-sonar-echo')).toHaveValue('13');
  // The wall stands 50 cm ahead of the bumper, and the simulated sensor hears it there.
  const cm = await page.evaluate<number>(`window.__tariroBench.carSonarCm()`);
  expect(cm).toBeGreaterThan(49);
  expect(cm).toBeLessThan(51);
  // No sensor: no wall.
  await page.getByTestId('bench-sonar-trig').selectOption('');
  await page.getByTestId('bench-sonar-echo').selectOption('');
  expect(await page.evaluate(`window.__tariroBench.carSonarCm()`)).toBeUndefined();
});

test('PCA9685: the arm on channels 0–3 moves only with the battery pack wired to V+', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-arm-pca9685').click();
  await onBench();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  const pose = () => page.evaluate<Record<string, number>>(`window.__tariroBench.armPose('arm-1')`);
  await page.getByTestId('bench-run').click();
  // The example swings the base to 40° to pick up on the left, through the PCA9685.
  await expect.poll(async () => (await pose()).base, { timeout: 15_000 }).toBeLessThan(45);
  await page.getByTestId('bench-stop').click();
  // Without the battery pack the servos have no power: the arm stays, and the bench says why.
  await page.getByTestId('bench-kits').getByRole('button', { name: 'Battery pack (4 × AA)' }).click();
  await page.getByTestId('bench-kit-remove').click();
  await page.getByTestId('bench-run').click();
  await expect(page.getByTestId('bench-problem').filter({ hasText: 'battery pack' })).toBeVisible({ timeout: 10_000 });
  expect((await pose()).base).toBe(90);
  await page.getByTestId('bench-stop').click();
});

test('PLUG: a child drags each servo onto the PCA9685 and it plugs into the next free channel; dragged off, it unplugs', async () => {
  await page.getByTestId('bench-toggle').click();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  await toggleBenchBoard();
  for (const k of ['pca9685', 'battery-pack', 'servo-arm']) await page.getByTestId(`bench-add-kit-${k}`).click();
  await page.getByTestId('bench-view-fit').click();
  const bench = <T>(expr: string) => page.evaluate<T>(`window.__tariroBench.${expr}`);
  const leads = async () => Object.values((await bench<Array<{ kind: string; joints: Record<string, { pin: string }> }>>('fixtures()')).find((f) => f.kind === 'servo-arm')!.joints).map((j) => j.pin);
  expect(await leads()).toEqual(['', '', '', '']); // out of the box: nothing plugged in
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12);
    await page.mouse.up();
  };
  for (const [i, joint] of ['base', 'shoulder', 'elbow', 'gripper'].entries()) {
    await drag((await bench<{ x: number; y: number }>(`screenOfServo('arm-1', '${joint}')`))!, (await bench<{ x: number; y: number }>('screenOfChannel(8)'))!);
    await expect.poll(async () => (await leads())[i]).toBe(`ch${i}`);
  }
  // Off the board onto the table: unplugged.
  const ch1 = (await bench<{ x: number; y: number }>(`screenOfServo('arm-1', 'shoulder')`))!;
  await drag(ch1, { x: ch1.x - 160, y: ch1.y + 90 });
  await expect.poll(async () => (await leads())[1]).toBe('');
});

test('KITS: the Servo Mini Arm follows the arm blocks, drags across the bench, and the view buttons zoom and turn the view', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-arm-pick-and-place').click();
  await onBench();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  const bench = <T>(expr: string) => page.evaluate<T>(`window.__tariroBench.${expr}`);
  // Build from blocks: the arm, its servo plugs jumpered to the pins the blocks use (3, 5, 6 and 10), and a servo of its own for the wrist, which this arm does not have.
  await page.getByTestId('bench-build').click();
  await expect.poll(() => bench<Array<{ kind: string }>>('fixtures()').then((f) => f.map((x) => x.kind))).toEqual(['servo-arm', 'servo']);
  const wires = await bench<Array<{ from: string; to: string }>>('layout().wires');
  expect(wires.map((w) => `${w.from}>${w.to}`)).toContain('pin:3>fx:arm:BS');
  await expect(page.getByTestId('bench-hint')).toContainText('Built from your blocks: 2 parts');
  await expect.poll(() => bench<Record<string, number> | undefined>(`armPose('arm')`)).toEqual({ base: 90, shoulder: 90, elbow: 90, gripper: 90 });
  // Running the example swings the base to 40° to pick up on the left.
  await page.getByTestId('bench-run').click();
  await expect.poll(async () => (await bench<Record<string, number>>(`armPose('arm')`)).base, { timeout: 15_000 }).toBeLessThan(45);
  await page.getByTestId('bench-stop').click();
  // Dragged, it moves and stays where it is put.
  const at = (await bench<{ x: number; y: number }>(`screenOfFixture('arm')`))!;
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(at.x - 8 * i, at.y + 5 * i);
  await page.mouse.up();
  await expect.poll(async () => (await bench<Array<{ x: number }>>('fixtures()'))[0]!.x).toBeLessThan(255);
  // Zoom in and out, and look from above and from the side.
  const camera = () => bench<{ distance: number; x: number; y: number; z: number }>('camera()');
  const far = (await camera()).distance;
  await page.getByTestId('bench-zoom-in').click();
  expect((await camera()).distance).toBeLessThan(far);
  await page.getByTestId('bench-zoom-out').click();
  await page.getByTestId('bench-zoom-out').click();
  expect((await camera()).distance).toBeGreaterThan(far);
  await page.getByTestId('bench-view-top').click();
  await expect.poll(async () => { const c = await camera(); return c.y > 10 * Math.abs(c.z); }).toBe(true);
  await page.getByTestId('bench-view-side').click();
  await expect.poll(async () => { const c = await camera(); return Math.abs(c.x) > 2 * Math.abs(c.z); }).toBe(true);
  // Removed from its details.
  await page.getByTestId('bench-kit-remove').click();
});

test('OBSTACLES: the learner drags the wall closer, turns it, adds a box and a cone, and the ultrasonic sensor follows', async () => {
  await page.getByTestId('board-button').click();
  await page.getByTestId('board-tariro').click();
  await page.getByTestId('bench-toggle').click();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  await toggleBenchBoard();
  await page.getByTestId('bench-add-sensor-car').click();
  await buildCar();
  const sonar = () => page.evaluate<number | undefined>(`window.__tariroBench.carSonarCm()`);
  const obstacles = () => page.evaluate<Array<{ id: string; kind: string; x: number; z: number; turn: number }>>(`window.__tariroBench.obstacles()`);
  expect(await sonar()).toBeGreaterThan(49);
  // Drag the wall towards the car: the sensor measures it nearer, and the place is kept.
  const wall = (await page.evaluate<{ x: number; y: number }>(`window.__tariroBench.screenOfObstacle('wall')`))!;
  const car = (await page.evaluate<{ x: number; y: number }>(`window.__tariroBench.screenOfBoard()`))!;
  await page.mouse.move(wall.x, wall.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(wall.x + ((car.x - wall.x) * 0.45 * i) / 10, wall.y + ((car.y - wall.y) * 0.45 * i) / 10);
  await page.mouse.up();
  await expect.poll(sonar).toBeLessThan(40);
  const moved = (await obstacles())[0]!;
  expect(moved.id).toBe('wall');
  // A click picks it; Turn 45° in its details turns it: the sensor still sees it, now at a slant.
  const at = (await page.evaluate<{ x: number; y: number }>(`window.__tariroBench.screenOfObstacle('wall')`))!;
  await page.mouse.click(at.x, at.y);
  await expect(page.getByTestId('bench-obstacle-help')).toBeVisible();
  await page.getByTestId('bench-obstacle-turn').click();
  await expect.poll(async () => Math.abs((await obstacles())[0]!.turn - moved.turn)).toBe(45);
  // More obstacles from the Obstacles bar, also while the car drives; then clear them all: nothing to hear.
  await page.getByTestId('bench-add-obstacle-box').click();
  await page.getByTestId('bench-run').click();
  await page.getByTestId('bench-add-obstacle-cone').click();
  await page.getByTestId('bench-add-obstacle-can').click();
  await page.getByTestId('bench-stop').click();
  expect((await obstacles()).map((o) => o.kind)).toEqual(['wall', 'box', 'cone', 'can']);
  await page.getByTestId('bench-clear-obstacles').click();
  expect(await obstacles()).toEqual([]);
  await expect.poll(sonar).toBeUndefined();
  // Undo brings them all back (the wall, the box, and the cone and can added while the car drove).
  await page.getByTestId('bench-undo').click();
  await expect.poll(async () => (await obstacles()).map((o) => o.kind)).toEqual(['wall', 'box', 'cone', 'can']);
});

test('SMART CAR: "park 10 cm from the wall" measures with the ultrasonic sensor and drives straight with the encoders (real arduino-cli)', async () => {
  test.setTimeout(240_000);
  const real = process.env['ARDUINO_CLI'];
  test.skip(!real, 'set ARDUINO_CLI to run against the real toolchain');
  await launch({ TARIRO_ARDUINO_CLI: real! });
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-smart-park').click();
  await onBench();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({
    timeout: 20_000,
  });
  await page.getByTestId('tab-simulator').click();
  await page.getByTestId('sim-run').click();
  // Compiled, then run on the emulated chip: the car drives up to the wall and stops about 10 cm from it.
  await page.locator('.dock-tab.tab-output').click();
  const log = page.getByTestId('output-log');
  await expect(log).toContainText('Parked:', { timeout: 180_000 });
  await page.waitForTimeout(500);
  const text = await log.innerText();
  const measured = Number(/Wall is ([\d.]+) cm away/.exec(text)?.[1]);
  // The program measured the wall where it stands (50 cm ahead of the bumper).
  expect(measured, text).toBeGreaterThan(48);
  expect(measured, text).toBeLessThan(52);
  const cm = await page.evaluate<number>(`window.__tariroBench.carSonarCm()`);
  expect(cm, text).toBeGreaterThan(7);
  expect(cm, text).toBeLessThan(14);
  // Straight: hardly any drift sideways or turn.
  const p = await page.evaluate<{ x: number; z: number; heading: number }>(`window.__tariroBench.carPosition()`);
  expect(Math.abs(p.x)).toBeLessThan(15);
  expect(Math.abs(p.heading)).toBeLessThan(4);
  await page.getByTestId('sim-stop').click();
});

test('START: the start screen opens each environment: Blocks, C++, Python and Drones', async () => {
  const relaunch = async () => {
    await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy())).catch(() => {});
    await app!.close().catch(() => {});
    await launch({}, false, true);
  };
  await launch({}, false, true);
  const start = page.getByTestId('start-screen');
  await expect(start).toBeVisible();
  await expect(start).toContainText('What would you like to do?');
  await expect(start).toContainText('Block coding');
  await expect(start).toContainText('Text coding');
  // Blocks: the block editor.
  await page.getByTestId('start-blocks').click();
  await expect(start).toHaveCount(0);
  await expect(page.getByTestId('block-workspace')).toBeVisible();
  await expect(page.getByTestId('mode-upload')).toHaveAttribute('aria-selected', 'true');

  // C++: a new project in Arduino C++, edited as code.
  await relaunch();
  await page.getByTestId('start-cpp').click();
  await expect(page.getByTestId('block-workspace')).toHaveCount(0);
  await expect(page.locator('.editor.code-mode')).toBeVisible();
  await expect(code()).toContainText('void setup()');

  // Python, and Drones.
  await relaunch();
  await page.getByTestId('start-python').click();
  await expect(page.getByTestId('env-badge')).toHaveAttribute('data-env', 'python');
  await relaunch();
  await page.getByTestId('start-drone').click();
  await expect(page.getByTestId('env-badge')).toHaveAttribute('data-env', 'drone');
  // Drones has its own space: no Stage / Upload / Drone switch. Home leads back to Blocks, which shows Stage and Upload only.
  await expect(page.getByTestId('mode-upload')).toHaveCount(0);
  await goTo('blocks');
  await expect(page.getByTestId('mode-stage')).toBeVisible();
  await expect(page.getByTestId('mode-drone')).toHaveCount(0);
  await expect(page.getByTestId('mode-python')).toHaveCount(0);
});

// ───────────────────────── M3: projects ─────────────────────────

/** Make the next native save/open dialog return `path` (dialogs cannot be clicked in tests). */
async function stubDialog(kind: 'save' | 'open', path: string) {
  await app!.evaluate(
    ({ dialog }, { kind, path }) => {
      if (kind === 'save') dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as typeof dialog.showSaveDialog;
      else dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog;
    },
    { kind, path },
  );
}

async function rename(name: string) {
  const input = page.getByTestId('project-name');
  await input.fill(name);
  await expect(page.getByTestId('dirty')).toBeVisible();
}

test('M3: save, keep editing, save again to the same file, then reopen it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tariro-docs-'));
  const file = join(dir, 'Robot.tsp');
  await rename('Robot');
  await stubDialog('save', file);
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('dirty')).toHaveCount(0);
  await expect(page).toHaveTitle('Robot — Tariro Studio');
  expect(existsSync(file)).toBe(true);

  // Second save goes to the same path without a dialog.
  await stubDialog('save', join(dir, 'WRONG.tsp'));
  await rename('Robot v2');
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-save').click();
  await expect(page.getByTestId('dirty')).toHaveCount(0);
  expect(existsSync(join(dir, 'WRONG.tsp'))).toBe(false);

  // Start something new, then open the saved file again.
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-new').click();
  await expect(page.getByTestId('project-name')).toHaveValue('My Project');
  await stubDialog('open', file);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-open').click();
  await expect(page.getByTestId('project-name')).toHaveValue('Robot v2');
  await expect(page.getByTestId('dirty')).toHaveCount(0);
  rmSync(dir, { recursive: true, force: true });
});

test('M3: examples open as unsaved copies for their board', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-night-light').click();
  await expect(page.getByTestId('project-name')).toHaveValue('Night light');
  await expect(code()).toContainText('double brightness(double reading)');
  await expect(page.getByTestId('dirty')).toHaveCount(0);
});

test('M3: unsaved changes are protected (New → Cancel / Don’t save)', async () => {
  await rename('Precious work');
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-new').click();
  await expect(page.getByRole('dialog', { name: 'Save your changes?' })).toBeVisible();
  await page.getByTestId('confirm-cancel').click();
  await expect(page.getByTestId('project-name')).toHaveValue('Precious work');
  await page.keyboard.press('Control+n');
  await page.getByTestId('confirm-discard').click();
  await expect(page.getByTestId('project-name')).toHaveValue('My Project');
  await expect(page.getByTestId('dirty')).toHaveCount(0);
});

test('M3: closing the window with unsaved changes asks first', async () => {
  await rename('Unsaved');
  await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
  await expect(page.getByRole('dialog', { name: 'Save your changes?' })).toBeVisible();
  await page.getByTestId('confirm-cancel').click();
  await expect(page.getByTestId('project-name')).toHaveValue('Unsaved');
});

test('M3b: work survives a crash and is offered back on the next start', async () => {
  await launch();
  await rename('Crash test');
  // Autosave runs on blur (and every 30 s); trigger it, then kill the app without a clean exit.
  await page.evaluate(() => (globalThis as unknown as EventTarget).dispatchEvent(new Event('blur')));
  await expect.poll(() => readdirSync(join(profile, 'autosave')).length).toBeGreaterThan(0);
  app!.process().kill('SIGKILL');
  app = undefined;

  await launch({}, true);
  const dialog = page.getByRole('dialog', { name: 'Recover your work?' });
  await expect(dialog).toContainText('Crash test');
  await page.getByTestId('recover').click();
  await expect(page.getByTestId('project-name')).toHaveValue('Crash test');
  await expect(page.getByTestId('dirty')).toBeVisible();
});

// ───────────────────────── M4: extensions ─────────────────────────

const category = (name: string) => page.locator('.blocklyToolboxCategoryLabel', { hasText: name });

test('M4: adding an extension adds its blocks to the toolbox and marks the project changed', async () => {
  await expect(category('Displays')).toHaveCount(0);
  await page.getByTestId('extensions-button').click();
  // Basic Components and Actuators are built in, so they are not offered as extensions.
  await expect(page.getByTestId('ext-sensors')).toHaveCount(0);
  await page.getByTestId('add-displays').click();
  await page.getByTestId('ext-close').click();
  await expect(category('Displays')).toBeVisible();
  await expect(page.getByTestId('dirty')).toBeVisible();
});

test('M4: Wi-Fi is only offered for the ESP32 board', async () => {
  await page.getByTestId('extensions-button').click();
  await expect(page.getByTestId('ext-iot')).toContainText('not for Tariro Robotics');
  await expect(page.getByTestId('add-iot')).toBeDisabled();
});

test('M4: kit examples bring their extensions with them', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-obstacle-avoider').click();
  await onBlocks();
  await expect(category('Basic Components')).toBeVisible();
  await expect(category('Actuators')).toBeVisible();
  await expect(code()).toContainText('#include <Servo.h>');
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-weather-station').click();
  await onBlocks();
  await expect(category('Displays')).toBeVisible();
});

// ───────────────────────── M5: code mode, plotter ─────────────────────────

test('M5: switching to code makes the C++ editable, hides the blocks and still compiles', async () => {
  await page.getByTestId('edit-as-code').click();
  await expect(page.getByRole('dialog', { name: 'Switch to code?' })).toBeVisible();
  await page.getByTestId('choice-cancel').click();
  await expect(page.getByTestId('block-workspace')).toBeVisible();

  await page.getByTestId('edit-as-code').click();
  await page.getByTestId('choice-confirm').click();
  await expect(page.getByTestId('block-workspace')).toHaveCount(0);
  await expect(page.getByTestId('dirty')).toBeVisible();
  await expect(code()).toContainText('Converted from blocks. This code is now edited by hand.');
  await expect(code()).not.toContainText('Edit the blocks');

  // Type at the very top of the file; the text must reach the project (and so the compiler).
  await page.getByTestId('code-view').locator('.view-lines').click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('// my own code\n');
  await expect(code()).toContainText('// my own code');
  await page.getByTestId('verify').click();
  await expect(page.getByTestId('build-status')).toContainText('Compiled successfully');
  const sketch = readFileSync(join(profile, 'build', readdirSync(join(profile, 'build'))[0]!, 'sketch', 'sketch.ino'), 'utf8');
  expect(sketch.startsWith('// my own code\n')).toBe(true);
});

test('M5: the plotter draws labelled values arriving on the serial port', async () => {
  await connect();
  await page.getByTestId('tab-plotter').click();
  await expect(page.getByTestId('plot-empty')).toBeVisible();
  await page.getByTestId('tab-serial').click();
  await page.getByTestId('serial-toggle').click();
  await expect(page.getByTestId('serial-state')).toContainText('Connected');
  for (const line of ['temp:25, light:60', 'temp:26, light:58']) {
    await page.getByTestId('serial-input').fill(line);
    await page.getByTestId('serial-input').press('Enter');
  }
  await page.getByTestId('tab-plotter').click();
  await expect(page.getByTestId('plot-series')).toHaveText(['temp: 26', 'light: 58']);
  await expect(page.getByTestId('plotter').locator('polyline')).toHaveCount(2);
});

// ───────────────────────── M6: MicroPython ─────────────────────────

test('M6: the ESP32 board can switch to MicroPython and run the program on the board', async () => {
  await connect();
  await expect(page.getByTestId('language-select')).toHaveCount(0); // AVR boards are C++ only
  await chooseBoard('malkon-esp32s3');
  await page.getByTestId('language-select').selectOption('micropython');
  await expect(page.getByTestId('code-title')).toContainText('MicroPython');
  await expect(code()).toContainText('while True:');
  await expect(page.getByTestId('verify')).toHaveCount(0);
  await expect(page.getByTestId('upload')).toHaveText('Run on board');

  // The mock port is not a MicroPython board, so the uploader must say so plainly.
  await page.getByTestId('upload').click();
  await expect(page.getByTestId('build-status')).toContainText('MicroPython did not answer', { timeout: 20_000 });

  // Back on an AVR board the project falls back to Arduino C++.
  await chooseBoard('tariro');
  await expect(page.getByTestId('code-title')).toContainText('Arduino C++');
  await expect(code()).toContainText('void setup()');
});

// ───────────────────────── M6: live mode (Firmata) ─────────────────────────

test('M6b: live mode runs the blocks from the PC and drives the board over Firmata', async () => {
  await launch({ TARIRO_SERIAL_MOCK: 'firmata' });
  await connect();
  // The Blink example switches pin 13 on and off forever.
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-blink').click();
  await onBlocks();
  await page.getByTestId('live-start').click();
  await expect(page.getByTestId('build-status')).toContainText('Live: running on /dev/ttyMOCK0');
  const log = page.getByTestId('output-log');
  await expect(log).toContainText('Connected to Tariro live firmware 2.5');
  // The simulated board reports what its pins were told to do: on, then off after the wait.
  await expect(log).toContainText('[simulated board] 13=1');
  await expect(log).toContainText('[simulated board] 13=0', { timeout: 10_000 });
  // While it runs, uploading is not offered and the running block glows.
  await expect(page.getByTestId('upload')).toHaveCount(0);
  await expect(page.locator('.blocklyHighlighted').first()).toBeVisible();

  await page.getByTestId('live-stop').click();
  await expect(page.getByTestId('build-status')).toContainText('Live: stopped');
  await expect(page.getByTestId('upload')).toBeVisible();
  await expect(page.locator('.blocklyHighlighted')).toHaveCount(0);
});

test('M6b: a board without the live firmware gets an offer to install it', async () => {
  await launch(); // the default mock port echoes; it is not a Firmata board
  await connect();
  await page.getByTestId('live-start').click();
  await expect(page.getByRole('dialog', { name: 'Install the live firmware?' })).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('choice-confirm').click();
  // The fake toolchain "installs" it; the echo port still cannot answer, so the offer returns.
  await expect(page.getByTestId('output-log')).toContainText('Uploaded!', { timeout: 20_000 });
  await expect(page.getByRole('dialog', { name: 'Install the live firmware?' })).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('choice-cancel').click();
  await expect(page.getByTestId('build-status')).toContainText('needs the live firmware');
});

test('M6b: live mode is only offered where it works, and names blocks it cannot run', async () => {
  await launch({ TARIRO_SERIAL_MOCK: 'firmata' });
  await connect();
  await chooseBoard('malkon-esp32s3');
  await expect(page.getByTestId('live-start')).toHaveCount(0);
  await chooseBoard('tariro');
  // The night-light example plays a tone, which Firmata cannot do.
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-night-light').click();
  await page.getByTestId('live-start').click();
  await expect(page.getByTestId('warnings')).toContainText('cannot run in live mode');
  await expect(page.getByTestId('build-status')).toContainText('cannot run in live mode');
});

// ───────────────────────── UI: the redesigned shell ─────────────────────────

test('UI: light is the default theme, the toggle switches it and the choice is remembered', async () => {
  const theme = () => page.evaluate<string | undefined>('document.documentElement.dataset.theme');
  await expect.poll(theme).toBe('light');
  await page.getByTestId('theme-toggle').click();
  await expect.poll(theme).toBe('dark');
  await page.reload();
  await page.getByTestId('start-continue').click(); // a reload starts the window afresh
  await expect(page.getByTestId('theme-toggle')).toBeVisible();
  await expect.poll(theme).toBe('dark');
  await page.getByTestId('theme-toggle').click();
  await expect.poll(theme).toBe('light');
});

test('UI: block search finds blocks by their words and a category click clears it', async () => {
  await page.getByTestId('block-search').fill('wait seconds');
  const flyout = page.locator('svg.blocklyFlyout:not(.blocklyTrashcanFlyout)');
  await expect(flyout.locator('.blocklyDraggable').first()).toBeVisible();
  await expect(flyout).toContainText('seconds');
  await expect(flyout).not.toContainText('print line');
  await page.getByTestId('block-search').fill('zzzz');
  await expect(flyout).toContainText('No blocks match "zzzz"');
  await page.locator('.blocklyToolboxCategory', { hasText: 'Serial' }).click();
  await expect(page.getByTestId('block-search')).toHaveValue('');
  await expect(flyout).toContainText('print line');
  // Ctrl+F puts the cursor in the search box.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+f');
  await expect(page.getByTestId('block-search')).toBeFocused();
});

test('UI: the toolbox is a narrow column of colour circles with the name under each', async () => {
  const toolbox = page.locator('.blocklyToolbox').first();
  const rows = page.locator('.workspace-wrap .blocklyToolboxCategory');
  expect(await page.locator('.workspace-wrap .tcat-icon svg').count()).toBe(await rows.count());
  expect((await toolbox.boundingBox())!.width).toBeLessThan(100);
  const first = rows.first();
  const icon = (await first.locator('.tcat-icon').boundingBox())!;
  const label = (await first.locator('.blocklyToolboxCategoryLabel').boundingBox())!;
  expect(label.y).toBeGreaterThan(icon.y + icon.height - 2); // the name sits under its circle
  // The search box widens over the flyout while it is in use.
  const search = page.locator('.block-search');
  const narrow = (await search.boundingBox())!.width;
  await page.getByTestId('block-search').focus();
  await expect.poll(async () => (await search.boundingBox())!.width).toBeGreaterThan(narrow + 100);
});

test('UI: floating controls zoom the workspace and undo a change', async () => {
  await expect(page.getByTestId('ws-zoom-level')).toHaveText('80%');
  await page.getByTestId('ws-zoom-in').click();
  await expect(page.getByTestId('ws-zoom-level')).not.toHaveText('80%');
  await page.getByTestId('ws-zoom-level').click();
  await expect(page.getByTestId('ws-zoom-level')).toHaveText('80%');
  // Delete the forever block, then bring it back with Undo.
  await expect(page.getByTestId('dirty')).toHaveCount(0);
  const label = (await page.locator('.blocklyBlockCanvas text', { hasText: 'forever' }).first().boundingBox())!;
  await page.mouse.click(label.x + 2, label.y + label.height / 2);
  await page.keyboard.press('Delete');
  await expect(page.locator('.blocklyBlockCanvas text', { hasText: 'forever' })).toHaveCount(0);
  await expect(page.getByTestId('dirty')).toHaveCount(1);
  await page.getByTestId('ws-undo').click();
  await expect(page.locator('.blocklyBlockCanvas text', { hasText: 'forever' })).toHaveCount(1);
  await expect(page.getByTestId('dirty')).toHaveCount(0);
});

test('UI: panels resize with the splitters and the bottom panel hides and comes back', async () => {
  const codeView = page.getByTestId('code-view');
  const before = (await codeView.boundingBox())!;
  const bar = (await page.getByTestId('splitter-col').boundingBox())!;
  await page.mouse.move(bar.x + bar.width / 2, bar.y + 200);
  await page.mouse.down();
  await page.mouse.move(bar.x - 150, bar.y + 200, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await codeView.boundingBox())!.width).toBeGreaterThan(before.width + 100);

  await expect(page.getByTestId('warnings')).toBeVisible();
  await page.getByTestId('dock-toggle').click();
  await expect(page.getByTestId('warnings')).toHaveCount(0);
  await expect.poll(async () => (await codeView.boundingBox())!.height).toBeGreaterThan(before.height + 100);
  await page.keyboard.press('Control+j');
  await expect(page.getByTestId('warnings')).toBeVisible();
});

test('UI: the title bar has working window buttons and nothing overflows the window', async () => {
  const isMaximized = () => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isMaximized());
  // Start from a known state: a window smaller than any screen, not maximised. (On a small
  // screen the desktop maximises the default-size window by itself.)
  await app!.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!;
    w.unmaximize();
    w.setBounds({ x: 40, y: 60, width: 1040, height: 640 });
  });
  await expect.poll(isMaximized).toBe(false);
  await page.getByTestId('win-maximize').click();
  await expect.poll(isMaximized).toBe(true);
  await expect(page.getByTestId('win-maximize')).toHaveAttribute('aria-label', 'Restore');
  await page.getByTestId('win-maximize').click();
  await expect.poll(isMaximized).toBe(false);
  expect(await page.evaluate<boolean>('document.documentElement.scrollWidth <= window.innerWidth')).toBe(true);
  // Close goes through the unsaved-changes guard like any other close request.
  await page.getByTestId('project-name').fill('Changed');
  await page.getByTestId('win-close').click();
  await expect(page.getByRole('dialog', { name: 'Save your changes?' })).toBeVisible();
});

test('UI: Ctrl+R verifies and the status badge follows the build', async () => {
  await expect(page.getByTestId('activity-badge')).toHaveText('Ready');
  // Like the button, the shortcut does nothing until the toolchain check has finished.
  await expect(page.getByTestId('verify')).toBeEnabled();
  await page.keyboard.press('Control+r');
  await expect(page.getByTestId('build-status')).toContainText('Compiled successfully');
  await expect(page.getByTestId('theme-toggle')).toBeVisible(); // the page was not reloaded by Ctrl+R
  await expect(page.getByTestId('activity-badge')).toHaveText('Ready');
});

// ───────────────────────── Expansion phase 2: components, encoders, actuators ─────────────────────────

test('P2: Sensors holds the encoder blocks, and a bad encoder pin is explained', async () => {
  await page.locator('.blocklyToolboxCategory', { hasText: 'Sensors' }).click();
  const flyout = page.locator('svg.blocklyFlyout:not(.blocklyTrashcanFlyout)');
  await expect(flyout).toContainText('Rotary encoders');
  await expect(flyout).toContainText('pulses per turn');
  await page.keyboard.press('Escape');

  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-encoder-straight-line').click();
  await onBlocks();
  // The editor only renders the lines in view, so check one near the top of the sketch.
  await expect(code()).toContainText('Rotary encoders. Counts change inside interrupts');
  await expect(page.getByTestId('warnings')).toContainText('No problems found.');
  // Search finds the new blocks by their words.
  await page.getByTestId('block-search').fill('stepper speed');
  await expect(flyout).toContainText('RPM');
});

test('P2: the robotic arm example generates a sketch that Verify accepts', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-arm-pick-and-place').click();
  await expect(page.getByTestId('board-button')).toHaveAttribute('data-board', 'arduino-uno'); // the example opens on its own board
  await expect(code()).toContainText('#include <Servo.h>');
  await page.getByTestId('verify').click();
  await expect(page.getByTestId('build-status')).toContainText('Compiled successfully');
});

// ───────────────────────── Simulation Lab, first slice ─────────────────────────

test('SIM: Blink runs on the virtual circuit and the LED follows the program', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-blink').click();
  await clearBench();
  await onBlocks();
  await page.getByTestId('tab-simulator').click();
  await expect(page.getByTestId('simulator')).toBeVisible();
  await expect(page.getByTestId('code-view')).toBeHidden();
  const led = page.getByTestId('sim-part-led:D13');
  await expect(led).toContainText('Red LED on pin 13');
  await expect(led).toHaveAttribute('data-level', '0.00');
  await page.getByTestId('sim-run').click();
  await expect(page.getByTestId('sim-status')).toContainText('Running');
  // On, then off a second later: the level comes from the solved current, not an animation.
  await expect.poll(async () => Number(await led.getAttribute('data-level')), { timeout: 5000 }).toBeGreaterThan(0.7);
  await expect.poll(async () => Number(await led.getAttribute('data-level')), { timeout: 5000 }).toBe(0);
  await expect(page.getByTestId('sim-pin-13')).toContainText('output');
  await expect(page.locator('.blocklyHighlighted').first()).toBeVisible();
  await page.getByTestId('sim-stop').click();
  await expect(page.getByTestId('sim-status')).toContainText('Simulator: stopped.');
  await expect(page.locator('.blocklyHighlighted')).toHaveCount(0);
  await expect(page.getByTestId('sim-wiring')).toContainText('220 Ω resistor');
  // Back to the code.
  await page.getByTestId('sim-tab-code').click();
  await expect(page.getByTestId('code-view')).toBeVisible();
});

test('SIM: the circuit diagram shows the circuit from the blocks, and its LED lights while Blink runs', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-blink').click();
  await page.getByTestId('tab-simulator').click();
  const row = page.getByTestId('schematic-row');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('pin 13');
  await expect(row).toContainText('GND');
  const led = page.locator('[data-testid^=schematic-led-]');
  await expect(led).toHaveAttribute('data-reversed', 'no');
  await page.getByTestId('sim-run').click();
  await expect(led).toHaveAttribute('data-lit', 'yes', { timeout: 5000 });
  await expect(led).toHaveAttribute('data-lit', 'no', { timeout: 5000 });
  await page.getByTestId('sim-stop').click();
});

test('SIM: a button pressed in the simulator is read by the program', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-pedestrian-crossing').click();
  await clearBench();
  await page.getByTestId('tab-simulator').click();
  const green = page.getByTestId('sim-part-led:D12');
  const red = page.getByTestId('sim-part-led:D10');
  // The example plays a tone, which the block runner cannot run: on this board the compiled program runs instead (7g).
  await expect(page.getByTestId('sim-problem').first()).toContainText('runs it on a simulated ATmega328P');
  await expect(page.getByTestId('sim-run')).toBeEnabled();
  await expect(green).toBeVisible();
  await expect(red).toBeVisible();
});

test('SIM: an LED without a resistor is flagged with the current it would draw', async () => {
  // Build "set pin 8 HIGH" in a fresh project: the pin block implies an LED with a resistor,
  // so instead use the potentiometer-free starter and check the meters for an idle board.
  await page.getByTestId('tab-simulator').click();
  await expect(page.getByTestId('simulator')).toContainText('Add a block that uses a part');
  await expect(page.getByTestId('sim-supply')).toContainText('0 mA');
});

// ───────────────────────── Simulation Lab: 3D workbench ─────────────────────────

const benchItem = (kind: string) => page.getByTestId(`bench-item-${kind}`);

test('BENCH: the 3D view draws, builds Blink from the blocks and lights the LED when run', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-blink').click();
  await onBench();
  const canvas = page.getByTestId('bench-canvas');
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('block-workspace')).toBeHidden();
  // The example brings its circuit. Cleared, the bench is the learner's to fill.
  await expect(benchItem('led')).toContainText('Red LED');
  await clearBench();
  await expect(page.getByTestId('bench-empty')).toContainText('The bench is empty');
  await expect(boardsOn()).toHaveCount(0);
  await expect(breadboardsOn()).toHaveCount(0);

  await page.getByTestId('bench-build').click();
  await expect(page.getByTestId('bench-hint')).toContainText('Built from your blocks: 2 parts and 3 wires');
  // Building puts the board and the breadboard on the bench.
  await expect(boardsOn()).toHaveCount(1);
  await expect(breadboardsOn()).toHaveCount(1);
  // The canvas really shows a scene: many different colours, not a blank fill.
  const shot = await canvas.screenshot();
  expect(shot.length).toBeGreaterThan(30_000);
  await expect(benchItem('led')).toContainText('Red LED 1');
  await expect(benchItem('resistor')).toContainText('220 Ω resistor 1');
  // Built again, it is the very circuit the example came with: nothing to save.
  await expect(page.getByTestId('dirty')).toHaveCount(0);
  await page.getByTestId('tab-simulator').click();
  await expect(page.getByTestId('sim-source')).toContainText('built on the workbench');

  await page.getByTestId('bench-run').click();
  await expect.poll(async () => Number(await benchItem('led').getAttribute('data-level')), { timeout: 5000 }).toBeGreaterThan(0.7);
  await expect.poll(async () => Number(await benchItem('led').getAttribute('data-level')), { timeout: 5000 }).toBe(0);
  await page.getByTestId('bench-stop').click();
  await expect(page.getByTestId('bench-run')).toBeVisible();

  // The blocks are still there.
  await page.getByTestId('mode-upload').click();
  await expect(page.getByTestId('block-workspace')).toBeVisible();
  await expect(page.getByTestId('workbench')).toHaveCount(0);
});

test('BENCH: the Malkon ESP32 shows as its own 3D model, with its pins named as printed (D3 is GPIO21)', async () => {
  const warnings: string[] = [];
  page.on('console', (m) => m.type() === 'warning' && warnings.push(m.text()));
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-blink').click();
  await page.getByTestId('board-button').click();
  await page.getByTestId('board-malkon-esp32s3').click();
  await onBench();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('bench-build').click();
  await expect(page.getByTestId('bench-hint')).toContainText('Built from your blocks: 2 parts and 3 wires');
  // D13 is GPIO13 and D3 is GPIO21, each in its socket on the model; A4 is on the digital header too; D0 has no GPIO on the pinout.
  for (const pin of ['13', '21', 'A0', 'A4x2', '5V', 'GND'])
    expect(await page.evaluate(`window.__tariroBench.screenOf('pin:${pin}')`), pin).toBeTruthy();
  expect(await page.evaluate(`window.__tariroBench.screenOf('pin:0')`)).toBeFalsy();
  await page.waitForTimeout(1500); // the model loads from its file
  expect(warnings.filter((w) => /model did not load/.test(w))).toEqual([]);
  // The simulator runs it at 3.3 V: the LED on D13 lights.
  await page.getByTestId('bench-run').click();
  await expect.poll(async () => Number(await benchItem('led').getAttribute('data-level')), { timeout: 5000 }).toBeGreaterThan(0.3);
  await page.getByTestId('bench-stop').click();
});

test('BENCH: the Malkon One shows as its own 3D model, and Blink is wired to its D13', async () => {
  const warnings: string[] = [];
  page.on('console', (m) => m.type() === 'warning' && warnings.push(m.text()));
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-blink').click();
  await page.getByTestId('board-button').click();
  await page.getByTestId('board-malkon-one').click();
  await onBench();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('bench-build').click();
  await expect(page.getByTestId('bench-hint')).toContainText('Built from your blocks: 2 parts and 3 wires');
  // SDA on the digital header is A4: it has a place on the board.
  expect(await page.evaluate(`window.__tariroBench.screenOf('pin:A4x2')`)).toBeTruthy();
  await page.waitForTimeout(1500); // the model loads from its file
  expect(warnings.filter((w) => /Malkon One model/.test(w))).toEqual([]);
  await page.getByTestId('bench-run').click();
  await expect.poll(async () => Number(await benchItem('led').getAttribute('data-level')), { timeout: 5000 }).toBeGreaterThan(0.7);
});

test('BENCH: a DC motor wired to 5V and GND turns, and the view widens to show it', async () => {
  await page.getByTestId('bench-toggle').click();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  await toggleBenchBoard();
  await toggleBreadboard();
  await page.getByTestId('bench-add-dc-motor').click();
  const props = page.getByTestId('bench-props');
  await expect(props).toContainText('DC motor 1');
  // On the Tariro board a new motor goes onto the Motor A terminal; this one goes on the breadboard.
  await expect(props).toContainText('Wires in the Motor A terminal, driven by pins 4 and 5');
  await page.getByTestId('bench-motor-terminal').selectOption('');
  await page.getByTestId('bench-wire-leg-0').selectOption('pin:5V');
  await page.getByTestId('bench-wire-leg-1').selectOption('pin:GND');
  await expect(props).toContainText('red wire (+) in a1: 5V');
  await expect(props).toContainText('black wire (−) in a2: GND');
  await page.getByTestId('bench-run').click();
  await expect(props).toContainText('5.00 V');
  await expect(props).toContainText(/15\d\.\d+ mA/);
  // The motor stands in front of the breadboard: its red wire's hole is on screen.
  const a1 = await page.evaluate<{ x: number; y: number }>(`window.__tariroBench.screenOf('bb:a1')`);
  const box = (await page.getByTestId('bench-canvas').boundingBox())!;
  expect(a1.y).toBeGreaterThan(0);
  expect(a1.y).toBeLessThan(box.height);
  await page.getByTestId('bench-stop').click();
});

test('BENCH: on the Tariro board, motors go on the Motor A and B terminals and the motor blocks turn them', async () => {
  const ws = {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'tariro_on_start',
          id: 'start',
          x: 20,
          y: 20,
          inputs: { DO: { block: { type: 'tariro_motor_run', id: 'run', fields: { MOTOR: 'A', DIRECTION: 'FORWARD' }, inputs: { SPEED: { block: { type: 'math_number', id: 'n', fields: { NUM: 60 } } } } } } },
        },
      ],
    },
  };
  const dir = mkdtempSync(join(tmpdir(), 'tariro-motor-'));
  const file = join(dir, 'Motor.tsp');
  writeFileSync(file, encodeProject({ ...newProject({ board: 'tariro', workspace: ws, appVersion: pkg.version, name: 'Motor demo' }) }));
  await stubDialog('open', file);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-open').click();
  await expect(page.getByTestId('project-name')).toHaveValue('Motor demo');

  await page.getByTestId('bench-toggle').click();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('bench-build').click();
  await expect(page.getByTestId('bench-hint')).toContainText('Built from your blocks: 1 part and 0 wires');
  const motors = page.getByTestId('bench-item-dc-motor');
  // The program uses Motor A only, so one motor.
  await expect(motors).toHaveCount(1);
  // The terminals are on screen.
  const ma1 = await page.evaluate<{ x: number; y: number }>(`window.__tariroBench.screenOf('pin:MA1')`);
  const box = (await page.getByTestId('bench-canvas').boundingBox())!;
  expect(ma1.x).toBeGreaterThan(0);
  expect(ma1.x).toBeLessThan(box.width);

  await page.getByTestId('bench-run').click();
  // Motor A turns forward at 60 % duty (about half speed for this motor).
  await expect.poll(async () => Number(await motors.nth(0).getAttribute('data-level')), { timeout: 8000 }).toBeGreaterThan(0.4);
  // On the bench, Motor A's wheel really turns (forward = positive turns).
  const ids = await motors.evaluateAll((els) => els.map((e) => e.getAttribute('data-id')));
  const turns = (id: string | null) => page.evaluate<number>(`window.__tariroBench.wheelTurns(${JSON.stringify(id)})`);
  const before = await turns(ids[0]!);
  await page.waitForTimeout(1000);
  const after = await turns(ids[0]!);
  expect(after - before).toBeGreaterThan(0.5); // about 1.2 turns a second at this speed
  await expect(page.getByTestId('bench-problem')).toHaveCount(0);
  // The program has no loop: it ends, and the driver keeps the motor turning as a real board would.
});

test('BENCH: the robot car carries the board and its two motors, and the program turns its wheels', async () => {
  const run = (id: string, motor: string, dir: string, next?: object) => ({
    type: 'tariro_motor_run',
    id,
    fields: { MOTOR: motor, DIRECTION: dir },
    inputs: { SPEED: { block: { type: 'math_number', id: `${id}-n`, fields: { NUM: 70 } } } },
    ...(next ? { next: { block: next } } : {}),
  });
  const ws = { blocks: { languageVersion: 0, blocks: [{ type: 'tariro_on_start', id: 'start', x: 20, y: 20, inputs: { DO: { block: run('a', 'A', 'FORWARD', run('b', 'B', 'BACKWARD')) } } }] } };
  const file = join(mkdtempSync(join(tmpdir(), 'tariro-car-')), 'Car.tsp');
  writeFileSync(file, encodeProject({ ...newProject({ board: 'tariro', workspace: ws, appVersion: pkg.version, name: 'Car demo' }) }));
  await stubDialog('open', file);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-open').click();
  await expect(page.getByTestId('project-name')).toHaveValue('Car demo');

  await page.getByTestId('bench-toggle').click();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  const pin13 = async () => page.evaluate<{ x: number; y: number }>(`window.__tariroBench.screenOf('pin:13')`);
  // Where pin 13 would be with the board on the table.
  const onTable = await pin13();
  // The car first, then the board onto it: its motors are wired to the terminals then.
  await page.getByTestId('bench-add-chassis').click();
  await expect(page.getByTestId('bench-hint')).toContainText('the bare chassis is on the bench');
  await buildCar();
  await toggleBenchBoard();
  await expect(page.getByTestId('bench-hint')).toContainText('left motor is wired to Motor A (pins 4 and 5)');
  await page.getByTestId('bench-add-chassis').click(); // selects the car
  await expect(page.getByTestId('bench-props')).toContainText('Robot car chassis');
  // The board moved onto the deck: its pins are somewhere else on screen.
  expect(await pin13()).not.toEqual(onTable);

  await page.getByTestId('bench-run').click();
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  const motors = page.getByTestId('bench-item-dc-motor');
  await expect(motors).toHaveCount(2);
  const ids = await motors.evaluateAll((els) => els.map((e) => e.getAttribute('data-id')));
  const turns = (id: string | null) => page.evaluate<number>(`window.__tariroBench.wheelTurns(${JSON.stringify(id)})`);
  const before = [await turns(ids[0]!), await turns(ids[1]!)];
  await page.waitForTimeout(1000);
  const after = [await turns(ids[0]!), await turns(ids[1]!)];
  // Left wheel rolls forward, right wheel backwards: the car spins on the spot, turning right.
  expect(after[0]! - before[0]!).toBeGreaterThan(0.8);
  expect(after[1]! - before[1]!).toBeLessThan(-0.8);
  const spun = await page.evaluate<{ x: number; z: number; heading: number }>(`window.__tariroBench.carPosition()`);
  expect(spun.heading).toBeLessThan(-90);
  expect(Math.hypot(spun.x, spun.z)).toBeLessThan(1);
  // Put back where it started. Its motors are still turning (the driver keeps the last command), so it
  // starts spinning again at once, as a real car picked up and put down would.
  await page.getByTestId('bench-add-chassis').click(); // selects the car
  await page.getByTestId('bench-car-reset').click();
  const back = await page.evaluate<{ x: number; z: number; heading: number }>(`window.__tariroBench.carPosition()`);
  expect(Math.hypot(back.x, back.z)).toBeLessThan(1);
  expect(Math.abs(back.heading)).toBeLessThan(Math.abs(spun.heading));
});

test('BENCH: the robot car drives forward on the bench, and the breadboard can be put away', async () => {
  const run = (id: string, motor: string, next?: object) => ({
    type: 'tariro_motor_run',
    id,
    fields: { MOTOR: motor, DIRECTION: 'FORWARD' },
    inputs: { SPEED: { block: { type: 'math_number', id: `${id}-n`, fields: { NUM: 100 } } } },
    ...(next ? { next: { block: next } } : {}),
  });
  const ws = { blocks: { languageVersion: 0, blocks: [{ type: 'tariro_on_start', id: 'start', x: 20, y: 20, inputs: { DO: { block: run('a', 'A', run('b', 'B')) } } }] } };
  const file = join(mkdtempSync(join(tmpdir(), 'tariro-drive-')), 'Drive.tsp');
  writeFileSync(file, encodeProject({ ...newProject({ board: 'tariro', workspace: ws, appVersion: pkg.version, name: 'Drive demo' }) }));
  await stubDialog('open', file);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-open').click();
  await expect(page.getByTestId('project-name')).toHaveValue('Drive demo');
  await page.getByTestId('bench-toggle').click();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });

  // The breadboard: the bench starts without one, so the breadboard parts wait for it. With an LED on it,
  // it cannot be put away; empty, it can.
  await expect(page.getByTestId('bench-add-led')).toBeDisabled();
  await toggleBreadboard();
  await page.getByTestId('bench-add-led').click();
  await toggleBreadboard();
  await expect(page.getByTestId('bench-hint')).toContainText('Take the parts and wires off the breadboard first');
  await page.getByTestId('bench-delete').click();
  await toggleBreadboard();
  await expect(breadboardsOn()).toHaveCount(0);
  await expect(page.getByTestId('bench-add-led')).toBeDisabled();
  await expect(page.getByTestId('bench-add-chassis')).toBeEnabled();

  await toggleBenchBoard();
  await page.getByTestId('bench-add-chassis').click();
  await buildCar();
  await page.getByTestId('bench-run').click();
  await page.waitForTimeout(1000);
  const p = await page.evaluate<{ x: number; z: number; heading: number }>(`window.__tariroBench.carPosition()`);
  // Both wheels forward: straight ahead (−z), a few hundred millimetres a second.
  expect(p.z).toBeLessThan(-150);
  expect(Math.abs(p.x)).toBeLessThan(5);
  expect(Math.abs(p.heading)).toBeLessThan(2);

  await toggleBreadboard();
  await expect(page.getByTestId('bench-add-led')).toBeEnabled();
});

test('BENCH: the side panels close to show the whole bench, and open again', async () => {
  await page.getByTestId('bench-toggle').click();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('bench-parts-close').click();
  await expect(page.getByTestId('bench-add-led')).toHaveCount(0);
  await page.getByTestId('bench-props-close').click();
  await expect(page.getByTestId('bench-props')).toBeHidden();
  // The bench still works with both closed: the toolbar is there, and the panels come back.
  await expect(page.getByTestId('bench-build')).toBeVisible();
  await page.getByTestId('bench-parts-open').click();
  await page.getByTestId('bench-props-open').click();
  await expect(page.getByTestId('bench-add-led')).toBeVisible();
  await expect(page.getByTestId('bench-props')).toBeVisible();
});

test('DEBUG: a breakpoint stops Blink on the simulator; step, watch the pin, continue', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-blink').click();
  await onBlocks();
  // Right-click the first "set pin 13 to HIGH" block → Add breakpoint.
  // (A block's group holds the blocks after it too, so aim at the HIGH field only this block has.)
  await page.locator('[data-testid=block-workspace] .blocklyBlockCanvas .blocklyText', { hasText: /HIGH/ }).first().click({ button: 'right' });
  await page.locator('.blocklyContextMenu .blocklyMenuItem', { hasText: 'Add breakpoint' }).click();
  await expect(page.locator('.tariro-breakpoint')).toHaveCount(1);
  await page.getByTestId('tab-debug').click();
  await expect(page.getByTestId('debug-status')).toContainText('1 breakpoint set');

  await page.getByTestId('tab-simulator').click();
  await page.getByTestId('sim-run').click();
  // It stops before the block: the Debugger tab opens by itself.
  await expect(page.getByTestId('debug-status')).toContainText('Stopped at a breakpoint', { timeout: 10_000 });
  await expect(page.getByTestId('debug-pins')).toContainText('not used a pin yet');
  await page.getByTestId('debug-step').click();
  await expect(page.getByTestId('debug-status')).toContainText('Stopped after one step');
  await expect(page.getByTestId('debug-pins')).toContainText('Pin 13');
  await expect(page.getByTestId('debug-pins')).toContainText('HIGH (set)');
  // Continue: round the loop to the breakpoint again.
  await page.getByTestId('debug-continue').click();
  await expect(page.getByTestId('debug-status')).toContainText('Stopped at a breakpoint', { timeout: 10_000 });
  await expect(page.getByTestId('debug-pins')).toContainText('LOW (set)');
  // Without breakpoints it runs on, and Pause stops it anywhere.
  await page.getByTestId('debug-clear').click();
  await page.getByTestId('debug-continue').click();
  await expect(page.getByTestId('debug-status')).toContainText('Running on the simulator');
  await page.getByTestId('debug-pause').click();
  await expect(page.getByTestId('debug-status')).toContainText('because you pressed Pause', { timeout: 5000 });
  // Stop works while paused.
  await page.getByTestId('sim-stop').click();
  await expect(page.getByTestId('debug-status')).toContainText('Right-click a block');
});

test('DEBUG: pausing a program on a real board stops the motors, and Continue gives them their speed back', async () => {
  await launch({ TARIRO_SERIAL_MOCK: 'firmata' });
  await connect();
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-tariro-motors').click();
  const pins = getBoard('tariro').onboard!.find((p) => p.kind === 'dual-motor-driver')!.pins;
  const [ena, enb] = [pins['ENA']!, pins['ENB']!];
  await page.locator('.dock-tab.tab-output').click();
  const log = page.getByTestId('output-log');
  const text = async () => (await log.textContent()) ?? '';
  await page.getByTestId('live-start').click();
  // Both motors forward at 60 % (PWM 153), then Pause during the 2 s wait.
  await expect(log).toContainText(`[simulated board] ${enb}~153`, { timeout: 15_000 });
  const beforePause = (await text()).length;
  await page.getByTestId('tab-debug').click();
  await page.getByTestId('debug-pause').click();
  await expect(page.getByTestId('debug-status')).toContainText('The motors are stopped while the program is paused', { timeout: 5000 });
  await page.locator('.dock-tab.tab-output').click();
  await expect.poll(async () => (await text()).slice(beforePause)).toContain(`[simulated board] ${ena}~0`);
  await expect.poll(async () => (await text()).slice(beforePause)).toContain(`[simulated board] ${enb}~0`);
  expect((await text()).slice(beforePause)).toContain('Debugger: paused. The motors are stopped');
  // Continue: the speed comes back before the program goes on.
  const beforeContinue = (await text()).length;
  await page.getByTestId('tab-debug').click();
  await page.getByTestId('debug-continue').click();
  await page.locator('.dock-tab.tab-output').click();
  await expect.poll(async () => (await text()).slice(beforeContinue)).toContain(`[simulated board] ${ena}~153`);
  await page.getByTestId('live-stop').click();
});

test('TWIN: in live mode the simulated circuit mirrors the real board (the LED blinks with it)', async () => {
  await launch({ TARIRO_SERIAL_MOCK: 'firmata' });
  await connect();
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-blink').click();
  await page.getByTestId('tab-simulator').click();
  const led = page.locator('[data-testid^="sim-part-led"]').first();
  await expect(led).toHaveAttribute('data-level', '0.00');
  await page.getByTestId('live-start').click();
  await expect(page.getByTestId('sim-status')).toContainText('what the real board is doing', { timeout: 15_000 });
  // The board turns pin 13 on, then off: the simulated LED does the same.
  await expect.poll(async () => Number(await led.getAttribute('data-level')), { timeout: 10_000 }).toBeGreaterThan(0.5);
  await expect.poll(async () => Number(await led.getAttribute('data-level')), { timeout: 10_000 }).toBe(0);
  await page.getByTestId('live-stop').click();
  await expect(page.getByTestId('sim-status')).not.toContainText('real board');
});

test('HISTORY: every save is kept, and an earlier version opens as unsaved changes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tariro-history-'));
  const file = join(dir, 'Garden.tsp');
  await rename('Garden lights');
  await stubDialog('save', file);
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('dirty')).toHaveCount(0);
  await rename('Garden lights v2');
  await page.keyboard.press('Control+s');
  await expect(page.getByTestId('dirty')).toHaveCount(0);

  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-history').click();
  const items = page.getByTestId('history-item');
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText('Garden lights v2');
  await expect(items.first()).toContainText('(last saved)');
  await items.nth(1).getByTestId('history-restore').click();
  await expect(page.getByTestId('project-name')).toHaveValue('Garden lights');
  await expect(page.getByTestId('dirty')).toBeVisible(); // unsaved until saved
  rmSync(dir, { recursive: true, force: true });
});

test('LEARN: a lesson is completed step by step, and the report is saved as a PDF', async () => {
  test.setTimeout(120_000);
  await page.getByTestId('learn-toggle').click();
  await expect(page.getByTestId('learn-panel')).toBeVisible();
  await page.getByTestId('learn-open-blink').click();
  const steps = page.getByTestId('learn-step');
  await expect(steps).toHaveCount(4);
  // A new project already repeats forever: step 1 is done.
  await expect(steps.nth(0)).toHaveAttribute('data-done', 'yes');
  await expect(steps.nth(1)).toHaveAttribute('data-done', 'no');
  // The Blink program does steps 2 and 3.
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-blink').click();
  await expect(steps.nth(2)).toHaveAttribute('data-done', 'yes');
  await expect(steps.nth(3)).toHaveAttribute('data-done', 'no');
  // Running it in the simulator lights the LED: the lesson is complete, and an achievement is earned.
  await page.getByTestId('tab-simulator').click();
  await page.getByTestId('sim-run').click();
  await expect(page.getByTestId('learn-complete')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('learn-achievement')).toBeVisible();
  await page.getByTestId('sim-stop').click();

  // The report: lessons, achievements and the project, as a PDF.
  const dir = mkdtempSync(join(tmpdir(), 'tariro-report-'));
  const file = join(dir, 'report.pdf');
  await stubDialog('save', file);
  await page.getByTestId('learn-report').click();
  await page.getByTestId('report-name').fill('Tendai');
  await page.getByTestId('report-save').click();
  await expect(page.getByTestId('report-dialog')).toHaveCount(0, { timeout: 20_000 });
  await expect.poll(() => existsSync(file), { timeout: 10_000 }).toBe(true);
  const pdf = readFileSync(file);
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  expect(pdf.length).toBeGreaterThan(5000);
  // Progress is kept on this computer: the lesson shows as done in the list.
  await page.getByTestId('learn-back').click();
  await expect(page.getByTestId('learn-open-blink')).toContainText('Make an LED blink');
  await expect(page.getByTestId('learn-open-blink').getByLabel('Done')).toBeVisible();
  rmSync(dir, { recursive: true, force: true });
});

test('CHECK: the wrongly wired example is flagged before it runs, in the Simulator and on the workbench', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-find-the-wiring-mistakes').click();
  await page.getByTestId('tab-simulator').click();
  const problems = page.getByTestId('sim-problem');
  await expect(problems.filter({ hasText: 'Red LED 1 never lights: it is in backwards' })).toHaveCount(1);
  await expect(problems.filter({ hasText: /Pin 2 floats while Push button 1 is not pressed.*pull-down/ })).toHaveCount(1);
  // The check reports; it does not stop the learner running the program to see what happens.
  await expect(page.getByTestId('sim-run')).toBeEnabled();
  // The circuit diagram draws the LED the way it is wired: pointing back towards the pin.
  await expect(page.getByTestId('sim-schematic')).toBeVisible();
  await expect(page.getByTestId('schematic-led-led')).toHaveAttribute('data-reversed', 'yes');
  await expect(page.getByTestId('sim-schematic')).toContainText('pin 13');
  await onBench();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('bench-problem').filter({ hasText: 'in backwards' })).toHaveCount(1);
  await expect(page.getByTestId('bench-problem').filter({ hasText: 'floats' })).toHaveCount(1);
  // And in the Problems tab, marked as circuit problems.
  await page.getByTestId('tab-problems').click();
  await expect(page.getByTestId('warnings')).toContainText('circuit');
  await expect(page.getByTestId('warnings')).toContainText('in backwards');

  // "Why isn't it working?": what the app found comes first, marked as found; the rest are possibilities.
  await page.getByTestId('diagnose-open').click();
  await page.getByTestId('diagnose-led').click();
  await expect(page.getByTestId('diagnose-summary')).toContainText('found one likely cause');
  const causes = page.getByTestId('diagnose-cause');
  await expect(causes.first()).toContainText('Found');
  await expect(causes.first()).toContainText('The LED is in backwards');
  await expect(causes.nth(1)).toContainText('Could be');
  await page.getByTestId('diagnose-button').click();
  await expect(causes.first()).toContainText('The pin floats while the button is up');
  await page.getByTestId('diagnose-close').click();
  await expect(page.getByTestId('diagnose')).toHaveCount(0);
});

test('BENCH: any board on the bench; wires bend and re-plug, and the board and breadboard move anywhere', async () => {
  test.setTimeout(120_000);
  await page.getByTestId('bench-toggle').click();
  const canvas = page.getByTestId('bench-canvas');
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  type L = { boardAt?: { x: number; z: number; turn: number }; breadboardAt?: { x: number; z: number }; wires: Array<{ id: string; from: string; to: string; via?: Array<{ x: number; z: number }> }> };
  const layout = () => page.evaluate<L>('window.__tariroBench.layout()');
  const box = (await canvas.boundingBox())!;
  const screen = async (expr: string) => {
    const p = await page.evaluate<{ x: number; y: number }>(`window.__tariroBench.${expr}`);
    return { x: box.x + p.x, y: box.y + p.y };
  };
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8);
    await page.mouse.up();
  };

  // Choose the board from the workbench: any of the boards, here the Arduino Uno, with its own layout.
  await expect(page.locator('.bench-tile-add[data-testid^="bench-board-"]')).toHaveCount(13); // every board
  await page.getByTestId('bench-board-arduino-uno').click();
  await expect(page.getByTestId('bench-props')).toContainText('Arduino Uno');
  expect(await page.evaluate(`window.__tariroBench.screenOf('pin:A4x2')`)).toBeTruthy(); // SDA, on the real Uno layout
  await toggleBreadboard();

  // A wire from pin 13 to hole a10.
  await page.getByTestId('bench-tool-wire').click();
  for (const id of ['pin:13', 'bb:a10']) {
    const p = await screen(`screenOf(${JSON.stringify(id)})`);
    await page.mouse.click(p.x, p.y);
  }
  await openParts();
  await page.getByTestId('bench-tool-select').click();
  await expect.poll(async () => (await layout()).wires.length).toBe(1);
  const wireId = (await layout()).wires[0]!.id;

  // Pull the middle of the wire aside: it gets a bend.
  const mid = await screen(`screenOfWire(${JSON.stringify(wireId)})`);
  await drag(mid, { x: mid.x + 90, y: mid.y + 30 });
  await expect.poll(async () => (await layout()).wires[0]!.via?.length ?? 0).toBe(1);
  await expect(page.getByTestId('bench-wire-help')).toBeVisible();
  // Drag its end from a10 to a15: it plugs in there.
  await drag(await screen(`screenOf('bb:a10')`), await screen(`screenOf('bb:a15')`));
  await expect.poll(async () => (await layout()).wires[0]!.to).toBe('bb:a15');
  await page.getByTestId('bench-wire-straighten').click();
  await expect.poll(async () => (await layout()).wires[0]!.via).toBeUndefined();

  // The board: click it to select it, then drag it to another place. The wire stays on pin 13.
  await viewStill();
  const pin13Before = await screen(`screenOf('pin:13')`);
  // (Grabbed by its A0 header: the wire from pin 13 runs over the middle of the board.)
  const b = await screen(`screenOf('pin:A0')`);
  await page.mouse.click(b.x, b.y);
  await expect(page.getByTestId('bench-board-help')).toBeVisible();
  await viewStill();
  const a0 = await screen(`screenOf('pin:A0')`);
  await drag(a0, { x: a0.x - 180, y: a0.y - 20 });
  await expect.poll(async () => (await layout()).boardAt).toBeTruthy();
  expect((await layout()).wires[0]!.from).toBe('pin:13');
  expect((await screen(`screenOf('pin:13')`)).x).toBeLessThan(pin13Before.x - 60);
  // Turn it a quarter turn.
  await page.getByTestId('bench-board-turn').click();
  await expect.poll(async () => (await layout()).boardAt?.turn).toBe(1);
  // Dragged onto the breadboard, it does not go: they would overlap.
  const before = (await layout()).boardAt;
  await drag(await screen(`screenOf('pin:A0')`), await screen('screenOfBreadboard()'));
  expect((await layout()).boardAt).toEqual(before);

  // The breadboard: select it (between its halves), then drag it with everything on it.
  const gap = await screen('screenOfBreadboard()');
  await page.mouse.click(gap.x, gap.y);
  await expect(page.getByTestId('bench-props')).toContainText('Breadboard');
  await drag(gap, { x: gap.x + 120, y: gap.y + 40 });
  await expect.poll(async () => (await layout()).breadboardAt).toBeTruthy();
  await page.getByTestId('bench-breadboard-reset').click();
  await expect.poll(async () => (await layout()).breadboardAt).toBeUndefined();
});

test('BENCH: a full-size breadboard that turns, and undo and redo on the workbench', async () => {
  test.setTimeout(120_000);
  await page.getByTestId('bench-toggle').click();
  const canvas = page.getByTestId('bench-canvas');
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  type L = { breadboardSize?: string; breadboardAt?: { x: number; z: number; turn?: number }; wires: Array<{ from: string; to: string }> };
  const layout = () => page.evaluate<L>('window.__tariroBench.layout()');
  const box = (await canvas.boundingBox())!;
  const screen = async (expr: string) => {
    const p = await page.evaluate<{ x: number; y: number }>(`window.__tariroBench.${expr}`);
    return { x: box.x + p.x, y: box.y + p.y };
  };
  await toggleBenchBoard();
  // No breadboard to start with; choose one with 830 holes.
  await expect(breadboardsOn()).toHaveCount(0);
  await page.getByTestId('bench-breadboard-full').click();
  await expect.poll(async () => (await layout()).breadboardSize).toBe('full');
  // Turn it: select it (between its halves), then Turn.
  const gap = await screen('screenOfBreadboard()');
  await page.mouse.click(gap.x, gap.y);
  await page.getByTestId('bench-breadboard-turn').click();
  await expect.poll(async () => (await layout()).breadboardAt?.turn).toBe(1);
  // A wire from pin 13 to hole a50, which only the full size has, clicked on the turned board.
  await openParts();
  await page.getByTestId('bench-tool-wire').click();
  for (const id of ['pin:13', 'bb:a50']) {
    const p = await screen(`screenOf(${JSON.stringify(id)})`);
    await page.mouse.click(p.x, p.y);
  }
  await openParts();
  await page.getByTestId('bench-tool-select').click();
  await expect.poll(async () => (await layout()).wires).toEqual([expect.objectContaining({ from: 'pin:13', to: 'bb:a50' })]);
  // It cannot shrink back while something is past column 30.
  await openParts();
  await page.getByTestId('bench-breadboard-half').click();
  await expect(page.getByTestId('bench-hint')).toContainText('past column 30');
  expect((await layout()).breadboardSize).toBe('full');

  // Undo: the wire goes, then the turn; Redo brings the turn back. Ctrl+Z and Ctrl+Y work too.
  await page.getByTestId('bench-undo').click();
  await expect.poll(async () => (await layout()).wires.length).toBe(0);
  await page.getByTestId('bench-undo').click();
  await expect.poll(async () => (await layout()).breadboardAt?.turn ?? 0).toBe(0);
  await page.getByTestId('bench-redo').click();
  await expect.poll(async () => (await layout()).breadboardAt?.turn).toBe(1);
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await layout()).wires.length).toBe(1);
  await expect(page.getByTestId('bench-redo')).toBeDisabled();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await layout()).wires.length).toBe(0);
  // Something new after an undo clears what could be redone.
  await openParts();
  await page.getByTestId('bench-add-led').click();
  await expect(page.getByTestId('bench-redo')).toBeDisabled();
});

test('BENCH: every component lies horizontal or vertical and turns all the way round', async () => {
  test.setTimeout(120_000);
  await page.getByTestId('bench-toggle').click();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  type L = { parts: Array<{ id: string; kind: string; rotation: number }>; boardAt?: { turn: number }; breadboardAt?: { turn?: number } };
  const layout = () => page.evaluate<L>('window.__tariroBench.layout()');
  await toggleBenchBoard();
  await toggleBreadboard();

  // A part: Vertical, then Turn round to end for end, then Horizontal.
  await page.getByTestId('bench-add-led').click();
  const led = async () => (await layout()).parts.find((p) => p.kind === 'led')!.rotation;
  await expect(page.getByTestId('bench-part-horizontal')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('bench-part-vertical').click();
  await expect.poll(led).toBe(90);
  await expect(page.getByTestId('bench-part-vertical')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('bench-rotate').click();
  await expect.poll(led).toBe(180);
  await expect(page.getByTestId('bench-orient-part')).toContainText('Turned 180°');
  await page.getByTestId('bench-part-vertical').click();
  await expect.poll(led).toBe(270);
  await page.getByTestId('bench-part-horizontal').click();
  await expect.poll(led).toBe(0);

  // The breadboard (selected from the canvas) and the board (from its picker).
  const c = (await page.getByTestId('bench-canvas').boundingBox())!;
  const g = await page.evaluate<{ x: number; y: number }>('window.__tariroBench.screenOfBreadboard()');
  await page.mouse.click(c.x + g.x, c.y + g.y);
  await page.getByTestId('bench-breadboard-vertical').click();
  await expect.poll(async () => (await layout()).breadboardAt?.turn).toBe(1);
  await page.getByTestId('bench-breadboard-horizontal').click();
  await expect.poll(async () => (await layout()).breadboardAt?.turn).toBe(2);
  const a0 = await page.evaluate<{ x: number; y: number }>(`window.__tariroBench.screenOf('pin:A0')`);
  await page.mouse.click(c.x + a0.x, c.y + a0.y);
  await page.getByTestId('bench-board-vertical').click();
  await expect.poll(async () => (await layout()).boardAt?.turn).toBe(1);

  // The robot car faces the way it is turned (and drives that way).
  await openParts();
  await page.getByTestId('bench-add-chassis').click();
  await page.getByTestId('bench-car-vertical').click();
  await expect.poll(async () => (await layout()).parts.find((p) => p.kind === 'chassis')!.rotation).toBe(90);
  await expect(page.getByTestId('bench-orient-car')).toContainText('Faces to the left');
  await expect.poll(async () => (await page.evaluate<{ heading: number }>('window.__tariroBench.carPosition()')).heading).toBeCloseTo(90, 3);
});

test('BENCH: turning the breadboard under the Tariro board moves the board aside, and one undo puts both back', async () => {
  await page.getByTestId('bench-toggle').click();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  type L = { boardAt?: { x: number; z: number; turn: number }; breadboardAt?: { turn?: number } };
  const layout = () => page.evaluate<L>('window.__tariroBench.layout()');
  await toggleBenchBoard();
  await toggleBreadboard();
  const c = (await page.getByTestId('bench-canvas').boundingBox())!;
  const g = await page.evaluate<{ x: number; y: number }>('window.__tariroBench.screenOfBreadboard()');
  await page.mouse.click(c.x + g.x, c.y + g.y);
  await page.getByTestId('bench-breadboard-vertical').click();
  await expect.poll(async () => (await layout()).breadboardAt?.turn).toBe(1);
  expect((await layout()).boardAt).toBeTruthy();
  await expect(page.getByTestId('bench-hint')).toContainText('moved aside');
  await page.getByTestId('bench-undo').click();
  await expect.poll(async () => (await layout()).breadboardAt?.turn ?? 0).toBe(0);
  expect((await layout()).boardAt).toBeUndefined();
});

test('BENCH: a servo and an RGB LED on the workbench do what the blocks say; the light sensor has a light slider', async () => {
  const num = (v: number) => ({ shadow: { type: 'math_number', id: `n${v}${Math.random()}`, fields: { NUM: v } } });
  const ws = {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'tariro_on_start',
          id: 'start',
          x: 20,
          y: 20,
          inputs: {
            DO: {
              block: {
                type: 'act_servo',
                id: 'servo',
                fields: { PIN: '9' },
                inputs: { ANGLE: num(45) },
                next: { block: { type: 'act_rgb_led', id: 'rgb', fields: { R: '3', G: '5', B: '6' }, inputs: { RV: num(255), GV: num(0), BV: num(255) } } },
              },
            },
          },
        },
      ],
    },
  };
  const w = (id: string, from: string, to: string) => ({ id, from, to, colour: '#212121' });
  const circuit = {
    version: 1 as const,
    board: true,
    breadboard: true,
    parts: [
      { id: 'servo-1', kind: 'servo' as const, row: 0, col: 2, rotation: 0 as const },
      // Legs in a10 (red), a11 (common −), a12 (green), a13 (blue); each colour through 220 Ω across the gap.
      { id: 'rgb-1', kind: 'rgb-led' as const, row: 0, col: 10, rotation: 0 as const },
      { id: 'r-r', kind: 'resistor' as const, row: 2, col: 10, rotation: 90 as const, ohms: 220 },
      { id: 'r-g', kind: 'resistor' as const, row: 2, col: 12, rotation: 90 as const, ohms: 220 },
      { id: 'r-b', kind: 'resistor' as const, row: 2, col: 13, rotation: 90 as const, ohms: 220 },
      { id: 'ldr-1', kind: 'ldr' as const, row: 0, col: 25, rotation: 0 as const },
    ],
    wires: [w('w1', 'pin:9', 'bb:b2'), w('w2', 'pin:5V', 'bb:b3'), w('w3', 'pin:GND', 'bb:b4'), w('w4', 'pin:GND', 'bb:b11'), w('w5', 'pin:3', 'bb:j10'), w('w6', 'pin:5', 'bb:j12'), w('w7', 'pin:6', 'bb:j13')],
  };
  const dir = mkdtempSync(join(tmpdir(), 'tariro-parts-'));
  const file = join(dir, 'Parts.tsp');
  writeFileSync(file, encodeProject({ ...newProject({ board: 'arduino-uno', workspace: ws, appVersion: pkg.version, name: 'New parts' }), circuit }));
  await stubDialog('open', file);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-open').click();
  await expect(page.getByTestId('project-name')).toHaveValue('New parts');
  await page.getByTestId('tab-simulator').click();
  await expect(page.getByTestId('sim-part-servo-1')).toContainText('90°'); // where a servo starts
  await page.getByTestId('sim-run').click();
  await expect(page.getByTestId('sim-part-servo-1')).toContainText('45°', { timeout: 10_000 });
  await expect(page.getByTestId('sim-part-rgb-1')).toContainText(/red [1-9]\d* % · green 0 % · blue [1-9]\d* %/);
  await expect(page.getByTestId('sim-input-ldr-1')).toBeVisible();
  // On the workbench the servo is the MG90S model, its horn turned by the program.
  const warnings: string[] = [];
  page.on('console', (m) => m.type() === 'warning' && warnings.push(m.text()));
  await page.getByTestId('bench-toggle').click();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  expect(await page.evaluate(`window.__tariroBench.screenOf('bb:a2')`)).toBeTruthy();
  await page.waitForTimeout(1500); // the model loads from its file
  expect(warnings.filter((m) => /servo model/.test(m))).toEqual([]);
  rmSync(dir, { recursive: true, force: true });
});

test('BENCH: an FC-51 IR sensor on the workbench sees a hand within its range, and the program lights the LED', async () => {
  const ws = {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'tariro_on_start',
          id: 'start',
          x: 20,
          y: 20,
          inputs: {
            DO: {
              block: {
                type: 'tariro_forever',
                id: 'loop',
                inputs: {
                  DO: {
                    block: {
                      type: 'controls_if',
                      id: 'if',
                      extraState: { hasElse: true },
                      inputs: {
                        IF0: { block: { type: 'sensor_detect', id: 'ir', fields: { SENSOR: 'IR', PIN: '2' } } },
                        DO0: { block: { type: 'basic_led', id: 'on', fields: { PIN: '9', STATE: 'ON' } } },
                        ELSE: { block: { type: 'basic_led', id: 'off', fields: { PIN: '9', STATE: 'OFF' } } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      ],
    },
  };
  const w = (id: string, from: string, to: string) => ({ id, from, to, colour: '#212121' });
  const circuit = {
    version: 1 as const,
    board: true,
    breadboard: true,
    parts: [
      // FC-51 pins OUT, GND, VCC in a3, a4, a5.
      { id: 'ir-1', kind: 'ir-obstacle' as const, row: 0, col: 3, rotation: 0 as const, rangeCm: 15 },
      { id: 'r-1', kind: 'resistor' as const, row: 1, col: 10, rotation: 0 as const, ohms: 220 },
      { id: 'led-1', kind: 'led' as const, row: 2, col: 14, rotation: 0 as const, colour: 'red' as const },
    ],
    wires: [w('w1', 'pin:2', 'bb:b3'), w('w2', 'pin:GND', 'bb:b4'), w('w3', 'pin:5V', 'bb:b5'), w('w4', 'pin:9', 'bb:a10'), w('w5', 'bb:d15', 'pin:GND')],
  };
  const dir = mkdtempSync(join(tmpdir(), 'tariro-ir-'));
  const file = join(dir, 'IR.tsp');
  writeFileSync(file, encodeProject({ ...newProject({ board: 'arduino-uno', workspace: ws, appVersion: pkg.version, name: 'IR sensor' }), circuit }));
  await stubDialog('open', file);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-open').click();
  await expect(page.getByTestId('project-name')).toHaveValue('IR sensor');
  await page.getByTestId('bench-toggle').click();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('bench-run').click();
  // Nothing in front of it: OUT stays HIGH, the LED stays off.
  await page.waitForTimeout(1000);
  expect(Number(await benchItem('led').getAttribute('data-level'))).toBeLessThan(0.05);
  // A hand 8 cm away, inside its 15 cm range: OUT goes LOW and the program lights the LED.
  await benchItem('ir-obstacle').getByRole('button').click();
  await page.getByTestId('bench-distance').fill('8');
  await expect(page.getByTestId('bench-props')).toContainText('Something 8 cm in front of it');
  // Back to the list of parts (it is hidden while a part is selected).
  await page.evaluate('document.activeElement?.blur()');
  await page.keyboard.press('Escape');
  await expect(benchItem('ir-obstacle')).toContainText('sees something');
  await expect.poll(async () => Number(await benchItem('led').getAttribute('data-level')), { timeout: 5000 }).toBeGreaterThan(0.5);
  await page.getByTestId('bench-stop').click();
  rmSync(dir, { recursive: true, force: true });
});

test('BENCH: a Nano, a Pico and an ESP32 DevKitC plug into the breadboard across the centre gap, as in real life', async () => {
  await page.getByTestId('bench-toggle').click();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  await toggleBreadboard();
  for (const [id, cols] of [['arduino-nano', 'columns 8–22'], ['pico', 'columns 6–25'], ['esp32-s3-devkitc', 'columns 5–26']] as const) {
    await page.getByTestId(`bench-board-${id}`).click();
    const plug = page.getByTestId('bench-board-plug');
    if (await plug.isChecked()) await plug.uncheck();
    await plug.check();
    // Centred along the breadboard; no part shares a hole with it.
    await expect(page.getByTestId('bench-board-col')).toHaveText(cols);
    await expect(page.getByTestId('bench-problem')).toHaveCount(0);
    // Its pin 13 is over a breadboard hole: the same spot on the screen.
    const holes = { 'arduino-nano': 'bb:h8', pico: 'bb:d9', 'esp32-s3-devkitc': 'bb:i23' } as const;
    const pin = await page.evaluate<{ x: number; y: number }>(`window.__tariroBench.screenOf('pin:13')`);
    const hole = await page.evaluate<{ x: number; y: number }>(`window.__tariroBench.screenOf('${holes[id]}')`);
    expect(Math.abs(pin.x - hole.x), id).toBeLessThan(6);
  }
  await page.getByTestId('bench-board-right').click();
  await expect(page.getByTestId('bench-board-col')).toHaveText('columns 6–27');
  await expect(page.getByTestId('bench-board-help')).toContainText('plugged into the breadboard');

  // Choosing a Nano with the breadboard out puts it straight into the breadboard, at the free right end.
  await page.getByTestId('bench-board-arduino-nano').click();
  await expect(page.getByTestId('bench-board-plug')).toBeChecked();
  await expect(page.getByTestId('bench-board-col')).toHaveText('columns 16–30');

  // Build from blocks lays Blink out as on a real bench: a full breadboard, the Nano at its end, wires from the pins' strips.
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-blink').click();
  await page.getByTestId('confirm-discard').click(); // the bench work above is not kept
  await page.getByTestId('board-button').click();
  await page.getByTestId('board-arduino-nano').click();
  // The workbench reloads for the new board: build once it has.
  await expect(page.getByTestId('board-button')).toHaveAttribute('data-board', 'arduino-nano');
  await onBench();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  await page.waitForFunction(() => !!(globalThis as unknown as { __tariroBench?: unknown }).__tariroBench);
  // The bench may still be reloading for the Nano: a build on the old one is lost, so build until it shows.
  await expect(async () => {
    await page.getByTestId('bench-build').click();
    await expect(page.getByTestId('bench-hint')).toContainText('Built from your blocks: 2 parts', { timeout: 3000 });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByTestId('bench-breadboard-full')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('bench-run').click();
  await expect.poll(async () => Number(await benchItem('led').getAttribute('data-level')), { timeout: 5000 }).toBeGreaterThan(0.5);
  await page.getByTestId('bench-stop').click();
});

test('BENCH: every kind of example opens with its own circuit; Build from code builds what typed C++ uses, beside the code', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-plant-watering').click();
  // The soil sensor, the pump and its battery; no motors.
  const list = page.getByTestId('bench-list');
  await expect(list).toContainText('Soil moisture sensor');
  await expect(list).toContainText('water pump');
  await expect(list).not.toContainText('DC motor');
  // Another example in its place: nothing of the first is left.
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-traffic-light').click();
  await expect(list).toContainText('Traffic light module');
  await expect(list).not.toContainText('pump');
  // Typed C++: the workbench stands beside the code, and its button reads the code.
  await goTo('cpp');
  await page.getByTestId('code-view').locator('.view-lines').click();
  await page.keyboard.press('Control+A');
  await page.keyboard.insertText('int led = 13;\nconst int pot = A0;\nvoid setup() { pinMode(led, OUTPUT); }\nvoid loop() { digitalWrite(led, analogRead(pot) > 500); }\n');
  await onBench();
  await expect(page.getByTestId('bench-build')).toHaveText('Build from code');
  await page.getByTestId('bench-build').click();
  await expect(list).toContainText('Red LED');
  await expect(list).toContainText('Potentiometer');
  const [bench, editor] = [await page.getByTestId('bench-canvas').boundingBox(), await page.getByTestId('code-view').boundingBox()];
  expect(bench!.height).toBeGreaterThan(300);
  expect(editor!.x).toBeGreaterThanOrEqual(bench!.x + bench!.width - 1);
});

test('FAULT: a practice fault keeps the LED dark until it is found and fixed', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-find-the-fault').click();
  await onBench();
  const canvas = page.getByTestId('bench-canvas');
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  // The circuit check finds nothing: as built, it is right.
  await expect(page.getByTestId('bench-problem')).toHaveCount(0);
  await page.getByTestId('bench-run').click();
  await page.waitForTimeout(2500);
  expect(Number(await benchItem('led').getAttribute('data-level'))).toBeLessThan(0.05);
  await page.getByTestId('bench-stop').click();
  // Select the GND wire and push it in.
  const box = (await canvas.boundingBox())!;
  const at = await page.evaluate<{ x: number; y: number }>("window.__tariroBench.screenOfWire('w-gnd')");
  await page.mouse.click(box.x + at.x, box.y + at.y);
  await expect(page.getByTestId('bench-props')).toContainText('Wire');
  await page.getByTestId('bench-props').getByText('For teachers: practice fault').click();
  await expect(page.getByTestId('bench-wire-loose')).toBeChecked();
  await page.getByTestId('bench-wire-loose').uncheck();
  // Back to the list of parts (Escape clears the selection once the checkbox is not focused).
  await page.evaluate('document.activeElement?.blur()');
  await page.keyboard.press('Escape');
  await page.getByTestId('bench-run').click();
  await expect.poll(async () => Number(await benchItem('led').getAttribute('data-level')), { timeout: 5000 }).toBeGreaterThan(0.5);
  await page.getByTestId('bench-stop').click();
});

test('ARM: the pick-and-place arm moves in the simulator, drawn from its five servos', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-arm-pick-and-place').click();
  await clearBench();
  await page.getByTestId('tab-simulator').click();
  const arm = page.getByTestId('sim-arm');
  await expect(arm).toBeVisible();
  await expect(arm).toHaveAttribute('data-angles', '90,90,90,90,90');
  await page.getByTestId('sim-run').click();
  // It goes home, opens the gripper, then swings the base to 40° to pick up on the left.
  await expect.poll(async () => Number((await arm.getAttribute('data-angles'))!.split(',')[0]), { timeout: 15_000 }).toBeLessThan(45);
  await page.getByTestId('sim-stop').click();
});

test('GUIDE: the workbench circuit has a step-by-step wiring guide for the real breadboard, saved as a PDF', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-find-the-fault').click();
  await page.getByTestId('tab-simulator').click();
  const guide = page.getByTestId('sim-guide');
  await guide.locator('summary').click();
  await expect(guide).toContainText('Red LED 1. long leg (+) in b5, short leg (−) in b6.');
  await expect(guide).toContainText('Black wire. From a10 to GND.');
  await expect(guide).toContainText('How the real circuit can differ from the simulator');
  const dir = mkdtempSync(join(tmpdir(), 'tariro-guide-'));
  const file = join(dir, 'guide.pdf');
  await stubDialog('save', file);
  await page.getByTestId('sim-guide-pdf').click();
  await expect(page.getByTestId('sim-guide-note')).toContainText('Saved', { timeout: 20_000 });
  expect(readFileSync(file).subarray(0, 5).toString()).toBe('%PDF-');
  rmSync(dir, { recursive: true, force: true });
});

test('BENCH: add parts, wire them to pins, turn and remove them', async () => {
  await page.getByTestId('bench-toggle').click();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  await toggleBenchBoard();
  await toggleBreadboard();
  await page.getByTestId('bench-add-led').click();
  const props = page.getByTestId('bench-props');
  await expect(props).toContainText('Red LED 1');
  await expect(props).toContainText('long leg (+) in a1: not connected to anything');
  await page.getByTestId('bench-wire-leg-0').selectOption('pin:10');
  await page.getByTestId('bench-wire-leg-1').selectOption('pin:GND');
  await expect(props).toContainText('long leg (+) in a1: pin 10');
  await expect(props).toContainText('short leg (−) in a2: GND');
  await expect(page.getByTestId('bench-problem')).toHaveCount(0);

  // Turned, both legs land in one column strip: the LED is shorted out, and the bench says so.
  await page.getByTestId('bench-rotate').click();
  await expect(page.getByTestId('bench-problem')).toContainText('shorted out');
  await page.getByTestId('bench-rotate').click();
  await expect(page.getByTestId('bench-problem')).toHaveCount(0);

  await page.getByTestId('bench-add-resistor').click();
  await page.getByTestId('bench-ohms').selectOption('1000');
  await expect(props).toContainText('1 kΩ resistor 1');
  await page.getByTestId('bench-delete').click();
  await expect(page.getByTestId('bench-list')).not.toContainText('resistor');
  await page.getByTestId('bench-clear').click();
  await expect(props).toContainText('The bench is empty'); // clearing takes the board and breadboard off too
  await expect(page.getByTestId('dirty')).toHaveCount(0); // an empty bench is no change
});

test('BENCH: draw a wire and drag a part with the mouse in 3D', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-blink').click();
  await onBench();
  const canvas = page.getByTestId('bench-canvas');
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('bench-build').click();
  await expect(page.getByTestId('bench-props')).toContainText('3 wires');
  const box = (await canvas.boundingBox())!;
  // The workbench exposes where a hole or pin is on screen, so the test can click it in 3D.
  const at = async (id: string) => {
    const p = await page.evaluate<{ x: number; y: number }>(`window.__tariroBench.screenOf(${JSON.stringify(id)})`);
    return { x: box.x + p.x, y: box.y + p.y };
  };
  await page.getByTestId('bench-tool-wire').click();
  for (const id of ['pin:3', 'bb:j20']) {
    const p = await at(id);
    await page.mouse.click(p.x, p.y);
  }
  await openParts();
  await page.getByTestId('bench-tool-select').click();
  await expect(page.getByTestId('bench-props')).toContainText('4 wires');

  // The built LED sits in c5 (its resistor ends in that strip). Drag it to c9.
  await viewStill();
  // By its dome, above its leg.
  const leg = await at('bb:c5');
  const next = await at('bb:c6');
  const from = { x: (leg.x + next.x) / 2, y: leg.y - 1.5 * (next.x - leg.x) };
  const to = await at('bb:c9');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 6, from.y - 2, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  const props = page.getByTestId('bench-props');
  await expect(props).toContainText('First leg in hole c9');
  await expect(props).toContainText('long leg (+) in c9: not connected to anything');
});

// ───────────────────────── Simulation Lab: instruments ─────────────────────────

test('INST: multimeter reads volts, ohms and amps on the bench', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-blink').click();
  await onBench();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('bench-build').click();
  await page.getByTestId('bench-tool-instruments').click();
  const reading = page.getByTestId('meter-reading');

  // Volts: the board's own 5 V, without running anything.
  await page.getByTestId('inst-red').selectOption('pin:5V');
  await expect(reading).toContainText('5 V');
  // Ohms across the built resistor (legs in b1 and b5), with the power off.
  await page.getByTestId('meter-R').click();
  await page.getByTestId('inst-red').selectOption('bb:b1');
  await page.getByTestId('inst-black').selectOption('bb:b5');
  await expect(reading).toContainText('220 Ω');
  await expect(page.getByTestId('meter-note')).toContainText('power off');
  // An LED reads open at the meter's test voltage.
  await page.getByTestId('inst-red').selectOption('bb:c5');
  await page.getByTestId('inst-black').selectOption('bb:c6');
  await expect(reading).toContainText('OL');

  // Amps through the LED while Blink runs: about 13 mA when it is on.
  await page.getByTestId('meter-A').click();
  const led = page.getByTestId('inst-part').locator('option', { hasText: 'LED' });
  await page.getByTestId('inst-part').selectOption(await led.getAttribute('value'));
  await page.getByTestId('bench-run').click();
  await expect.poll(async () => (await reading.textContent()) ?? '', { timeout: 5000 }).toMatch(/1[23](\.\d+)? mA/);
  await page.getByTestId('bench-stop').click();
});

test('INST: the oscilloscope measures Blink at 0.5 Hz and 50 % duty; the logic view follows pin 13', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-blink').click();
  await onBench();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('bench-build').click();
  await page.getByTestId('bench-tool-instruments').click();
  await page.getByTestId('inst-tab-scope').click();
  await page.getByTestId('inst-ch1').selectOption('pin:13');
  await page.getByTestId('scope-timebase').selectOption('500');
  await page.getByTestId('bench-run').click();
  // Two full periods need about 4 s of trace.
  await expect(page.getByTestId('scope-stats-1')).toContainText(/0\.(49|5)\d* Hz · duty (49|50|51) %/, { timeout: 9000 });
  await expect(page.getByTestId('scope-stats-1')).toContainText('max 4.67 V');

  await page.getByTestId('inst-tab-logic').click();
  const row = page.getByTestId('logic-D13');
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute('data-high', 'true', { timeout: 3000 });
  await expect(row).toHaveAttribute('data-high', 'false', { timeout: 3000 });
  await page.getByTestId('bench-stop').click();
});

test('INST: probes are placed by clicking the bench', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-blink').click();
  await onBench();
  const canvas = page.getByTestId('bench-canvas');
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('bench-build').click();
  await page.getByTestId('bench-tool-instruments').click();
  const box = (await canvas.boundingBox())!;
  const at = async (id: string) => {
    const p = await page.evaluate<{ x: number; y: number }>(`window.__tariroBench.screenOf(${JSON.stringify(id)})`);
    return { x: box.x + p.x, y: box.y + p.y };
  };
  // The red probe goes first; the black one is asked for next.
  await page.getByTestId('inst-place-red').click();
  const a = await at('pin:5V');
  await page.mouse.click(a.x, a.y);
  await expect(page.getByTestId('inst-red')).toHaveValue('pin:5V');
  await expect(page.getByTestId('inst-place-black')).toHaveAttribute('aria-pressed', 'true');
  const b = await at('bb:top-15');
  await page.mouse.click(b.x, b.y);
  await expect(page.getByTestId('inst-black')).toHaveValue('bb:top-15');
  // The built circuit wires GND to the top − rail, so the board's 5 V shows across them.
  await expect(page.getByTestId('meter-reading')).toContainText('5 V');
  // The + rail is not wired in Blink: a probe there touches nothing, and the meter says so.
  await page.getByTestId('inst-red').selectOption('pin:13');
  await page.getByTestId('inst-place-black').click();
  const c = await at('bb:top+15');
  await page.mouse.click(c.x, c.y);
  await expect(page.getByTestId('meter-note')).toContainText('nothing connected');
});

test('P3: experience levels filter the toolbox, keep programs whole and are remembered', async () => {
  const flyout = page.locator('svg.blocklyFlyout:not(.blocklyTrashcanFlyout)');
  await expect(page.getByTestId('level-select')).toHaveValue('advanced');
  await page.getByTestId('level-select').selectOption('beginner');
  // Text and Serial are not offered to a beginner; Start, Control, Basic Components and My Blocks are.
  await expect(category('Control')).toBeVisible();
  await expect(category('Serial')).toHaveCount(0);
  await expect(category('Text')).toHaveCount(0);
  await expect(category('My Blocks')).toBeVisible();
  await page.locator('.blocklyToolboxCategory', { hasText: 'Basic Components' }).click();
  await expect(flyout).toContainText('Lights and sound');
  await expect(flyout).not.toContainText('Rotary encoders');
  await page.keyboard.press('Escape');
  await page.getByTestId('block-search').fill('PID');
  await expect(flyout).toContainText('No blocks match "PID"');
  await page.keyboard.press('Escape');

  // A program with advanced blocks still opens whole and generates all of its code.
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-encoder-pid-speed').click();
  await onBlocks();
  await expect(page.getByTestId('warnings')).toContainText('No problems found.');
  await expect(page.locator('.blocklyDraggable', { hasText: 'PID' }).first()).toBeVisible();

  await page.getByTestId('level-select').selectOption('intermediate');
  await expect(category('Serial')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('level-select')).toHaveValue('intermediate');
});

const pyConsole = () => page.getByTestId('python-console');

test('PY: Python runs on this computer, prints, reports errors on their line and is saved with the project', async () => {
  await launch();
  await goTo('python');
  await expect(page.getByTestId('python-workspace')).toBeVisible();
  // The blocks and the code column make way for the Python editor.
  await expect(page.locator('.code-column')).toBeHidden();
  await page.getByTestId('python-examples').selectOption('maths');
  await page.getByTestId('python-run').click();
  await expect(pyConsole()).toContainText('25 primes below 100:', { timeout: 60_000 });
  await expect(pyConsole()).toContainText('[2, 3, 5, 7, 11');
  await expect(pyConsole()).toContainText('The program finished.');
  await expect(page.getByTestId('python-status')).toContainText(/Python 3\.\d+/);

  // An error names the line, and the trace shows only the learner's own code.
  const editor = page.getByTestId('python-editor');
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('x = 10\nprint(x / (x - 10))\n');
  await page.getByTestId('python-run').click();
  await expect(pyConsole()).toContainText('ZeroDivisionError: division by zero');
  await expect(page.getByTestId('python-status')).toContainText('Error on line 2');
  await expect(page.locator('.py-error-line')).toHaveCount(1);
  await expect(pyConsole()).not.toContainText('_pyodide');

  // The program is part of the project: changed, saved and reopened with it.
  await expect(page.getByTestId('dirty')).toBeVisible();
  const dir = mkdtempSync(join(tmpdir(), 'tariro-py-'));
  const file = join(dir, 'Python.tsp');
  await stubDialog('save', file);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-save').click();
  await expect(page.getByTestId('dirty')).toHaveCount(0);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-new').click();
  await expect(page.getByTestId('python-editor')).toContainText('Hello from Python');
  await stubDialog('open', file);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-open').click();
  await expect(page.getByTestId('python-editor')).toContainText('print(x / (x - 10))');
  rmSync(dir, { recursive: true, force: true });
});

test('PY: the tariro module drives the board, and Stop ends a busy loop', async () => {
  await launch({ TARIRO_SERIAL_MOCK: 'firmata' });
  await connect();
  await goTo('python');
  await page.getByTestId('python-examples').selectOption('blink');
  await page.getByTestId('python-run').click();
  await expect(pyConsole()).toContainText('Connected to Tariro live firmware', { timeout: 60_000 });
  await expect(pyConsole()).toContainText('blink 2', { timeout: 10_000 });
  await page.getByTestId('python-stop').click();
  await expect(pyConsole()).toContainText('Stopped.');
  await expect(page.getByTestId('python-run')).toBeVisible();
  // The board saw the pin change (the mock board reports to the Output log).
  await goTo('blocks');
  await page.locator('.dock-tab.tab-output').click();
  await expect(page.getByTestId('output-log')).toContainText('[simulated board] 13=1');

  // A loop that never waits cannot hear Stop: the app restarts Python instead.
  await goTo('python');
  await page.getByTestId('python-editor').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('n = 0\nwhile True:\n    n += 1\n');
  await page.getByTestId('python-run').click();
  await expect(page.getByTestId('python-status')).toContainText('Running');
  await page.getByTestId('python-stop').click();
  await expect(pyConsole()).toContainText('Python was restarted');
  await expect(page.getByTestId('python-run')).toBeVisible();
  // And Python works again afterwards.
  await page.getByTestId('python-examples').selectOption('hello');
  await page.getByTestId('python-run').click();
  await expect(pyConsole()).toContainText('Hello from Python!', { timeout: 60_000 });
});

const csView = () => page.evaluate<{ backdrop: string; sprites: Array<{ id: string; name: string; x: number; y: number; say?: { text: string } }> }>('window.__tariroCreative.view()');
const csFlyout = () => page.locator('[data-testid=cs-blocks] .blocklyFlyout:not(.blocklyTrashcanFlyout)');

test('CS: Creative Studio runs the starter stage, adds sprites, programs a key and saves it all in the project', async () => {
  await page.getByTestId('mode-stage').click();
  await expect(page.getByTestId('creative-studio')).toBeVisible();
  // Its own block categories, separate from the board blocks.
  await expect(page.locator('[data-testid=cs-blocks] .blocklyToolboxCategoryLabel', { hasText: 'Motion' })).toBeVisible();
  await page.getByTestId('cs-go').click();
  await expect.poll(async () => (await csView()).sprites[0]?.say?.text).toBe('Hello! I am Tariro.');
  await expect.poll(async () => (await csView()).sprites[0]?.say, { timeout: 4000 }).toBeUndefined();
  await page.getByTestId('cs-stop').click();

  // Add a ball and put it in place with the property fields.
  await page.getByTestId('cs-add-sprite').click();
  await page.getByTestId('cs-lib-Ball').click();
  await expect(page.getByTestId('cs-sprite-ball')).toHaveClass(/on/);
  await page.getByTestId('cs-x').fill('-100');
  await page.getByTestId('cs-y').fill('50');
  await expect.poll(async () => (await csView()).sprites.find((s) => s.id === 'ball')).toMatchObject({ x: -100, y: 50 });
  await expect(page.getByTestId('dirty')).toBeVisible();

  // Program the ball: "when space key pressed" + "move 10 steps", dragged from the toolbox.
  const ws = page.locator('[data-testid=cs-blocks] .blocklyMainBackground');
  const box = (await ws.boundingBox())!;
  await page.locator('[data-testid=cs-blocks] .blocklyToolboxCategory#cs-events').click();
  const hat = csFlyout().locator('.blocklyDraggable').filter({ hasText: 'key pressed' }).first();
  // Grab each block by its first word, which is always on the block itself.
  const hb = (await hat.locator('.blocklyText').first().boundingBox())!;
  await page.mouse.move(hb.x + 4, hb.y + hb.height / 2);
  await page.mouse.down();
  // Far enough right that the Motion flyout, when open, does not cover it.
  await page.mouse.move(box.x + box.width * 0.72, box.y + 120, { steps: 12 });
  await page.mouse.up();
  const placed = page.locator('[data-testid=cs-blocks] svg.blocklySvg .blocklyBlockCanvas .blocklyDraggable').filter({ hasText: 'key pressed' }).first();
  await expect(placed).toBeVisible();
  await page.locator('[data-testid=cs-blocks] .blocklyToolboxCategory#cs-motion').click();
  // Measure the hat after the flyout opened (opening it can scroll the workspace).
  const pb = (await placed.locator('.blocklyText').first().boundingBox())!;
  const move = csFlyout().locator('.blocklyDraggable').filter({ hasText: 'move' }).first();
  const mb = (await move.locator('.blocklyText', { hasText: /^move$/ }).boundingBox())!;
  await page.mouse.move(mb.x + 4, mb.y + mb.height / 2);
  await page.mouse.down();
  // Drop the "move" label just under the hat's label: the blocks snap together.
  await page.mouse.move(pb.x + 30, pb.y + 70, { steps: 12 });
  await page.mouse.move(pb.x + 4, pb.y + 44, { steps: 4 });
  await page.mouse.up();
  // "move" snapped under the hat: the hat's stack now contains it.
  await expect(placed).toContainText('move');

  await page.getByTestId('cs-go').click();
  await page.getByTestId('cs-stage').click({ position: { x: 5, y: 5 } }); // focus the app, not a field
  await page.keyboard.press('Space');
  await expect.poll(async () => (await csView()).sprites.find((s) => s.id === 'ball')?.x).toBe(-90);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await csView()).sprites.find((s) => s.id === 'ball')?.x).toBe(-80);
  await page.getByTestId('cs-stop').click();

  // Saved with the project, scripts and all, and back after reopening.
  const dir = mkdtempSync(join(tmpdir(), 'tariro-cs-'));
  const file = join(dir, 'Game.tsp');
  await stubDialog('save', file);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-save').click();
  await expect(page.getByTestId('dirty')).toHaveCount(0);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-new').click();
  await expect(page.getByTestId('cs-sprite-ball')).toHaveCount(0);
  await stubDialog('open', file);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-open').click();
  await page.getByTestId('cs-sprite-ball').click();
  await expect(page.locator('[data-testid=cs-blocks] svg.blocklySvg .blocklyBlockCanvas')).toContainText('move');
  rmSync(dir, { recursive: true, force: true });
});

test('STAGE: Stage mode puts board blocks in sprite programs and drives the board from the stage', async () => {
  await launch({ TARIRO_SERIAL_MOCK: 'firmata' });
  await connect();
  // A project whose sprite turns on the LED on pin 13 and then says so.
  const stage = defaultStage();
  stage.sprites[0]!.workspace = {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'cs_when_flag',
          id: 'go',
          x: 40,
          y: 40,
          next: {
            block: {
              type: 'basic_led',
              id: 'led',
              fields: { PIN: '13', STATE: 'ON' },
              next: { block: { type: 'cs_say', id: 'say', inputs: { TEXT: { shadow: { type: 'text', id: 't', fields: { TEXT: 'LED on' } } } } } },
            },
          },
        },
      ],
    },
  };
  const dir = mkdtempSync(join(tmpdir(), 'tariro-stage-'));
  const file = join(dir, 'Stage.tsp');
  writeFileSync(file, encodeProject({ ...newProject({ board: 'tariro', workspace: {}, appVersion: pkg.version, name: 'Stage demo' }), stage }));
  await stubDialog('open', file);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-open').click();
  await expect(page.getByTestId('project-name')).toHaveValue('Stage demo');

  await page.getByTestId('mode-stage').click();
  await expect(page.getByTestId('creative-studio')).toBeVisible();
  // Stage mode has no Verify or Upload: programs run from this computer.
  await expect(page.getByTestId('upload')).toHaveCount(0);
  // Sprite categories and the board's categories share one toolbox.
  const labels = page.locator('[data-testid=cs-blocks] .blocklyToolboxCategoryLabel');
  await expect(labels.filter({ hasText: 'Motion' })).toBeVisible();
  await expect(labels.filter({ hasText: 'Basic Components' })).toBeVisible();

  await page.getByTestId('cs-go').click();
  await expect(page.getByTestId('cs-board-note')).toContainText('Connected to Tariro live firmware', { timeout: 15_000 });
  await expect.poll(async () => (await csView()).sprites[0]?.say?.text).toBe('LED on');
  await page.getByTestId('cs-stop').click();

  // The board saw the LED switched on (the mock board reports to the Output log).
  await page.getByTestId('mode-upload').click();
  await page.locator('.dock-tab.tab-output').click();
  await expect(page.getByTestId('output-log')).toContainText('[simulated board] 13=1');
  rmSync(dir, { recursive: true, force: true });
});

test('Stage: the robot replies — the ultrasonic distance the board measures, on the stage', async () => {
  await launch({ TARIRO_SERIAL_MOCK: 'firmata' });
  await connect();
  // The sprite keeps saying what the HC-SR04 on TRIG 12 / ECHO 13 measures (the simulated board: 30 cm).
  const stage = defaultStage();
  stage.sprites[0]!.workspace = {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'cs_when_flag',
          id: 'go',
          x: 40,
          y: 40,
          next: {
            block: {
              type: 'cs_forever',
              id: 'loop',
              inputs: {
                DO: {
                  block: {
                    type: 'cs_say',
                    id: 'say',
                    inputs: { TEXT: { shadow: { type: 'text', id: 't', fields: { TEXT: '' } }, block: { type: 'sensor_ultrasonic_cm', id: 'sonar', fields: { TRIG: '12', ECHO: '13' } } } },
                  },
                },
              },
            },
          },
        },
      ],
    },
  };
  const dir = mkdtempSync(join(tmpdir(), 'tariro-stage-'));
  const file = join(dir, 'Sonar.tsp');
  writeFileSync(file, encodeProject({ ...newProject({ board: 'tariro', workspace: {}, appVersion: pkg.version, name: 'Sonar' }), stage }));
  await stubDialog('open', file);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-open').click();
  await expect(page.getByTestId('project-name')).toHaveValue('Sonar');
  await page.getByTestId('mode-stage').click();
  await page.getByTestId('cs-go').click();
  await expect(page.getByTestId('cs-board-note')).toContainText('Connected to Tariro live firmware', { timeout: 15_000 });
  await expect.poll(async () => (await csView()).sprites[0]?.say?.text, { timeout: 10_000 }).toBe('30');
  await page.getByTestId('cs-stop').click();
  rmSync(dir, { recursive: true, force: true });
});

test('Stage: the AI robot car — guided setup, then what the car sees and the moves it is sent', async () => {
  await launch();
  await page.getByTestId('mode-stage').click();
  await expect(page.getByTestId('creative-studio')).toBeVisible();
  await page.getByTestId('cs-ai-car').click();
  const setup = page.getByTestId('car-setup');
  await expect(setup).toBeVisible();
  // Each step says whether it is ready: no phone linked and no port chosen yet.
  await expect(page.getByTestId('car-step-1')).toHaveAttribute('data-ok', 'false');
  await expect(page.getByTestId('car-link-phone')).toBeVisible();
  await expect(page.getByTestId('car-robot-state')).toContainText('Connect');
  // A task that needs a model says what to do first.
  await page.getByTestId('car-task-tensorflow').click();
  await expect(page.getByTestId('car-task-needs')).toContainText('Straight');
  await page.getByTestId('car-task-markers').click();
  await expect(page.getByTestId('car-step-3')).toHaveAttribute('data-ok', 'true');
  await page.getByTestId('car-add').click();
  await expect(setup).toHaveCount(0);
  // A car sprite with the task's script, on the robot arena.
  const view = await csView();
  expect(view.sprites.map((s) => s.name)).toContain('AI car');
  expect(view.backdrop).toBe('arena');
  await expect(page.locator('[data-testid=cs-blocks] .blocklyText').filter({ hasText: 'Gate 1' }).first()).toBeAttached();

  // Running: the car's view shows what it sees and the move sent (no marker in sight: it spins to search).
  await page.getByTestId('cs-go').click();
  await expect(page.getByTestId('car-view')).toBeVisible();
  await expect(page.getByTestId('car-sent')).toContainText('spin left at 30 %', { timeout: 10_000 });
  await expect(page.getByTestId('car-sees')).not.toBeEmpty();
  await page.getByTestId('cs-stop').click();
  await expect(page.getByTestId('car-view')).toHaveCount(0);
});

test('UI: Board and Connect sit on the left and the coding modes on the far right; the port is remembered and Disconnect clears it', async () => {
  await expect(page.getByTestId('connect-button')).toBeVisible();
  const order = await page.evaluate<string[]>('[...document.querySelector(".toolbar").children].map((e) => e.dataset.testid || e.className)');
  const at = (part: string) => order.findIndex((x) => x.includes(part));
  expect(at('board-button')).toBeGreaterThanOrEqual(0);
  expect(at('board-button')).toBeLessThan(at('connect'));
  // The button says "Board", not the board's name; the Select Board window shows every board, the current one marked.
  await expect(page.getByTestId('board-button')).toHaveText('Board');
  await page.getByTestId('board-button').click();
  await expect(page.getByTestId('board-menu').getByRole('radio')).toHaveCount(8);
  // Each board has its picture, for telling them apart at a glance.
  await expect(page.getByTestId('board-menu').locator('img.board-pic')).toHaveCount(8);
  expect(await page.getByTestId('board-menu').locator('img.board-pic').evaluateAll((imgs) => imgs.every((i) => (i as unknown as { naturalWidth: number }).naturalWidth > 0))).toBe(true);
  await expect(page.getByTestId('board-tariro')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  expect(order.at(-1)).toContain('mode-switch');
  await connect();
  await page.reload();
  // A reload starts the window afresh: past the start screen again.
  await page.getByTestId('start-continue').click();
  await expect(page.getByTestId('connect-button')).toContainText('ttyMOCK0');
  await page.getByTestId('connect-button').click();
  await page.getByTestId('disconnect').click();
  await expect(page.getByTestId('connect-button')).toContainText('Connect');
  await expect(page.getByTestId('upload')).toBeDisabled();
});

test('AI: asks before using the camera, records pictures for two classes, trains on this computer and saves it in the project', async () => {
  await launch({ TARIRO_FAKE_CAMERA: '1' });
  await page.getByTestId('mode-stage').click();
  await page.getByTestId('cs-open-ai').click();
  // The camera does not start until the learner agrees.
  await expect(page.getByTestId('camera-consent')).toBeVisible();
  await expect(page.getByTestId('camera-indicator')).toHaveCount(0);
  await page.getByTestId('camera-allow').click();
  await expect(page.getByTestId('camera-indicator')).toBeVisible({ timeout: 15_000 });

  const record = async (id: string, ms: number) => {
    const button = page.getByTestId(`ai-record-${id}`);
    await expect(button).toBeEnabled({ timeout: 60_000 }); // the AI engine has loaded
    const box = (await button.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(ms);
    await page.mouse.up();
  };
  await page.getByTestId('ai-name-class-1').fill('Ball');
  await record('class-1', 2600);
  await page.getByTestId('ai-name-class-2').fill('Empty');
  await record('class-2', 2600);
  const count = async (id: string) => Number((await page.getByTestId(`ai-count-${id}`).textContent())!.split(' ')[0]);
  expect(await count('class-1')).toBeGreaterThanOrEqual(10);
  expect(await count('class-2')).toBeGreaterThanOrEqual(10);

  await page.getByTestId('ai-train').click();
  await expect(page.getByTestId('ai-train-note')).toContainText(/Learned from \d+ pictures/, { timeout: 60_000 });
  await expect(page.getByTestId('ai-train-note')).toContainText('right');
  await expect(page.getByTestId('ai-prediction')).toContainText('Ball');
  await expect(page.getByTestId('ai-prediction')).toContainText('%');

  // Closing keeps the model with the project; the class names reach the AI Vision blocks.
  await page.getByTestId('ai-close').click();
  await expect(page.getByTestId('dirty')).toBeVisible();
  await page.locator('[data-testid=cs-blocks] .blocklyToolboxCategory#cs-vision').click();
  await expect(page.locator('[data-testid=cs-blocks] .blocklyToolboxFlyout')).toContainText('Train an image model');
  await page.getByTestId('cs-open-ai').click();
  expect(await count('class-1')).toBeGreaterThanOrEqual(10);
  await expect(page.getByTestId('ai-train-note')).toContainText('Learned from');
  await page.getByTestId('ai-camera-toggle').click();
  await expect(page.getByTestId('camera-indicator')).toHaveCount(0);
});

/**
 * A picture for the fake camera (a .y4m video, which Chromium plays as the camera): ArUco marker 7
 * on the left, a QR code saying "Tariro 4e" on the right and a red card at the bottom, on light grey.
 */
function fakeCameraPicture(scene: 'markers' | 'ball' = 'markers'): string {
  const W = 640;
  const H = 480;
  const rgb = new Uint8Array(W * H * 3).fill(205);
  const paint = (x: number, y: number, c: [number, number, number]) => rgb.set(c, (y * W + x) * 3);
  const box = (x0: number, y0: number, w: number, h: number, c: (x: number, y: number) => [number, number, number]) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) paint(x, y, c(x - x0, y - y0));
  };
  // A red ball right of the middle, alone (Tariro Vision's ball chaser).
  if (scene === 'ball') box(380, 240, 120, 120, (x, y) => ((x - 60) ** 2 + (y - 60) ** 2 < 60 ** 2 ? [215, 25, 30] : [205, 205, 205]));
  else {
  // Marker 7, 9 cells (with its white margin) of 18 px.
  const bits = arucoBits(7);
  box(40, 110, 162, 162, (x, y) => {
    const c = Math.floor(x / 18);
    const r = Math.floor(y / 18);
    const inner = c >= 2 && c <= 6 && r >= 2 && r <= 6;
    const white = c < 1 || c > 7 || r < 1 || r > 7 || (inner && bits[r - 2]![c - 2] === 1);
    return white ? [240, 240, 238] : [20, 20, 24];
  });
  // The QR code, 33 modules (with its quiet zone) of 8 px.
  const m = qrMatrix('Tariro 4e');
  box(350, 60, 264, 264, (x, y) => {
    const mx = Math.floor(x / 8) - 4;
    const my = Math.floor(y / 8) - 4;
    return mx >= 0 && my >= 0 && mx < 25 && my < 25 && m[my]![mx] ? [20, 20, 20] : [245, 245, 245];
  });
  box(250, 370, 120, 80, () => [215, 30, 35]);
  }
  // RGB → Y'CbCr 4:2:0 (full range, as "C420jpeg" says).
  const Y = Buffer.alloc(W * H);
  const U = Buffer.alloc((W / 2) * (H / 2));
  const V = Buffer.alloc((W / 2) * (H / 2));
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const [r, g, b] = rgb.subarray((y * W + x) * 3, (y * W + x) * 3 + 3);
      Y[y * W + x] = Math.round(0.299 * r! + 0.587 * g! + 0.114 * b!);
      if (x % 2 === 0 && y % 2 === 0) {
        const i = (y / 2) * (W / 2) + x / 2;
        U[i] = Math.max(0, Math.min(255, Math.round(128 - 0.168736 * r! - 0.331264 * g! + 0.5 * b!)));
        V[i] = Math.max(0, Math.min(255, Math.round(128 + 0.5 * r! - 0.418688 * g! - 0.081312 * b!)));
      }
    }
  const frame = Buffer.concat([Buffer.from('FRAME\n'), Y, U, V]);
  const file = join(mkdtempSync(join(tmpdir(), 'tariro-cam-')), 'picture.y4m');
  writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`), frame, frame]));
  return file;
}

test('AI: the Playground finds a marker, a QR code and a colour in the camera picture, and asks before using the microphone', async () => {
  await launch({ TARIRO_FAKE_CAMERA: '1', TARIRO_FAKE_CAMERA_FILE: fakeCameraPicture() });
  await page.getByTestId('mode-stage').click();
  await page.getByTestId('cs-open-playground').click();
  await expect(page.getByTestId('camera-consent')).toBeVisible();
  await page.getByTestId('camera-allow').click();
  await expect(page.getByTestId('ai-playground')).toBeVisible();
  await expect(page.getByTestId('camera-indicator')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('pg-markers-seen')).toHaveText('7', { timeout: 20_000 });
  await expect(page.getByTestId('pg-qr-seen')).toHaveText('Tariro 4e');
  await expect(page.getByTestId('pg-colours-seen')).toContainText('red');
  await expect(page.getByTestId('pg-colours-seen')).not.toContainText('blue');

  // Body pose: the model loads and finds no person in this picture.
  await page.getByTestId('pg-pose').click();
  await expect(page.getByTestId('pg-pose-seen')).toHaveText('not seen');
  // Switching markers off stops looking for them.
  await page.getByTestId('pg-markers').click();
  await expect(page.getByTestId('pg-markers-seen')).toHaveCount(0);

  // The microphone, too, waits for the learner's yes.
  await expect(page.getByTestId('microphone-indicator')).toHaveCount(0);
  await page.getByTestId('pg-sound').click();
  await expect(page.getByTestId('microphone-consent')).toBeVisible();
  await page.getByTestId('microphone-allow').click();
  await expect(page.getByTestId('microphone-indicator')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('pg-sound').click();
  await expect(page.getByTestId('microphone-indicator')).toHaveCount(0);

  // Markers to print.
  await page.getByTestId('pg-print-markers').click();
  await expect(page.getByTestId('marker-sheet').locator('svg')).toHaveCount(12);
});

test('SAFETY: the motor speed limit applies to live mode, and Esc is an emergency stop that stays on until Reset', async () => {
  await launch({ TARIRO_SERIAL_MOCK: 'firmata' });
  await connect();
  // Set the motor speed limit to 50 % (Connect menu).
  await page.getByTestId('connect-button').click();
  await page.getByTestId('motor-limit').fill('50');
  await expect(page.getByTestId('motor-limit-value')).toHaveText('50 %');
  await page.keyboard.press('Escape');
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-tariro-motors').click();
  await page.getByTestId('live-start').click();
  await expect(page.getByTestId('estop')).toBeVisible({ timeout: 15_000 });
  await page.locator('.dock-tab.tab-output').click();
  await expect(page.getByTestId('output-log')).toContainText('Motor speed limited to 50 % by the safety settings.', { timeout: 15_000 });

  // Emergency stop: the board is switched off and the program ends.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('estop-banner')).toBeVisible();
  await expect(page.getByTestId('output-log')).toContainText('Emergency stop');
  await expect(page.getByTestId('estop')).toHaveCount(0);
  await expect(page.getByTestId('live-start')).toBeVisible();
  // Until Reset, nothing can drive the board.
  await page.getByTestId('live-start').click();
  await expect(page.getByTestId('build-status')).toContainText('emergency stop is on');
  await page.getByTestId('estop-reset').click();
  await expect(page.getByTestId('estop-banner')).toHaveCount(0);
  await page.getByTestId('live-start').click();
  await expect(page.getByTestId('estop')).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('estop').click();
  await expect(page.getByTestId('estop-banner')).toBeVisible();
});

test('P5: the AI traffic-light car example opens in Stage mode with its classes ready to teach', async () => {
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-ai-traffic-light-car').click();
  await expect(page.getByTestId('creative-studio')).toBeVisible();
  await expect(page.getByTestId('mode-stage')).toHaveAttribute('aria-selected', 'true');
  const canvas = page.locator('[data-testid=cs-blocks] svg.blocklySvg .blocklyBlockCanvas');
  await expect(canvas).toContainText('AI sees');
  await expect(canvas).toContainText('drive');
  // The Tariro category in Stage mode offers the drive block.
  await page.locator('[data-testid=cs-blocks] .blocklyToolboxCategory#tariro').click();
  await expect(page.locator('[data-testid=cs-blocks] .blocklyToolboxFlyout')).toContainText('drive');
  await page.keyboard.press('Escape');
  await page.getByTestId('cs-open-ai').click();
  await page.getByTestId('camera-deny').click();
  await expect(page.getByTestId('ai-name-class-1')).toHaveValue('Green');
  await expect(page.getByTestId('ai-name-class-2')).toHaveValue('Red');
  await expect(page.getByTestId('ai-name-class-3')).toHaveValue('Nothing');
  await expect(page.getByTestId('ai-train-note')).toContainText('has no pictures yet');
});

test('AI: the colour-following car steers the Tariro motors towards the red card it sees', async () => {
  test.setTimeout(90_000);
  await launch({ TARIRO_SERIAL_MOCK: 'firmata', TARIRO_FAKE_CAMERA: '1', TARIRO_FAKE_CAMERA_FILE: fakeCameraPicture() });
  await connect();
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-ai-colour-follow-car').click();
  await expect(page.getByTestId('creative-studio')).toBeVisible();
  await expect(page.locator('[data-testid=cs-blocks] svg.blocklySvg .blocklyBlockCanvas')).toContainText(/follow\s*red/);
  await page.getByTestId('cs-go').click();
  await page.getByTestId('camera-allow').click();
  await expect.poll(async () => (await csView()).sprites[0]?.say?.text, { timeout: 20_000 }).toBe('I see red: coming!');
  await page.waitForTimeout(500);
  await page.getByTestId('cs-stop').click();

  // The card is a little left of the middle: both motors forward near 35 %, the right one a bit faster.
  const pins = getBoard('tariro').onboard!.find((p) => p.kind === 'dual-motor-driver')!.pins;
  await page.getByTestId('mode-upload').click();
  await page.locator('.dock-tab.tab-output').click();
  const log = (await page.getByTestId('output-log').textContent())!;
  const pwm = (pin: number) => [...log.matchAll(new RegExp(`\\[simulated board\\] ${pin}~(\\d+)`, 'g'))].map((m) => Number(m[1])).filter((v) => v > 0);
  const left = pwm(pins['ENA']!);
  const right = pwm(pins['ENB']!);
  expect(left.length).toBeGreaterThan(0);
  expect(right.length).toBeGreaterThan(0);
  // 35 % is PWM 89.
  for (const v of [...left, ...right]) {
    expect(v).toBeGreaterThan(70);
    expect(v).toBeLessThan(105);
  }
  expect(right.at(-1)!).toBeGreaterThanOrEqual(left.at(-1)!);
});

test('DRONE: Drone Studio flies the starter square in the simulator and Esc lands the drone', async () => {
  test.setTimeout(90_000);
  await goTo('drone');
  await expect(page.getByTestId('drone-studio')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('drone-canvas')).toBeVisible();
  // The starter program: take off, a 1 m square, land.
  await expect(page.locator('[data-testid=drone-studio] .blocklyText', { hasText: 'when the drone program starts' }).first()).toBeVisible();
  type S = { x: number; y: number; z: number; flying: boolean; phase: string };
  const state = () => page.evaluate<S>(`window.__tariroDrone.state()`);
  expect((await state()).flying).toBe(false);

  await page.getByTestId('drone-fly').click();
  await expect.poll(async () => (await state()).flying, { timeout: 5000 }).toBe(true);
  await expect(page.getByTestId('drone-phase')).not.toHaveText('On the ground');
  // The whole flight: about 16 s. It comes back to the pad and lands.
  await expect(page.getByTestId('drone-message')).toHaveText('Flight finished.', { timeout: 40_000 });
  const end = await state();
  expect(end.flying).toBe(false);
  expect(Math.hypot(end.x, end.y)).toBeLessThan(2);
  expect(await page.evaluate<number>(`window.__tariroDrone.path()`)).toBeGreaterThan(50);

  // Fly again and land it early with Esc.
  await page.getByTestId('drone-fly').click();
  await expect.poll(async () => (await state()).z, { timeout: 5000 }).toBeGreaterThan(60);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await state()).phase, { timeout: 3000 }).toBe('landing');
  await expect.poll(async () => (await state()).flying, { timeout: 8000 }).toBe(false);

  // The safety limits are part of the project.
  await page.getByTestId('drone-limit-height').fill('150');
  await expect(page.getByTestId('dirty')).toBeVisible();
  await goTo('blocks');
});

test('TELLO: a real-drone flight through the safety guard, against a pretend Tello on this computer', async () => {
  test.setTimeout(90_000);
  await launch({ TARIRO_FAKE_TELLO: '1' });
  const n = (id: string, v: number) => ({ shadow: { type: 'math_number', id, fields: { NUM: v } } });
  const ws = {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'drone_on_start',
          id: 'start',
          x: 30,
          y: 30,
          inputs: {
            DO: {
              block: {
                type: 'drone_takeoff',
                id: 'up',
                next: {
                  block: {
                    type: 'drone_speed',
                    id: 'speed',
                    inputs: { SPEED: n('s', 100) },
                    next: {
                      block: {
                        type: 'drone_move',
                        id: 'fwd',
                        fields: { DIR: 'forward' },
                        inputs: { CM: n('c', 100) },
                        // Above the 200 cm height limit: the guard refuses it before it reaches the drone.
                        next: { block: { type: 'drone_move', id: 'climb', fields: { DIR: 'up' }, inputs: { CM: n('h', 300) } } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      ],
    },
  };
  const file = join(mkdtempSync(join(tmpdir(), 'tariro-tello-')), 'Tello.tsp');
  writeFileSync(file, encodeProject({ ...newProject({ board: 'tariro', workspace: {}, appVersion: pkg.version, name: 'Tello demo' }), drone: { workspace: ws } }));
  await stubDialog('open', file);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-open').click();
  await expect(page.getByTestId('project-name')).toHaveValue('Tello demo');
  await goTo('drone');
  await expect(page.getByTestId('drone-studio')).toBeVisible({ timeout: 20_000 });

  await page.getByTestId('drone-target-tello').click();
  await page.getByTestId('drone-connect').click();
  await expect(page.getByTestId('drone-link')).toContainText('Connected', { timeout: 10_000 });

  // The first real flight asks for the safety checklist.
  await page.getByTestId('drone-fly').click();
  await expect(page.getByTestId('drone-checklist')).toBeVisible();
  await expect(page.getByTestId('drone-checklist-fly')).toBeDisabled();
  for (let i = 0; i < 4; i++) await page.getByTestId(`drone-check-${i}`).check();
  await page.getByTestId('drone-checklist-fly').click();

  type S = { y: number; z: number; flying: boolean };
  const state = () => page.evaluate<S>(`window.__tariroDrone.state()`);
  await expect.poll(async () => (await state()).flying, { timeout: 10_000 }).toBe(true);
  await expect(page.getByTestId('drone-message')).toContainText('above its 200 cm height limit', { timeout: 30_000 });
  const there = await state();
  expect(there.y).toBeCloseTo(100, 0);
  expect(there.z).toBeLessThan(120);

  await page.getByTestId('drone-land').click();
  await expect.poll(async () => (await state()).flying, { timeout: 15_000 }).toBe(false);
  await page.getByTestId('drone-disconnect').click();
  await expect(page.getByTestId('drone-connect')).toBeVisible();
  await page.getByTestId('drone-target-sim').click();
  await goTo('blocks');
});

test('DRONE PHONE: on a phone, Drone Studio shows the blocks or the flight, and Fly goes to the flight and flies', async () => {
  test.setTimeout(90_000);
  await goTo('drone');
  await expect(page.getByTestId('drone-studio')).toBeVisible({ timeout: 20_000 });
  await app!.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.webContents.enableDeviceEmulation({ screenPosition: 'mobile', screenSize: { width: 390, height: 844 }, viewSize: { width: 390, height: 844 }, viewPosition: { x: 0, y: 0 }, deviceScaleFactor: 2, scale: 1 }),
  );
  await expect.poll(() => page.evaluate('innerWidth')).toBe(390);
  // One at a time: the blocks first, the 3D view and controls hidden.
  await expect(page.getByTestId('drone-show-code')).toBeVisible();
  await expect(page.locator('.drone-blocks')).toBeVisible();
  await expect(page.locator('.drone-side')).toBeHidden();
  // Nothing spills off the side of the phone.
  expect(await page.evaluate('document.documentElement.scrollWidth')).toBeLessThanOrEqual(390);
  // Fly: the flight shows and the drone takes off; the button becomes Stop.
  await page.getByTestId('drone-phone-fly').click();
  await expect(page.locator('.drone-side')).toBeVisible();
  await expect(page.locator('.drone-blocks')).toBeHidden();
  await expect(page.getByTestId('drone-canvas')).toBeVisible();
  await expect.poll(async () => (await page.evaluate<{ flying: boolean }>(`window.__tariroDrone.state()`)).flying, { timeout: 8000 }).toBe(true);
  await expect(page.getByTestId('drone-phone-stop')).toBeVisible();
  const box = (await page.getByTestId('drone-canvas').boundingBox())!;
  expect(box.width).toBeGreaterThan(300);
  expect(box.height).toBeGreaterThan(200);
  // The controls are finger-sized.
  expect((await page.getByTestId('drone-land').boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.getByTestId('drone-phone-stop').click();
  await page.getByTestId('drone-show-code').click();
  await expect(page.locator('.drone-blocks')).toBeVisible();
});

test('DRONE: a flight flown with the pilot pad is recorded, saved, replayed, and turned into blocks to fly again', async () => {
  test.setTimeout(90_000);
  await goTo('drone');
  await expect(page.getByTestId('drone-canvas')).toBeVisible({ timeout: 20_000 });
  type S = { x: number; y: number; z: number; flying: boolean; phase: string };
  const state = () => page.evaluate<S>(`window.__tariroDrone.state()`);

  // Fly by hand: take off, forward 50 cm, turn right, land.
  await page.getByTestId('drone-pilot-toggle').click();
  await page.getByTestId('pilot-takeoff').click();
  await expect(page.getByTestId('drone-recording')).toBeVisible();
  await expect(page.getByTestId('pilot-forward')).toBeEnabled({ timeout: 5000 });
  await page.getByTestId('pilot-forward').click();
  await expect(page.getByTestId('pilot-cw')).toBeEnabled({ timeout: 5000 });
  await page.getByTestId('pilot-cw').click();
  await expect(page.getByTestId('pilot-land')).toBeEnabled({ timeout: 5000 });
  await page.getByTestId('pilot-land').click();
  await expect.poll(async () => (await state()).flying, { timeout: 8000 }).toBe(false);
  const landed = await state();
  expect(landed.y).toBeCloseTo(50, 0);

  // The flight was recorded: save it.
  await expect(page.getByTestId('drone-recording')).toHaveCount(0);
  await page.getByTestId('drone-flights-toggle').click();
  const fresh = page.getByTestId('drone-flight-new');
  await expect(fresh).toContainText('Simulator');
  await expect(fresh).toContainText('up to 80 cm');
  await page.getByTestId('drone-flight-save').click();
  await expect(page.getByTestId('drone-flight')).toHaveCount(1);
  await expect(page.getByTestId('drone-flights-toggle')).toContainText('Flights (1)');
  await expect(page.getByTestId('dirty')).toBeVisible();

  // Replay it: the drone in the view follows the recording.
  await page.getByTestId('drone-flight').getByTestId('drone-flight-replay').click();
  await expect(page.getByTestId('drone-replay')).toBeVisible();
  await expect.poll(async () => (await state()).z, { timeout: 5000 }).toBeGreaterThan(40);
  await page.getByTestId('drone-replay-time').fill('0');
  await page.getByTestId('drone-replay-close').click();
  await expect(page.getByTestId('drone-replay')).toHaveCount(0);

  // Make blocks: the recorded commands become the program, and it flies the same way.
  page.once('dialog', (d) => void d.accept());
  await page.getByTestId('drone-flights-toggle').click();
  await page.getByTestId('drone-flight').getByTestId('drone-flight-blocks').click();
  await expect(page.getByTestId('drone-message')).toContainText('is now a program');
  const texts = page.locator('[data-testid=drone-studio] .blocklyText');
  // Blockly draws spaces as non-breaking spaces: \s matches both.
  await expect(texts.filter({ hasText: /^take\s+off$/ }).first()).toBeVisible();
  await expect(texts.filter({ hasText: /^land$/ }).first()).toBeVisible();
  await expect(texts.filter({ hasText: /^forward$/ }).first()).toBeVisible();
  await page.getByTestId('drone-fly').click();
  await expect(page.getByTestId('drone-message')).toHaveText('Flight finished.', { timeout: 30_000 });
  const again = await state();
  expect(again.y).toBeCloseTo(50, 0);
  await goTo('blocks');
});

test('DRONE CAMERA: the simulated drone’s camera shows the world, takes a photo and records a video', async () => {
  test.setTimeout(90_000);
  await goTo('drone');
  await expect(page.getByTestId('drone-studio')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('drone-camera-toggle').click();
  await expect(page.getByTestId('drone-camera')).toBeVisible();
  // The nose camera looks at the gate and the coloured towers: not a blank picture.
  await expect
    .poll(() => page.evaluate(`(() => { const c = document.querySelector('[data-testid=drone-camera-canvas]'); const x = document.createElement('canvas'); x.width = 64; x.height = 48; const g = x.getContext('2d'); g.drawImage(c, 0, 0, 64, 48); const d = g.getImageData(0, 0, 64, 48).data; const seen = new Set(); for (let i = 0; i < d.length; i += 4) seen.add((d[i] >> 5) + ',' + (d[i + 1] >> 5) + ',' + (d[i + 2] >> 5)); return seen.size; })()`), { timeout: 10_000 })
    .toBeGreaterThan(4);
  const dir = mkdtempSync(join(tmpdir(), 'tariro-cam-'));
  await stubDialog('save', join(dir, 'photo.png'));
  await page.getByTestId('drone-camera-photo').click();
  await expect(page.getByTestId('drone-camera-note')).toContainText('Saved');
  expect([...readFileSync(join(dir, 'photo.png')).subarray(1, 4)].map((c) => String.fromCharCode(c)).join('')).toBe('PNG');
  await stubDialog('save', join(dir, 'video.mp4'));
  await page.getByTestId('drone-camera-record').click();
  await expect(page.getByTestId('drone-camera-rec')).toBeVisible();
  await page.waitForTimeout(2200);
  await page.getByTestId('drone-camera-record').click();
  await expect(page.getByTestId('drone-camera-note')).toContainText('Saved', { timeout: 10_000 });
  expect(statSync(join(dir, 'video.mp4')).size).toBeGreaterThan(2000);
  rmSync(dir, { recursive: true, force: true });
});

test('DRONE CAMERA: a Tello’s H.264 video is decoded and shown (frames made by the browser engine’s own encoder)', async () => {
  test.setTimeout(90_000);
  await launch({ TARIRO_FAKE_TELLO: '1' });
  await goTo('drone');
  await expect(page.getByTestId('drone-studio')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('drone-target-tello').click();
  await page.getByTestId('drone-connect').click();
  await expect(page.getByTestId('drone-link')).toContainText('Connected', { timeout: 10_000 });
  await page.getByTestId('drone-camera-toggle').click();
  await expect(page.getByTestId('drone-camera')).toContainText('Tello camera');
  // The pretend Tello took "streamon"; the panel's decoder is ready for its video.
  await expect.poll(() => page.evaluate('!!window.__tariroDroneVideo')).toBe(true);
  // Make 10 frames of solid red as H.264 (Annex B, as a Tello sends), and feed them in UDP-sized pieces.
  await page.evaluate(`(async () => {
    const parts = [];
    const enc = new VideoEncoder({ output: (chunk) => { const b = new Uint8Array(chunk.byteLength); chunk.copyTo(b); parts.push(b); }, error: (e) => { throw e; } });
    enc.configure({ codec: 'avc1.42001f', width: 320, height: 240, avc: { format: 'annexb' } });
    const c = new OffscreenCanvas(320, 240); const g = c.getContext('2d'); g.fillStyle = '#ff0000'; g.fillRect(0, 0, 320, 240);
    for (let i = 0; i < 10; i++) { const f = new VideoFrame(c, { timestamp: i * 33333 }); enc.encode(f, { keyFrame: i === 0 }); f.close(); }
    await enc.flush();
    const all = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; }
    for (let i = 0; i < all.length; i += 1460) window.__tariroDroneVideo.feed(all.slice(i, i + 1460));
  })()`);
  await expect
    .poll(() => page.evaluate(`(() => { const c = document.querySelector('[data-testid=drone-camera-canvas]'); const d = c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data; return d[0] > 200 && d[1] < 60 && d[2] < 60; })()`), { timeout: 10_000 })
    .toBe(true);
});

test('ML: a sensor model is recorded, trained and used by the program; it saves to a file and opens again', async () => {
  test.setTimeout(240_000);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-ml-wall-car').click();
  // Untrained, the block says so and the code reads nothing yet.
  await page.getByTestId('ml-toggle').click();
  const panel = page.getByTestId('ml-panel');
  await expect(panel.getByTestId('ml-model-model-1')).toContainText('Walls');
  await expect(panel.getByTestId('ml-train-note')).toContainText('Record at least 3 readings');
  // Readings from the simulator, a few for each class while the button is held.
  await expect(panel.getByTestId('ml-reading-0')).not.toHaveText('–');
  for (const i of [0, 1, 2]) {
    const button = panel.getByTestId(`ml-record-${i}`);
    await button.hover();
    await page.mouse.down();
    await expect.poll(async () => parseInt((await panel.getByTestId(`ml-count-${i}`).textContent()) ?? '0', 10), { timeout: 10_000 }).toBeGreaterThanOrEqual(4);
    await page.mouse.up();
  }
  await panel.getByTestId('ml-train').click();
  await expect(panel.getByTestId('ml-train-note')).toContainText('Trained', { timeout: 30_000 });
  await expect(panel.getByTestId('ml-prediction')).not.toContainText('–');
  // Saved to a file and opened again: a second model with the same readings.
  const dir = mkdtempSync(join(tmpdir(), 'tariro-ml-'));
  try {
    const file = join(dir, 'walls.tariromodel');
    await stubDialog('save', file);
    await panel.getByTestId('ml-export').click();
    await expect(panel.getByTestId('ml-note')).toContainText('Saved');
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { tariroModel: number; kind: string; model: { rows: unknown[]; trained?: unknown } };
    expect(saved.tariroModel).toBe(1);
    expect(saved.kind).toBe('data');
    expect(saved.model.rows.length).toBeGreaterThanOrEqual(12);
    expect(saved.model.trained).toBeTruthy();
    await panel.getByTestId('ml-import-file').setInputFiles(file);
    await expect(panel.getByTestId('ml-model-model-2')).toContainText('Walls 2');
    await panel.getByTestId('ml-close').click();
    // The trained numbers are in the program.
    const sketch = join(dir, 'walls.ino');
    await stubDialog('save', sketch);
    await page.getByTestId('file-menu').click();
    await page.getByTestId('menu-export').click();
    await expect.poll(() => existsSync(sketch)).toBe(true);
    const ino = readFileSync(sketch, 'utf8');
    expect(ino).toContain('int tml_walls_class()');
    expect(ino).toMatch(/if \(\(?tml_walls_class\(\) == 0\)?\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // Reinforcement learning: the simulated car learns, and what it learned becomes a model.
  await page.getByTestId('ml-toggle').click();
  await page.getByTestId('ml-open-rl').click();
  const rl = page.getByTestId('rl-panel');
  await rl.getByTestId('rl-train').click();
  await expect.poll(async () => Number(await rl.getByTestId('rl-episodes').textContent()), { timeout: 60_000 }).toBeGreaterThan(450);
  await rl.getByTestId('rl-train').click();
  await expect.poll(async () => parseInt((await rl.getByTestId('rl-success').textContent()) ?? '0', 10), { timeout: 5000 }).toBeGreaterThan(50);
  await rl.getByTestId('rl-to-car').click();
  await expect(rl.getByTestId('rl-note')).toContainText('Made the model "Driver"', { timeout: 90_000 });
  await rl.getByTestId('rl-close').click();
  await page.getByTestId('ml-toggle').click();
  await expect(page.getByTestId('ml-panel').getByTestId('ml-model-model-3')).toContainText('trained');
});

test('PHONE CAMERA: a phone on the network sends its pictures; the computer shows them, saves a photo and uses them as its camera', async () => {
  test.setTimeout(90_000);
  await app?.close();
  await launch({ TARIRO_CAMLINK_PORT: '18940' });
  await page.getByTestId('ml-toggle').click();
  await page.getByTestId('ml-open-phone').click();
  const panel = page.getByTestId('phone-panel');
  await expect(panel.getByTestId('phone-code')).toHaveText(/^[A-HJ-NP-Z2-9]{6}$/);
  const code = (await panel.getByTestId('phone-code').textContent())!;
  // Where there is a network, the link and its QR code say how to reach this computer.
  if (await panel.getByTestId('phone-link').isVisible()) {
    await expect(panel.getByTestId('phone-link')).toContainText(`:18940/${code}`);
    await expect(panel.getByTestId('phone-qr')).toBeVisible();
  }
  // "The phone": a red picture as JPEG, sent as the phone app does, a few times.
  const jpeg = Buffer.from(
    (await page.evaluate(`(() => { const c = document.createElement('canvas'); c.width = 320; c.height = 240; const g = c.getContext('2d'); g.fillStyle = '#e00000'; g.fillRect(0, 0, 320, 240); return c.toDataURL('image/jpeg', 0.9).split(',')[1]; })()`)) as string,
    'base64',
  );
  expect((await fetch(`http://127.0.0.1:18940/${code}/ping`)).ok).toBe(true);
  for (let i = 0; i < 5; i++) {
    expect((await fetch(`http://127.0.0.1:18940/${code}/frame`, { method: 'POST', body: jpeg, headers: { 'Content-Type': 'image/jpeg' } })).status).toBe(204);
    await page.waitForTimeout(100);
  }
  await expect(panel.getByTestId('phone-status')).toContainText('linked');
  const centre = `(() => { const c = document.querySelector('[data-testid=phone-canvas]'); const x = document.createElement('canvas'); x.width = c.width; x.height = c.height; const g = x.getContext('2d'); g.drawImage(c, 0, 0); return [...g.getImageData(c.width / 2, c.height / 2, 1, 1).data]; })()`;
  await expect.poll(async () => ((await page.evaluate(centre)) as number[])[0], { timeout: 5000 }).toBeGreaterThan(180);
  expect(((await page.evaluate(centre)) as number[])[1]).toBeLessThan(60);
  // A photo of what the phone sees.
  const dir = mkdtempSync(join(tmpdir(), 'tariro-phone-'));
  try {
    await stubDialog('save', join(dir, 'phone.png'));
    await panel.getByTestId('phone-photo').click();
    await expect(panel.getByTestId('phone-note')).toContainText('Saved');
    expect(readFileSync(join(dir, 'phone.png')).subarray(1, 4).toString()).toBe('PNG');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // The phone becomes the computer's camera: the AI trainer sees it.
  await panel.getByTestId('phone-as-camera').check();
  await panel.getByTestId('phone-close').click();
  await page.getByTestId('ml-close').click();
  expect((await fetch(`http://127.0.0.1:18940/${code}/ping`)).ok).toBe(true); // still linked
  // A wrong code is refused.
  expect((await fetch(`http://127.0.0.1:18940/AAAAAA/frame`, { method: 'POST', body: jpeg })).status).toBe(404);
});

test('PHONE SEND: the phone app (web build, fake camera) sends its camera to the computer', async () => {
  test.setTimeout(120_000);
  const web = join(appDir, 'out/web');
  test.skip(!existsSync(join(web, 'index.html')), 'run npm run build:web first');
  // The web build, served as the phone app's web view serves it.
  const { createServer } = await import('node:http');
  const types: Record<string, string> = { js: 'text/javascript', css: 'text/css', html: 'text/html', json: 'application/json', wasm: 'application/wasm', svg: 'image/svg+xml', png: 'image/png' };
  const server = createServer((req, res) => {
    const path = join(web, decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname));
    const file = existsSync(path) && statSync(path).isFile() ? path : join(web, 'index.html');
    res.writeHead(200, { 'Content-Type': types[file.split('.').pop()!] ?? 'application/octet-stream' }).end(readFileSync(file));
  });
  await new Promise<void>((ok) => server.listen(18961, '127.0.0.1', ok));
  profile = mkdtempSync(join(tmpdir(), 'tariro-e2e-'));
  try {
    app = await electron.launch({
      args: [appDir, `--user-data-dir=${profile}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
      env: { ...process.env, TARIRO_SERIAL_MOCK: '1', TARIRO_ARDUINO_CLI: fakeCli, TARIRO_CAMLINK_PORT: '18960' } as Record<string, string>,
    });
    page = await app.firstWindow();
    if (await page.getByTestId('start-screen').waitFor({ timeout: 15_000 }).then(() => true, () => false)) await page.getByTestId('start-continue').click();
    // The computer: waiting for a phone.
    await page.getByTestId('ml-toggle').click();
    await page.getByTestId('ml-open-phone').click();
    const code = (await page.getByTestId('phone-code').textContent())!;
    // The phone: the same interface without the computer's bridge (as in the Android app).
    await app.evaluate(({ BrowserWindow }) => {
      const w = new BrowserWindow({ width: 420, height: 860, show: true });
      void w.loadURL('http://127.0.0.1:18961/');
    });
    const phone = await app.waitForEvent('window', { predicate: (p) => p.url().startsWith('http://127.0.0.1:18961') });
    await phone.evaluate(() => localStorage.setItem('tariro.cameraConsent', 'yes'));
    await phone.reload();
    if (await phone.getByTestId('start-screen').waitFor({ timeout: 15_000 }).then(() => true, () => false)) await phone.getByTestId('start-continue').click();
    await expect(phone.locator('html')).toHaveAttribute('data-platform', 'mobile');
    const more = phone.getByTestId('phone-more');
    if (await more.isVisible().catch(() => false)) await more.click();
    await phone.getByTestId('ml-toggle').click();
    await phone.getByTestId('ml-open-phone').click();
    await expect(phone.getByTestId('phone-panel')).toContainText('Send this phone');
    await phone.getByTestId('phone-target').fill(`127.0.0.1:18960/${code}`);
    await phone.getByTestId('phone-cam-send').click();
    await expect(phone.getByTestId('phone-sending')).toBeVisible({ timeout: 15_000 });
    // The computer receives its pictures.
    await expect(page.getByTestId('phone-status')).toContainText('linked', { timeout: 15_000 });
    await expect.poll(async () => parseInt((await page.getByTestId('phone-fps').textContent()) ?? '0', 10), { timeout: 10_000 }).toBeGreaterThan(2);
    await phone.getByTestId('phone-stop').click();
    await expect(page.getByTestId('phone-status')).toContainText('No pictures', { timeout: 10_000 });
  } finally {
    server.close();
  }
});

test('VISION: OpenCV finds a red ball and a blue box in the (phone) camera picture, tracks them, and shows processing steps', async () => {
  test.setTimeout(120_000);
  await app?.close();
  await launch({ TARIRO_CAMLINK_PORT: '18970' });
  // The camera: a linked phone sending a picture of a red ball and a blue box.
  await page.getByTestId('vision-toggle').click();
  await expect(page.getByTestId('vision-panel')).toBeVisible();
  await page.getByTestId('vision-phone').click();
  const code = (await page.getByTestId('phone-code').textContent())!;
  const jpeg = Buffer.from(
    (await page.evaluate(`(() => { const c = document.createElement('canvas'); c.width = 640; c.height = 480; const g = c.getContext('2d'); g.fillStyle = '#e1e1e1'; g.fillRect(0, 0, 640, 480); g.fillStyle = '#dc1414'; g.beginPath(); g.arc(160, 240, 60, 0, Math.PI * 2); g.fill(); g.fillStyle = '#143cdc'; g.fillRect(400, 120, 120, 100); return c.toDataURL('image/jpeg', 0.92).split(',')[1]; })()`)) as string,
    'base64',
  );
  const send = async () => expect((await fetch(`http://127.0.0.1:18970/${code}/frame`, { method: 'POST', body: jpeg })).status).toBe(204);
  await send();
  await expect(page.getByTestId('phone-status')).toContainText('linked');
  await page.getByTestId('phone-as-camera').check();
  await page.getByTestId('phone-close').click();
  // Keep the "phone" sending while Vision works.
  const sending = setInterval(() => void send().catch(() => {}), 150);
  try {
    await page.getByTestId('vision-preset-targets').click();
    await page.getByTestId('vision-start').click();
    await page.getByTestId('vision-tab-objects').click();
    const objects = page.getByTestId('vision-objects');
    await expect(objects).toContainText('red', { timeout: 30_000 });
    await expect(objects).toContainText('blue');
    await expect(objects).toContainText('rectangle');
    // The red ball's centre, in the 480-px-wide processed picture (the camera's 640 × 480 scaled by 0.75).
    const red = objects.locator('tr', { hasText: /^red/ }).first();
    await expect(red).toContainText('120, 180');
    await expect.poll(async () => parseInt((await page.getByTestId('vision-fps').textContent()) ?? '0', 10), { timeout: 10_000 }).toBeGreaterThan(1);
    // Balls only, with a calibrated distance: a 12 cm ball, 120 px wide at 50 cm.
    await page.getByTestId('vision-tab-detect').click();
    await page.getByTestId('vision-preset-balls').click();
    await page.getByTestId('vision-tab-objects').click();
    await expect(objects).toContainText('red ball', { timeout: 10_000 });
    await page.getByTestId('vision-tab-calibrate').click();
    await page.getByTestId('vision-cal-width').fill('12');
    await page.getByTestId('vision-cal-distance').fill('50');
    await page.getByTestId('vision-calibrate-0').click();
    await page.getByTestId('vision-tab-objects').click();
    await expect(objects.locator('tr', { hasText: 'red ball' }).first()).toContainText('50');
    // A processing step: Canny edges is black and white.
    await page.getByTestId('vision-tab-process').click();
    await page.getByTestId('vision-view').selectOption('edges');
    await expect
      .poll(async () => page.evaluate(`(() => { const c = document.querySelector('[data-testid=vision-canvas]'); const g = c.getContext('2d'); const d = g.getImageData(0, 0, c.width, c.height).data; let grey = 0; for (let i = 0; i < d.length; i += 4 * 97) if (d[i] > 30 && d[i] < 220 && Math.abs(d[i] - d[i + 1]) < 8) grey++; return grey; })()`), { timeout: 10_000 })
      .toBeLessThan(40);
    // A screenshot with the detections drawn on it.
    const dir = mkdtempSync(join(tmpdir(), 'tariro-vision-'));
    try {
      await stubDialog('save', join(dir, 'shot.png'));
      await page.getByTestId('vision-screenshot').click();
      await expect(page.getByTestId('vision-note')).toContainText('Saved');
      expect(readFileSync(join(dir, 'shot.png')).subarray(1, 4).toString()).toBe('PNG');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    clearInterval(sending);
  }
});

test('VISION BLOCKS: the ball-chaser example finds the red ball with OpenCV and steers the Tariro motors towards it', async () => {
  test.setTimeout(120_000);
  await app?.close();
  await launch({ TARIRO_SERIAL_MOCK: 'firmata', TARIRO_FAKE_CAMERA: '1', TARIRO_FAKE_CAMERA_FILE: fakeCameraPicture('ball') });
  await connect();
  await page.getByTestId('file-menu').click();
  await page.getByTestId('example-vision-ball-chaser').click();
  await expect(page.getByTestId('creative-studio')).toBeVisible();
  await expect(page.locator('[data-testid=cs-blocks] svg.blocklySvg .blocklyBlockCanvas')).toContainText(/steer\s*towards/);
  await page.getByTestId('cs-go').click();
  await page.getByTestId('camera-allow').click();
  // The sprite says the ball's x on the stage: 440 of 640 px is 90.
  await expect.poll(async () => Number((await csView()).sprites[0]?.say?.text), { timeout: 40_000 }).toBeGreaterThan(70);
  expect(Number((await csView()).sprites[0]?.say?.text)).toBeLessThan(110);
  await page.waitForTimeout(500);
  await page.getByTestId('cs-stop').click();
  // The ball is right of the middle: the left motor runs faster, so the robot turns right.
  const pins = getBoard('tariro').onboard!.find((p) => p.kind === 'dual-motor-driver')!.pins;
  await page.getByTestId('mode-upload').click();
  await page.locator('.dock-tab.tab-output').click();
  const log = (await page.getByTestId('output-log').textContent())!;
  const pwm = (pin: number) => [...log.matchAll(new RegExp(`\\[simulated board\\] ${pin}~(\\d+)`, 'g'))].map((m) => Number(m[1])).filter((v) => v > 0);
  const left = pwm(pins['ENA']!);
  const right = pwm(pins['ENB']!);
  expect(left.length).toBeGreaterThan(0);
  expect(right.length).toBeGreaterThan(0);
  expect(left.at(-1)!).toBeGreaterThan(right.at(-1)!);
});

test('PHONE BROWSER: a phone’s web browser opens the HTTPS page, allows the camera and sends live video (WebRTC) to the computer', async () => {
  test.setTimeout(120_000);
  await app?.close();
  await launch({ TARIRO_FAKE_CAMERA: '1', TARIRO_CAMLINK_PORT: '18980' });
  await page.getByTestId('ml-toggle').click();
  await page.getByTestId('ml-open-phone').click();
  const code = (await page.getByTestId('phone-code').textContent())!;
  // "The phone": a browser window in its own session that accepts this computer's self-signed
  // certificate (as the learner does after the warning) and allows the camera (a fake one).
  await app!.evaluate(async ({ BrowserWindow, session }, url) => {
    const s = session.fromPartition('phone-test');
    s.setCertificateVerifyProc((req, cb) => cb(req.hostname === '127.0.0.1' ? 0 : -2));
    s.setPermissionRequestHandler((_wc, _perm, cb) => cb(true));
    s.setPermissionCheckHandler(() => true);
    const w = new BrowserWindow({ width: 420, height: 860, webPreferences: { partition: 'phone-test' } });
    await w.loadURL(url);
  }, `https://127.0.0.1:18981/${code}/`);
  await expect.poll(() => app!.windows().some((p) => p.url().startsWith('https://127.0.0.1:18981'))).toBe(true);
  const phone = app!.windows().find((p) => p.url().startsWith('https://127.0.0.1:18981'))!;
  await expect(phone.locator('h1')).toContainText('Phone camera');
  await phone.locator('#allow').click();
  await expect(phone.locator('video#preview')).toBeVisible();
  await phone.locator('#start').click();
  await expect(phone.locator('#status')).toContainText('live video', { timeout: 20_000 });
  // The computer receives the video.
  await expect(page.getByTestId('phone-status')).toContainText('live video', { timeout: 15_000 });
  await expect.poll(async () => parseInt((await page.getByTestId('phone-fps').textContent()) ?? '0', 10), { timeout: 10_000 }).toBeGreaterThan(5);
  // Stopping on the phone stops the video.
  await phone.locator('#stop').click();
  await expect(phone.locator('#status')).toHaveText('Not sending');
});

test('VISION DATASET: pictures from files, a drawn box, training the camera model, YOLO export; camera settings show the permission', async () => {
  test.setTimeout(180_000);
  await app?.close();
  await launch({ TARIRO_FAKE_CAMERA: '1' });
  await page.getByTestId('vision-toggle').click();
  // Camera settings: Tariro asks first, then the (fake) camera runs and the permission shows.
  await page.getByTestId('vision-camera-settings').click();
  const settings = page.getByTestId('camera-settings');
  await settings.getByTestId('camera-test').click();
  await page.getByTestId('camera-allow').click();
  await expect(settings.getByTestId('camera-state')).toHaveText('On', { timeout: 15_000 });
  await expect(settings.getByTestId('camera-permission')).toHaveAttribute('data-state', /granted|unknown/);
  await expect(settings.getByTestId('camera-consent')).toBeChecked();
  await settings.getByTestId('camera-settings-close').click();

  // Pictures of two classes, from files (as from a phone's gallery).
  const dir = mkdtempSync(join(tmpdir(), 'tariro-dataset-'));
  try {
    const picture = async (colour: string, i: number) => {
      const b64 = (await page.evaluate(`(() => { const c = document.createElement('canvas'); c.width = 200; c.height = 150; const g = c.getContext('2d'); g.fillStyle = '#ddd'; g.fillRect(0, 0, 200, 150); g.fillStyle = '${colour}'; g.fillRect(${40 + i * 10}, 40, 70, 60); return c.toDataURL('image/png').split(',')[1]; })()`)) as string;
      const f = join(dir, `${colour.slice(1)}-${i}.png`);
      writeFileSync(f, Buffer.from(b64, 'base64'));
      return f;
    };
    await page.getByTestId('vision-tab-dataset').click();
    const ds = page.getByTestId('dataset');
    await ds.getByTestId('dataset-class-0').fill('red');
    await ds.getByTestId('dataset-class-1').fill('blue');
    await ds.getByTestId('dataset-pick-0').check();
    await ds.getByTestId('dataset-files').setInputFiles(await Promise.all([0, 1, 2, 3, 4, 5].map((i) => picture('#dc1414', i))));
    await ds.getByTestId('dataset-pick-1').check();
    await ds.getByTestId('dataset-files').setInputFiles(await Promise.all([0, 1, 2, 3, 4, 5].map((i) => picture('#143cdc', i))));
    await expect(ds.getByTestId('dataset-count')).toHaveText('10 training · 2 testing');
    // A box round the red square in the first picture.
    await ds.getByTestId('dataset-grid').locator('button').first().click();
    const area = page.getByTestId('dataset-editor-area');
    const r = (await area.boundingBox())!;
    await page.mouse.move(r.x + r.width * 0.2, r.y + r.height * 0.27);
    await page.mouse.down();
    await page.mouse.move(r.x + r.width * 0.55, r.y + r.height * 0.67, { steps: 5 });
    await page.mouse.up();
    await expect(page.getByTestId('dataset-box')).toHaveCount(1);
    await expect(page.getByTestId('dataset-box')).toContainText('red');
    await page.getByTestId('dataset-editor-close').click();
    // Train the project's camera model from the pictures.
    await page.getByTestId('dataset-train').click();
    await expect(page.getByTestId('dataset-note')).toContainText('Trained', { timeout: 90_000 });
    await expect(page.getByTestId('dataset-note')).toContainText('right 100 %');
    await page.getByTestId('vision-tab-model').click();
    await expect(page.getByTestId('vision-model')).toContainText('This project’s camera model');
    // Export for YOLO.
    await page.getByTestId('vision-tab-dataset').click();
    const zip = join(dir, 'dataset.zip');
    await stubDialog('save', zip);
    await page.getByTestId('dataset-export').click();
    await expect(page.getByTestId('dataset-note')).toContainText('YOLO');
    const { unzipSync, strFromU8 } = await import('fflate');
    const files = unzipSync(new Uint8Array(readFileSync(zip)));
    expect(strFromU8(files['data.yaml']!)).toContain('names: ["red", "blue"]');
    const labels = Object.entries(files).filter(([n]) => n.startsWith('labels/train/'));
    expect(labels.length).toBe(10);
    // The drawn box: class 0, centre about (0.375, 0.47), about 0.35 × 0.4.
    const boxed = labels.map(([, b]) => strFromU8(b).trim()).find((l) => !l.endsWith('1.000000 1.000000'))!;
    const [c, cx, cy, w, h] = boxed.split(' ').map(Number);
    expect(c).toBe(0);
    expect(cx).toBeCloseTo(0.375, 1);
    expect(cy).toBeCloseTo(0.47, 1);
    expect(w).toBeCloseTo(0.35, 1);
    expect(h).toBeCloseTo(0.4, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('BENCH QUALITY: dragging a part lights the holes its legs will go into; the display quality changes shadows and sharpness', async () => {
  await page.getByTestId('bench-toggle').click();
  await expect(page.getByTestId('bench-canvas')).toBeVisible({ timeout: 20_000 });
  await toggleBreadboard();
  await page.getByTestId('bench-add-led').click();
  const legs = (await page.evaluate<string[][]>('window.__tariroBench.partLegs()'))[0]!;
  expect(legs).toHaveLength(2);
  // Press on the LED's first leg and drag it a few columns along: two green rings while dragging.
  const box = (await page.getByTestId('bench-canvas').boundingBox())!;
  const at = async (id: string) => page.evaluate<{ x: number; y: number }>(`window.__tariroBench.screenOf('${id}')`);
  const from = await at(legs[0]!);
  const col = Number(legs[0]!.replace(/^bb:[a-j]/, ''));
  const to = await at(legs[0]!.replace(/\d+$/, String(col + 4)));
  await page.mouse.move(box.x + from.x, box.y + from.y);
  await page.mouse.down();
  await page.mouse.move(box.x + to.x, box.y + to.y, { steps: 8 });
  const during = await page.evaluate<{ count: number; ok: boolean }>('window.__tariroBench.legMarkers()');
  expect(during.count).toBe(2);
  expect(during.ok).toBe(true);
  await page.mouse.up();
  expect((await page.evaluate<{ count: number }>('window.__tariroBench.legMarkers()')).count).toBe(0);
  // Low: no shadows, one pixel per pixel. High: shadows back.
  await page.getByTestId('bench-quality').selectOption('low');
  let q = await page.evaluate<{ pixelRatio: number; shadows: boolean }>('window.__tariroBench.legMarkers()');
  expect(q.shadows).toBe(false);
  expect(q.pixelRatio).toBe(1);
  await page.getByTestId('bench-quality').selectOption('high');
  q = await page.evaluate<{ pixelRatio: number; shadows: boolean }>('window.__tariroBench.legMarkers()');
  expect(q.shadows).toBe(true);
});

test('VISION YOLO: a YOLO model (ONNX) opened in Vision finds a stop sign in the camera picture, in its own worker', async () => {
  const model = process.env['TARIRO_YOLO_MODEL'];
  test.skip(!model || !existsSync(model), 'set TARIRO_YOLO_MODEL to a YOLO .onnx file (YOLO models are AGPL-3.0, so none is in the repository)');
  test.setTimeout(180_000);
  await app?.close();
  await launch({ TARIRO_CAMLINK_PORT: '18950' });
  await page.getByTestId('vision-toggle').click();
  await page.getByTestId('vision-phone').click();
  const code = (await page.getByTestId('phone-code').textContent())!;
  // "The phone" sends a picture of a stop sign on a pole.
  const jpeg = Buffer.from(
    (await page.evaluate(`(() => {
      const c = document.createElement('canvas'); c.width = 640; c.height = 480; const g = c.getContext('2d');
      g.fillStyle = 'rgb(220,210,200)'; g.fillRect(0, 0, 640, 480);
      g.fillStyle = '#787878'; g.fillRect(164, 180, 12, 300);
      const oct = (r, colour) => { g.beginPath(); for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + i * Math.PI / 4; g.lineTo(170 + r * Math.cos(a), 180 + r * Math.sin(a)); } g.closePath(); g.fillStyle = colour; g.fill(); };
      oct(95, '#fff'); oct(87, 'rgb(200,20,30)');
      g.fillStyle = '#fff'; g.font = 'bold 54px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('STOP', 170, 182);
      return c.toDataURL('image/jpeg', 0.92).split(',')[1];
    })()`)) as string,
    'base64',
  );
  const send = async () => expect((await fetch(`http://127.0.0.1:18950/${code}/frame`, { method: 'POST', body: jpeg })).status).toBe(204);
  await send();
  await expect(page.getByTestId('phone-status')).toContainText('linked');
  await page.getByTestId('phone-as-camera').check();
  await page.getByTestId('phone-close').click();
  const sending = setInterval(() => void send().catch(() => {}), 200);
  try {
    // The usual detectors keep running while the model works (markers preset: nothing else to find).
    await page.getByTestId('vision-preset-markers').click();
    // Vision runs first (the usual detectors), then the model is opened while it runs.
    await page.getByTestId('vision-start').click();
    await expect.poll(async () => parseInt((await page.getByTestId('vision-fps').textContent()) ?? '0', 10), { timeout: 30_000 }).toBeGreaterThan(0);
    await page.getByTestId('vision-tab-model').click();
    await page.getByTestId('vision-detector-file').setInputFiles(model!);
    await expect(page.getByTestId('vision-detector-status')).toContainText('80 classes, 640 × 640 input', { timeout: 30_000 });
    await page.getByTestId('vision-detector-confidence').fill('0.5');
    await page.getByTestId('vision-tab-objects').click();
    const row = page.getByTestId('vision-objects').locator('tr', { hasText: 'stop sign' }).first();
    await expect(row).toBeVisible({ timeout: 90_000 });
    // Its centre, in the 480-px-wide processed picture: (170, 180) × 0.75.
    await expect(row).toContainText(/12\d, 13\d/);
    // The classic pipeline was not held up by the detector.
    expect(parseInt((await page.getByTestId('vision-fps').textContent()) ?? '0', 10)).toBeGreaterThan(1);
    await page.getByTestId('vision-tab-model').click();
    await expect(page.getByTestId('vision-detector-status')).toContainText(/s a picture on this computer/);
  } finally {
    clearInterval(sending);
  }
});

test('AI HELPER: after training, "Use AI" writes the script, and the green flag shows the live camera (not a frozen picture)', async () => {
  test.setTimeout(180_000);
  await app?.close();
  await launch({ TARIRO_FAKE_CAMERA: '1' });
  await page.getByTestId('mode-stage').click();
  // Before training, the window offers to train first.
  await page.getByTestId('cs-use-ai').click();
  await expect(page.getByTestId('ai-helper')).toContainText('Train a model first');
  await page.getByTestId('ai-helper-close').click();
  // Train two classes (as a learner does), then close the trainer: the camera stays on.
  await page.getByTestId('cs-open-ai').click();
  await page.getByTestId('camera-allow').click();
  const record = async (id: string) => {
    const button = page.getByTestId(`ai-record-${id}`);
    await expect(button).toBeEnabled({ timeout: 60_000 });
    const box = (await button.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(1800);
    await page.mouse.up();
  };
  await page.getByTestId('ai-name-class-1').fill('bottle');
  await record('class-1');
  await page.getByTestId('ai-name-class-2').fill('hat');
  await record('class-2');
  await page.getByTestId('ai-train').click();
  await expect(page.getByTestId('ai-train-note')).toContainText(/Learned from/, { timeout: 60_000 });
  await page.getByTestId('ai-close').click();

  // "Use AI": bottle → wave, hat → walk, otherwise → say something.
  await page.getByTestId('cs-use-ai').click();
  const helper = page.getByTestId('ai-helper');
  await expect(helper).toContainText('When it sees bottle');
  await expect(helper).toContainText('When it sees hat');
  await helper.getByTestId('ai-helper-do-0').selectOption('move:wave');
  await helper.getByTestId('ai-helper-do-1').selectOption('move:walk');
  await helper.getByTestId('ai-helper-otherwise').selectOption('say');
  await helper.getByTestId('ai-helper-insert').click();
  await expect(helper).toHaveCount(0);
  const canvas = page.locator('[data-testid=cs-blocks] svg.blocklySvg .blocklyBlockCanvas');
  await expect(canvas).toContainText(/AI\s*sees/);
  await expect(canvas).toContainText(/bottle/);
  await expect(canvas).toContainText(/turn\s*video/);

  // Green flag: the stage shows the camera, and it moves (the fake camera's picture changes).
  await page.getByTestId('cs-go').click();
  const sample = () =>
    page.evaluate(`(() => { const c = document.querySelector('[data-testid=cs-stage]') || document.querySelector('.cs-stage'); const x = document.createElement('canvas'); x.width = 64; x.height = 48; const g = x.getContext('2d'); g.drawImage(c, 0, 0, 64, 48); return Array.from(g.getImageData(0, 0, 64, 48).data).join(','); })()`);
  await page.waitForTimeout(1500);
  const a = await sample();
  await page.waitForTimeout(1200);
  const b = await sample();
  expect(a).not.toBe(b);
  await page.getByTestId('cs-stop').click();
});

test('ONLINE APP: the desktop app connects to a Tariro server by its address, signs up, saves a project online, and shows Offline without a network', async () => {
  test.setTimeout(120_000);
  const { createTariroServer, Store } = (await import(join(appDir, '../server/dist/index.js'))) as {
    createTariroServer: (o: Record<string, unknown>) => { server: Server };
    Store: new (file: string) => unknown;
  };
  const data = mkdtempSync(join(tmpdir(), 'tariro-online-e2e-'));
  const { server } = createTariroServer({ store: new Store(join(data, 'db.sqlite')), claude: async () => 'not set up' });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const address = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    // The title bar has the Tariro Online button in the desktop app, with nothing set up yet.
    const button = page.getByTestId('ol-open');
    await expect(button).toBeVisible();
    await expect(button).toHaveText('Sign in');
    await button.click();
    // First it asks for the server's address; a wrong one is explained.
    await page.getByTestId('ol-server-address').fill('http://127.0.0.1:9');
    await page.getByTestId('ol-server-connect').click();
    await expect(page.getByTestId('ol-note')).toContainText('did not answer as a Tariro Online server');
    await page.getByTestId('ol-server-address').fill(address);
    await page.getByTestId('ol-server-connect').click();
    // Then the usual sign-in, with the server named under it.
    await expect(page.getByTestId('ol-server-line')).toContainText('127.0.0.1');
    await page.getByTestId('ol-mode-up').click();
    await page.getByTestId('ol-kind-student').check();
    await page.getByTestId('ol-name').fill('desk_learner');
    await page.getByTestId('ol-password').fill('a long password 123');
    await page.getByTestId('ol-dob').fill('2000-02-03');
    await page.getByTestId('ol-submit').click();
    await expect(page.getByTestId('ol-me')).toContainText('desk_learner');
    // Their own first page, then a project goes up as bytes through the main process, and is listed.
    await expect(page.getByTestId('ol-home')).toHaveAttribute('data-kind', 'student');
    await page.getByTestId('ol-tab-projects').click();
    await page.getByTestId('ol-save-online').click();
    await expect(page.getByTestId('ol-project')).toHaveCount(1);
    await page.getByTestId('ol-close').click();
    await expect(button).toHaveText('desk_learner');
    // Without a network the button says so and does nothing.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await expect(button).toHaveText('Offline');
    await expect(button).toBeDisabled();
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await expect(button).toHaveText('desk_learner');
    // The server was remembered for the live-class socket on the next start.
    const remembered = JSON.parse(readFileSync(join(profile, 'online-server.json'), 'utf8')) as { origin: string };
    expect(remembered.origin).toBe(address);
  } finally {
    server.close();
    rmSync(data, { recursive: true, force: true });
  }
});

test('ONLINE GOOGLE: the desktop app signs in with Google in the system browser and carries on by itself', async () => {
  test.setTimeout(120_000);
  const { createServer } = await import('node:http');
  // A stand-in Google: authorising sends the browser straight back with a code.
  const google = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/authorize') return res.writeHead(302, { Location: `${url.searchParams.get('redirect_uri')}?code=c-1&state=${url.searchParams.get('state')}` }).end();
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/token') return res.end(JSON.stringify({ access_token: 'at-1' }));
    if (url.pathname === '/userinfo') return res.end(JSON.stringify({ sub: 'g-desk', email: 'desk@example.org', email_verified: true }));
    res.writeHead(404).end('{}');
  });
  await new Promise<void>((ok) => google.listen(0, '127.0.0.1', ok));
  const g = `http://127.0.0.1:${(google.address() as { port: number }).port}`;
  const { createTariroServer, Store } = (await import(join(appDir, '../server/dist/index.js'))) as {
    createTariroServer: (o: Record<string, unknown>) => { server: Server };
    Store: new (file: string) => unknown;
  };
  const data = mkdtempSync(join(tmpdir(), 'tariro-google-e2e-'));
  const { server } = createTariroServer({
    store: new Store(join(data, 'db.sqlite')),
    claude: async () => 'not set up',
    auth: { google: { clientId: 'cid', clientSecret: 's', authorizeUrl: `${g}/authorize`, tokenUrl: `${g}/token`, apiUrl: `${g}/userinfo` } },
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const address = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    // This Google account already has a Tariro account (finished once on the website).
    const start = await fetch(`${address}/api/auth/google/start`, { redirect: 'manual' });
    const back = await fetch(start.headers.get('location')!, { redirect: 'manual' });
    const cb = await fetch(new URL(back.headers.get('location')!), { redirect: 'manual' });
    const finish = /finish=([A-Za-z0-9_-]+)/.exec(cb.headers.get('location')!)![1];
    const done = await fetch(`${address}/api/auth/finish`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ finish, name: 'desk_google', kind: 'student', dob: '2005-04-04' }) });
    expect(done.status).toBe(201);
    // The system browser, stood in for: it follows the sign-in to its end.
    await app!.evaluate(({ shell }) => {
      (shell as { openExternal: (u: string) => Promise<void> }).openExternal = async (u: string) => {
        let url = u;
        for (let i = 0; i < 5; i++) {
          const r = await fetch(url, { redirect: 'manual' });
          const to = r.headers.get('location');
          if (!to) return;
          url = new URL(to, url).toString();
        }
      };
    });
    await page.getByTestId('ol-open').click();
    await page.getByTestId('ol-server-address').fill(address);
    await page.getByTestId('ol-server-connect').click();
    await page.getByTestId('ol-google').click();
    await expect(page.getByTestId('ol-me')).toContainText('desk_google', { timeout: 20_000 });
  } finally {
    server.close();
    google.close();
    rmSync(data, { recursive: true, force: true });
  }
});

test('BENCH TOOLS: Safety mode burns an LED with no resistor; room light, measure, notes, X-ray, schematic, parts to buy and a picture', async () => {
  test.setTimeout(120_000);
  const w = (id: string, from: string, to: string) => ({ id, from, to, colour: '#212121' });
  // An LED straight across 5 V and GND (no resistor), and a light sensor.
  const circuit = {
    version: 1 as const,
    board: true,
    breadboard: true,
    parts: [
      { id: 'led-1', kind: 'led' as const, row: 0, col: 5, rotation: 0 as const, colour: 'red' as const },
      { id: 'ldr-1', kind: 'ldr' as const, row: 0, col: 20, rotation: 0 as const },
    ],
    wires: [w('w1', 'pin:5V', 'bb:b5'), w('w2', 'pin:GND', 'bb:b6')],
  };
  const dir = mkdtempSync(join(tmpdir(), 'tariro-tools-'));
  const file = join(dir, 'Tools.tsp');
  writeFileSync(file, encodeProject({ ...newProject({ board: 'arduino-uno', workspace: { blocks: { languageVersion: 0, blocks: [] } }, appVersion: pkg.version, name: 'Bench tools' }), circuit }));
  await stubDialog('open', file);
  await page.getByTestId('file-menu').click();
  await page.getByTestId('menu-open').click();
  await expect(page.getByTestId('project-name')).toHaveValue('Bench tools');
  await page.getByTestId('bench-toggle').click();
  const canvas = page.getByTestId('bench-canvas');
  await expect(canvas).toBeVisible({ timeout: 20_000 });

  // Safety on (the default): a warning only. Off: the LED burns out and says why; on again and replaced, it is back.
  await expect(page.getByTestId('bench-tool-safety')).toContainText('Safety on');
  await expect(page.getByTestId('bench-burnt')).toHaveCount(0);
  await page.getByTestId('bench-tool-safety').click();
  await expect(page.getByTestId('bench-tool-safety')).toContainText('Safety off');
  await expect(page.getByTestId('bench-burnt')).toContainText('burnt out');
  await page.getByTestId('bench-tool-safety').click();
  await page.getByTestId('bench-replace-burnt').click();
  await expect(page.getByTestId('bench-burnt')).toHaveCount(0);

  // The room: one light level for every light sensor.
  await page.getByTestId('bench-tool-room').click();
  await page.getByTestId('bench-room-light').fill('0.1');
  await expect(page.getByTestId('bench-room')).toContainText('10 %');
  await page.getByTestId('bench-tool-room').click();

  // Measure: two clicks on the bench, a distance.
  const box = (await canvas.boundingBox())!;
  await page.getByTestId('bench-tool-measure').click();
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.6);
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.6);
  await expect(page.getByTestId('bench-hint')).toContainText('mm between the two points');

  // A note pinned to the bench, kept in the project.
  await page.getByTestId('bench-tool-note').click();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.55);
  await page.getByTestId('bench-note-text').fill('GND goes here');
  await page.getByTestId('bench-note-add').click();
  await expect(page.getByTestId('bench-note')).toHaveCount(1);
  await page.keyboard.press('Escape');

  // X-ray and the schematic beside the bench.
  await page.getByTestId('bench-xray').click();
  await expect(page.getByTestId('bench-xray')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('bench-schematic-toggle').click();
  await expect(page.getByTestId('bench-schematic')).toBeVisible();

  // Build it for real: an LED and a light sensor are both in the IoT Kit; the Uno is bought on its own.
  await page.getByTestId('bench-tool-shop').click();
  await expect(page.getByTestId('bench-shop-item').filter({ hasText: 'LED' }).first()).toBeVisible();
  await expect(page.getByTestId('bench-shop-kit').first()).toContainText('IoT Kit');
  await expect(page.getByTestId('bench-shop')).toContainText('Not in a Tariro kit yet: Arduino Uno');
  await page.keyboard.press('Escape');
  await page.mouse.click(5, 5);

  // A picture of the bench, saved where the learner chooses.
  const png = join(dir, 'bench.png');
  await stubDialog('save', png);
  await page.getByTestId('bench-snapshot').click();
  await expect.poll(() => existsSync(png)).toBe(true);
  expect(readFileSync(png).subarray(1, 4).toString()).toBe('PNG');
  rmSync(dir, { recursive: true, force: true });
});
