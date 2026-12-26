/* global document, innerWidth -- used inside page.evaluate, which runs in the page */
// Tariro Online v1, end to end in two browsers (a teacher and a 10-year-old student) and at phone size:
// sign-up by role and age, class code and link, roster, live class (mirror, pointer, hand up, video and
// voice), copying the teacher's work, the code agent (Claude stood in for: nothing leaves this machine),
// saving online, the forum's age rule, the teacher's view of agent use.
//
//   npm run build -w @tariro-studio/server && npm run build:web -w @tariro-studio/app
//   node scripts/online-v1-flow.mjs [screenshot folder]
//
// Needs Chrome at /opt/google/chrome/chrome (or CHROME). The server listens on 127.0.0.1 with a new
// database in the system's temporary folder.
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(fileURLToPath(import.meta.url), '../..');
const { chromium } = await import(join(ROOT, 'node_modules/playwright-core/index.mjs'));
const { createTariroServer, Store } = await import(join(ROOT, 'packages/server/dist/index.js'));
const SP = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'tariro-online-'));
mkdirSync(join(SP, 'shots'), { recursive: true });
const store = new Store(join(mkdtempSync(join(tmpdir(), 'tariro-online-data-')), 'library.sqlite'));
const claude = async () => ({ beta: { messages: { create: async () => {
  return { stop_reason: 'tool_use', usage: { input_tokens: 500, output_tokens: 80 }, content: [
    { type: 'text', text: 'Your LED is turned on but never off, so it stays lit. Add a wait, then turn it off and wait again.' },
    { type: 'tool_use', name: 'propose_blocks', input: { summary: 'Blink: on, wait 1 s, off, wait 1 s.', workspace_json: JSON.stringify({ blocks: { languageVersion: 0, blocks: [{ type: 'tariro_forever', x: 40, y: 40 }] } }) } },
  ] };
} } } });
const { server } = createTariroServer({ store, webRoot: join(ROOT, 'packages/app/out/web'), claude });
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const BASE = `http://127.0.0.1:${server.address().port}`;
console.log('shots in', SP);
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/opt/google/chrome/chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const errors = [];
let failed = false;
const mk = async (name, viewport) => {
  const ctx = await browser.newContext({ viewport, permissions: ['camera', 'microphone'] });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name} pageerror ${String(e).slice(0, 200)}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`${name} console ${m.text().slice(0, 200)}`));
  page.on('dialog', (d) => void d.accept());
  return page;
};
const log = (...a) => console.log(...a);
const shot = (p, n) => p.screenshot({ path: `${SP}/shots/online-${n}.png`, timeout: 120000, animations: 'disabled' });
const fits = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const dob = (y) => { const d = new Date(); d.setFullYear(d.getFullYear() - y); return d.toISOString().slice(0, 10); };
const stamp = Date.now().toString(36).slice(-4);
const T = await mk('teacher', { width: 1366, height: 768 });
const S = await mk('student', { width: 1366, height: 768 });
try {
  // Teacher signs up and creates a class.
  // Nothing opens without signing in: the sign-in screen comes first.
  await T.goto(BASE + '/');
  await T.waitForSelector('[data-testid=signin-gate]');
  if (await T.$('[data-testid=start-blocks]')) throw new Error('the app is there before signing in');
  await T.click('[data-testid=ol-mode-up]');
  await T.click('[data-testid=ol-kind-educator]');
  await T.fill('[data-testid=ol-name]', `teacher-${stamp}`);
  await T.fill('[data-testid=ol-password]', 'a-good-password');
  await T.fill('[data-testid=ol-dob]', dob(34));
  await T.fill('[data-testid=ol-display]', 'Ms Moyo');
  await shot(T, '01-signup-educator');
  await T.click('[data-testid=ol-submit]');
  // Signing up opens their own first page: no class yet, so it starts with making one.
  await T.waitForSelector('[data-testid=ol-home][data-kind=educator] [data-testid=ol-home-class-create]');
  await shot(T, '01b-home-educator-new');
  await T.click('[data-testid=ol-close]');
  await T.click('[data-testid=start-blocks]');
  await T.click('[data-testid=ol-open]');
  await T.waitForSelector('[data-testid=ol-me]');
  await T.click('[data-testid=ol-tab-classes]');
  await T.fill('[data-testid=ol-new-class-name]', 'Form 2 Robotics');
  await T.click('[data-testid=ol-new-class]');
  const code = (await T.textContent('[data-testid=ol-class-code]')).trim();
  log('class code', code);
  await shot(T, '02-class-page');
  // A 10-year-old signs up through the class link.
  await S.goto(`${BASE}/?class=${code}`);
  await S.waitForSelector('[data-testid=ol-auth]');
  log('link prefilled code', await S.inputValue('[data-testid=ol-classcode]').catch(() => '(field shows after date)'));
  await S.fill('[data-testid=ol-name]', `rudo-${stamp}`);
  await S.fill('[data-testid=ol-password]', 'a-good-password');
  await S.fill('[data-testid=ol-dob]', dob(10));
  log('under-13 note', await S.textContent('.ol-need').catch(() => null));
  await S.click('[data-testid=ol-submit]');
  await S.waitForSelector('[data-testid=ol-me]');
  await S.waitForSelector('[data-testid=ol-class]');
  log('student classes', await S.$$eval('[data-testid=ol-class] b', (a) => a.map((x) => x.textContent)));
  await shot(S, '03-student-classes');
  // Roster on the teacher's side.
  await T.click('[data-testid=ol-sub-roster]');
  await T.click('[data-testid=ol-tab-classes]');
  await T.click('[data-testid=ol-class-open]');
  await T.waitForSelector('[data-testid=ol-student]');
  log('roster', await T.$$eval('[data-testid=ol-student]', (a) => a.map((x) => x.querySelector('.ol-person')?.textContent + ' · ' + x.querySelector('.ol-tags')?.textContent)));
  // Go live.
  await T.click('[data-testid=ol-go-live]');
  await T.waitForSelector('[data-testid=live-status]:has-text("Form 2 Robotics") .live-pill.on');
  // Student sees it and joins.
  await S.waitForSelector('[data-testid=ol-class] .ol-live', { timeout: 20000 });
  await S.click('[data-testid=ol-class-open]');
  await S.click('[data-testid=ol-join-live]');
  await S.click('[data-testid=start-blocks]').catch(() => {});
  await S.waitForSelector('[data-testid=live-mirror-blocks] .blocklyBlockCanvas', { timeout: 20000 });
  // The teacher adds a block; it appears for the student.
  const before = await S.$$eval('[data-testid=live-mirror-blocks] .blocklyPath', (a) => a.length);
  // Drag the first block in the palette onto the teacher's workspace.
  const item = (await T.$$('.blocklyToolboxFlyout .blocklyBlockCanvas > g'))[0];
  const box = await item.boundingBox();
  await T.mouse.move(box.x + 12, box.y + 12);
  await T.mouse.down();
  await T.mouse.move(box.x + 420, box.y + 300, { steps: 10 });
  await T.mouse.up();
  await S.waitForTimeout(1500);
  const after = await S.$$eval('[data-testid=live-mirror-blocks] .blocklyPath', (a) => a.length);
  log('mirror blocks before/after teacher edit', before, after);
  // Pointer on the teacher's blocks lands in the student's mirror.
  const svg = await T.$('svg.blocklySvg');
  const b = await svg.boundingBox();
  await T.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 });
  await S.waitForSelector('[data-testid=live-pointer]', { timeout: 5000 }).then(() => log('pointer shown'), () => log('pointer NOT shown'));
  // Hand up.
  await S.click('[data-testid=live-hand]');
  await T.waitForSelector('[data-testid=live-hands]', { timeout: 5000 });
  log('teacher sees', await T.textContent('[data-testid=live-hands]'));
  // Camera and voice.
  await T.click('[data-testid=live-camera]');
  await S.waitForSelector('[data-testid=live-video]', { timeout: 20000 });
  await S.waitForFunction(() => document.querySelector('[data-testid=live-video]')?.videoWidth > 0, null, { timeout: 20000 });
  log('student video', await S.$eval('[data-testid=live-video]', (v) => `${v.videoWidth}x${v.videoHeight} audio tracks ${v.srcObject.getAudioTracks().length}`));
  await shot(T, '04-teacher-live');
  await shot(S, '05-student-live');
  // Copy the teacher's project.
  await S.click('[data-testid=live-copy]');
  await S.waitForTimeout(800);
  log('student project now', await S.inputValue('[data-testid=project-name]'));
  // Code agent.
  await S.click('[data-testid=ol-agent-toggle]');
  await S.fill('[data-testid=agent-question]', 'Why does my LED stay on?');
  await S.click('[data-testid=agent-ask]');
  await S.waitForSelector('[data-testid=agent-proposal]');
  await S.click('[data-testid=agent-apply]');
  log('agent note', await S.textContent('[data-testid=agent-note]'));
  await shot(S, '06-agent');
  await S.click('[data-testid=agent-close]');
  // Teacher ends the class.
  await T.click('[data-testid=live-end]');
  await S.waitForSelector('[data-testid=live-view] >> text=The teacher has not started yet', { timeout: 5000 }).then(() => log('student sees the end'), () => log('end NOT seen'));
  await S.click('[data-testid=live-leave]');
  // Save online, then the forum (a child reads only).
  await S.click('[data-testid=ol-open]');
  await S.click('[data-testid=ol-tab-projects]');
  await S.click('[data-testid=ol-save-online]');
  await S.waitForSelector('[data-testid=ol-project]');
  log('online projects', await S.$$eval('[data-testid=ol-project] b', (a) => a.map((x) => x.textContent)));
  await S.click('[data-testid=ol-tab-home]');
  await S.waitForSelector('[data-testid=ol-home-continue]');
  log('student home', await S.textContent('[data-testid=ol-home-days]').then((t) => t.slice(-5)), await S.$$eval('[data-testid=ol-home-days] .on', (a) => a.length));
  await shot(S, '06b-home-student');
  await T.click('[data-testid=ol-open]');
  await T.waitForSelector('[data-testid=ol-home-classes]');
  log('teacher home', (await T.textContent('[data-testid=ol-home-figures]')).replace(/\s+/g, ' '));
  await shot(T, '06c-home-educator');
  await T.click('[data-testid=ol-tab-forum]');
  await T.click('[data-testid=ol-cat-show]');
  await T.fill('[data-testid=ol-topic-title]', 'Blink with a wait');
  await T.fill('[data-testid=ol-topic-body]', 'Our first live lesson.');
  await T.click('[data-testid=ol-topic-post]');
  await T.waitForSelector('[data-testid=ol-post]');
  await S.click('[data-testid=ol-tab-forum]');
  await S.click('[data-testid=ol-cat-show]');
  await S.click('[data-testid=ol-topic-open]');
  log('child sees', await S.textContent('.ol-empty'));
  await shot(S, '07-forum-child');
  // The teacher sees the agent use.
  await T.click('[data-testid=ol-tab-classes]');
  await T.click('[data-testid=ol-class-open]');
  await T.click('[data-testid=ol-sub-agent]');
  await T.waitForSelector('[data-testid=ol-agent-log] li');
  log('agent log', await T.textContent('[data-testid=ol-agent-log] li'));
  await shot(T, '08-agent-log');
  log('fits', await fits(T), await fits(S));
  // Phone size.
  const P = await mk('phone', { width: 390, height: 844 });
  await P.goto(BASE + '/');
  await P.fill('[data-testid=ol-name]', `teacher-${stamp}`);
  await P.fill('[data-testid=ol-password]', 'a-good-password');
  await shot(P, '09-phone-signin');
  await P.click('[data-testid=ol-submit]');
  await P.waitForSelector('[data-testid=ol-home-classes]');
  await shot(P, '09b-phone-home');
  log('phone home fits', await fits(P));
  await P.click('[data-testid=ol-close]');
  await P.click('[data-testid=start-blocks]');
  await P.click('[data-testid=ol-open]');
  await P.click('[data-testid=ol-tab-classes]');
  await P.click('[data-testid=ol-class-open]');
  await P.waitForSelector('[data-testid=ol-class-code]');
  log('phone fits', await fits(P));
  await shot(P, '09-phone-class');
} catch (e) {
  failed = true;
  log('FAIL', e.message.split('\n')[0]);
  await shot(T, 'fail-teacher');
  await shot(S, 'fail-student');
}
log('errors', JSON.stringify(errors));
await browser.close();
server.close();
store.close();
if (errors.length || failed) process.exitCode = 1;
