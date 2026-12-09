// Screenshots of the real app for the website (packages/site/public/shots). Run against a Tariro server
// serving the web build: node scripts/site-screenshots.mjs [http://127.0.0.1:8787/app/]
import { execFileSync } from 'node:child_process';
import { mkdirSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(fileURLToPath(import.meta.url), '../..');
const { chromium } = await import(join(ROOT, 'node_modules/playwright-core/index.mjs'));
const APP = process.argv[2] ?? 'http://127.0.0.1:8787/app/';
const OUT = join(ROOT, 'packages/site/public/shots');
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/opt/google/chrome/chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const save = async (page, name) => {
  await page.waitForTimeout(1500);
  const png = join(OUT, `${name}.png`);
  await page.screenshot({ path: png, timeout: 240000, animations: 'disabled' });
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', png, '-c:v', 'libwebp', '-quality', '82', join(OUT, `${name}.webp`)]);
  unlinkSync(png);
  console.log('saved', name);
};
const open = async (viewport, mobile = false) => {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, permissions: ['camera'] });
  const page = await ctx.newPage();
  page.on('dialog', (d) => void d.accept());
  await page.goto(APP);
  return page;
};
const tid = (page, id) => page.getByTestId(id);
const step = async (name, fn) => {
  try {
    await fn();
  } catch (e) {
    console.log('FAIL', name, e.message.split('\n')[0]);
  }
};

const page = await open({ width: 1440, height: 900 });
await step('blocks', async () => {
  await tid(page, 'start-blocks').click();
  await tid(page, 'file-menu').click();
  await tid(page, 'example-traffic-light').click();
  await tid(page, 'confirm-discard').click({ timeout: 2000 }).catch(() => {});
  await page.mouse.move(5, 895);
  await save(page, 'blocks-code');
});
await step('workbench', async () => {
  await tid(page, 'file-menu').click();
  await tid(page, 'example-arm-pca9685').click();
  await tid(page, 'confirm-discard').click({ timeout: 2000 }).catch(() => {});
  await tid(page, 'bench-toggle').click();
  await tid(page, 'bench-canvas').waitFor({ timeout: 60000 });
  await page.waitForTimeout(3000);
  await tid(page, 'bench-canvas').waitFor({ timeout: 60000 });
  await tid(page, 'bench-part-creator').click();
  await tid(page, 'pc-template-sensor-housing').click();
  await tid(page, 'pc-new').click();
  await tid(page, 'pc-canvas').waitFor({ timeout: 30000 });
  await page.waitForTimeout(3000);
  await save(page, 'part-creator');
  await tid(page, 'pc-close').click();
  await tid(page, 'bench-parts-close').click().catch(() => {});
  await tid(page, 'bench-props-close').click().catch(() => {});
  await tid(page, 'bench-full-screen').click().catch(() => {});
  await page.waitForTimeout(1000);
  await tid(page, 'bench-view-fit').click().catch(() => {});
  await tid(page, 'bench-run').click().catch(() => {});
  await page.waitForTimeout(5000);
  await page.mouse.move(5, 895);
  await save(page, 'workbench-arm');
  await tid(page, 'bench-stop').click().catch(() => {});
  await tid(page, 'bench-full-screen').click().catch(() => {});
  await tid(page, 'bench-toggle').click();
});
const home = async () => {
  if (!(await tid(page, 'start-screen').isVisible().catch(() => false))) await tid(page, 'home-button').click();
  await tid(page, 'start-screen').waitFor({ timeout: 15000 });
};
await step('stage', async () => {
  await home();
  await tid(page, 'start-stage').click();
  await tid(page, 'confirm-discard').click({ timeout: 2000 }).catch(() => {});
  await tid(page, 'cs-stage').waitFor({ timeout: 30000 });
  await save(page, 'stage');
});
await step('drone', async () => {
  await home();
  await tid(page, 'start-drone').click();
  await tid(page, 'confirm-discard').click({ timeout: 2000 }).catch(() => {});
  await tid(page, 'drone-studio').waitFor({ timeout: 30000 });
  await tid(page, 'drone-fly').click();
  await page.waitForTimeout(6000);
  await save(page, 'drone');
});
await step('phone', async () => {
  const phone = await open({ width: 390, height: 844 }, true);
  await tid(phone, 'start-blocks').click();
  await tid(phone, 'phone-more').click();
  await tid(phone, 'file-menu').click();
  await tid(phone, 'example-traffic-light').click();
  await tid(phone, 'confirm-discard').click({ timeout: 2000 }).catch(() => {});
  await tid(phone, 'phone-more').click().catch(() => {});
  await phone.waitForTimeout(500);
  if (await tid(phone, 'phone-more').getAttribute('aria-expanded') === 'true') await tid(phone, 'phone-more').click();
  await save(phone, 'phone-blocks');
});
await browser.close();
