/* global document, innerWidth, window */
// The Tariro Studio website, end to end at desktop and phone sizes: every page, sign up (with its
// errors), sign in, the cart and checkout, downloads (with a resumed download) and the app at /app/,
// signed in with the same account. A throwaway server on 127.0.0.1; small stand-in installer files.
//
//   npm run build -w @tariro-studio/server && npm run build:web -w @tariro-studio/app && npm run build:site
//   node scripts/site-flow.mjs [screenshot folder]
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
const ROOT = resolve(fileURLToPath(import.meta.url), '../..');
const { chromium } = await import(join(ROOT, 'node_modules/playwright-core/index.mjs'));
const { createTariroServer, Store } = await import(join(ROOT, 'packages/server/dist/index.js'));
const SHOTS = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'tariro-site-'));
mkdirSync(SHOTS, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'tariro-site-data-'));
const downloads = join(data, 'downloads');
mkdirSync(downloads);
writeFileSync(join(downloads, 'Tariro-Studio-0.1.0-x86_64.AppImage'), Buffer.alloc(4096, 1));
writeFileSync(join(downloads, 'tariro-studio_0.1.0_amd64.deb'), Buffer.alloc(2048, 2));
writeFileSync(join(downloads, 'Tariro-Studio-0.1.0-android-test.apk'), Buffer.alloc(1024, 3));
writeFileSync(join(downloads, 'Tariro-Studio-Setup-0.1.0-x64.exe'), Buffer.alloc(512, 4));
writeFileSync(join(downloads, 'notes.txt'), 'not an installer');
const store = new Store(join(data, 'db.sqlite'));
const { server } = createTariroServer({
  store,
  siteRoot: join(ROOT, 'packages/site/dist'),
  webRoot: join(ROOT, 'packages/app/out/web'),
  downloadsRoot: downloads,
  claude: async () => 'not set up',
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const BASE = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/opt/google/chrome/chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];
let failed = false;
const log = (...a) => console.log(...a);
const check = (cond, what) => {
  if (!cond) {
    failed = true;
    log('FAIL', what);
  } else log('ok  ', what);
};
const PAGES = ['/', '/docs', '/docs/getting-started', '/docs/wiring', '/docs/uploading', '/docs/troubleshooting', '/docs/kits-and-boards', '/shop', '/shop/robotics-kit', '/cart', '/checkout', '/download', '/account', '/privacy', '/terms', '/nowhere'];

for (const [label, viewport, mobile] of [
  ['desktop', { width: 1440, height: 900 }, false],
  ['phone', { width: 390, height: 844 }, true],
]) {
  const ctx = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${label} pageerror ${String(e).slice(0, 200)}`));
  page.on('console', (m) => m.type() === 'error' && !/favicon|ERR_ABORTED/.test(m.text()) && errors.push(`${label} console ${m.text().slice(0, 200)}`));
  for (const path of PAGES) {
    await page.goto(BASE + path);
    await page.waitForLoadState('networkidle');
    const r = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: innerWidth, h1: document.querySelector('h1')?.textContent ?? '' }));
    check(r.sw <= r.vw && r.h1.length > 0, `${label} ${path}: fits (${r.sw}/${r.vw}), "${r.h1.slice(0, 60)}"`);
    await page.screenshot({ path: join(SHOTS, `${label}${path === '/' ? '_home' : path.replace(/\//g, '_')}.png`), fullPage: path === '/', timeout: 120000, animations: 'disabled' });
  }
  // Images and videos on the home page load.
  await page.goto(BASE + '/');
  // Scroll through so lazy images load, then check each one (a few seconds at most).
  for (let y = 0; y < 20000; y += 600) {
    await page.evaluate((top) => window.scrollTo(0, top), y);
    await page.waitForTimeout(60);
  }
  const broken = await page.evaluate(async () => {
    const imgs = [...document.images];
    const wait = (i) => (i.complete ? null : new Promise((ok) => ((i.onload = ok), (i.onerror = ok), setTimeout(ok, 5000))));
    await Promise.all(imgs.map(wait));
    return imgs.filter((i) => !i.naturalWidth).map((i) => i.getAttribute('src'));
  });
  check(broken.length === 0, `${label} home images load ${JSON.stringify(broken)}`);
  for (const v of await page.$$eval('video', (vs) => vs.map((x) => x.getAttribute('src')))) {
    const res = await fetch(BASE + v, { method: 'HEAD' });
    check(res.ok && res.headers.get('content-type') === 'video/mp4', `${label} video ${v}`);
  }
  await ctx.close();
}

// Sign up with mistakes, then right; sign out; sign in.
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
// Tariro Studio is only for signed-in people: opening it asks for a sign-in first.
await page.goto(BASE + '/app/');
await page.getByTestId('site-account-form').waitFor();
check(new URL(page.url()).pathname === '/account' && /opens once you are signed in/.test(await page.textContent('.auth-head')), 'opening the app signed out asks for a sign-in');
page.on('pageerror', (e) => errors.push(`account pageerror ${String(e).slice(0, 200)}`));
page.on('dialog', (d) => void d.accept());
await page.goto(BASE + '/account');
await page.getByTestId('site-account-submit').click();
const errs = async () => page.$$eval('.field .err', (e) => e.map((x) => x.textContent));
check((await errs()).length >= 3, `empty sign-up shows errors: ${JSON.stringify(await errs())}`);
await page.getByTestId('site-name').fill('has space');
await page.getByTestId('site-password').fill('short');
await page.getByTestId('site-dob').fill(new Date(Date.now() - 10 * 365.25 * 864e5).toISOString().slice(0, 10));
await page.getByTestId('site-account-submit').click();
const e2 = await errs();
check(e2.some((t) => /No spaces/.test(t)) && e2.some((t) => /at least 10/.test(t)) && e2.some((t) => /class code/i.test(t)), `field errors: ${JSON.stringify(e2)}`);
await page.getByTestId('site-kind-educator').check();
await page.getByTestId('site-name').fill('ms-dube');
await page.getByTestId('site-password').fill('a-good-password');
await page.getByTestId('site-dob').fill('2012-05-01');
await page.getByTestId('site-account-submit').click();
check(/18 or over/.test((await errs()).join()), 'a 14-year-old educator is refused');
await page.getByTestId('site-dob').fill('1988-05-01');
await page.getByTestId('site-display').fill('Ms Dube');
check(!(await page.$('[data-testid=site-providers]')), 'no Google, Facebook or GitHub buttons on a server without their keys');
await page.getByTestId('site-email').fill('Dube@Example.org');
await page.getByTestId('site-account-submit').click();
await page.getByTestId('site-signed-in').waitFor();
check((await page.textContent('[data-testid=site-signed-in]')).includes('Ms Dube'), 'signed up as an educator');
await page.getByTestId('site-account-close').click();
check((await page.textContent('[data-testid=site-me]')) === 'Ms Dube', 'closing the page goes back to the site, whose header shows the account');
await page.goto(BASE + '/account');
// The same account in the app at /app/.
await page.getByTestId('site-open-app-signed-in').click();
await page.waitForURL(/\/app\/$/);
await page.getByTestId('start-blocks').click({ timeout: 60000 });
await page.getByTestId('ol-open').waitFor({ timeout: 20000 });
check((await page.textContent('[data-testid=ol-open]')) === 'Ms Dube', 'the app at /app/ is signed in with the same account');
// Signing out inside the app covers it; signing in again carries on.
await page.getByTestId('ol-open').click();
await page.getByTestId('ol-signout').click();
await page.getByTestId('signin-gate').waitFor();
await page.screenshot({ path: join(SHOTS, 'app-gate.png'), timeout: 120000, animations: 'disabled' });
check((await ctx.cookies()).every((c) => c.name !== 'tariro_session'), 'signing out in the app takes the cookie away');
await page.getByTestId('signin-gate').getByTestId('ol-name').fill('dube@example.org');
await page.getByTestId('signin-gate').getByTestId('ol-password').fill('a-good-password');
await page.getByTestId('signin-gate').getByTestId('ol-submit').click();
await page.getByTestId('signin-gate').waitFor({ state: 'detached' });
check(true, 'signing in at the app’s own form opens it again');
await page.reload();
await page.getByTestId('start-blocks').waitFor({ timeout: 60000 });
check(new URL(page.url()).pathname === '/app/', 'the app opens straight away while signed in');
await page.goto(BASE + '/account');
await page.getByTestId('site-open-dashboard').click();
await page.getByTestId('ol-home').waitFor({ timeout: 60000 });
check(new URL(page.url()).search === '', 'the site’s account page opens the account’s own first page in the app');
await page.goto(BASE + '/account');
await page.getByTestId('site-signout').click();
await page.getByTestId('site-account-form').waitFor();
await page.getByTestId('site-mode-in').click();
await page.getByTestId('site-name').fill('ms-dube');
await page.getByTestId('site-password').fill('wrong-password-1');
await page.getByTestId('site-account-submit').click();
await page.getByTestId('site-account-note').waitFor();
check(/do not match/.test(await page.textContent('[data-testid=site-account-note]')), 'a wrong password says so');
await page.getByTestId('site-name').fill('dube@example.org');
await page.getByTestId('site-password').fill('a-good-password');
await page.getByTestId('site-account-submit').click();
await page.getByTestId('site-signed-in').waitFor();
check(true, 'signed in again, with the email instead of the username');
// Signed out, then a class link: sign in and land back in the app with the class in the address.
await page.getByTestId('site-signout').click();
await page.getByTestId('site-account-form').waitFor();
await page.goto(BASE + '/app/?class=ABC123');
await page.getByTestId('site-account-form').waitFor();
check((await page.inputValue('[data-testid=site-classcode]')) === 'ABC123' && (await page.textContent('.keycaps')) === 'ABC123', 'a class link fills in the class code at sign-up, and on the keycaps');
await page.getByTestId('site-mode-in').click();
await page.getByTestId('site-name').fill('ms-dube');
await page.getByTestId('site-password').fill('a-good-password');
await page.getByTestId('site-account-submit').click();
await page.waitForURL(/\/app\/\?class=ABC123$/);
check(true, 'signing in goes on to the app, with the class link kept');
await page.goto(BASE + '/account');
await page.getByTestId('site-signed-in').waitFor();
// A taken name lands on the name field.
await page.getByTestId('site-signout').click();
await page.getByTestId('site-account-form').waitFor();
await page.getByTestId('site-kind-educator').check();
await page.getByTestId('site-name').fill('ms-dube');
await page.getByTestId('site-password').fill('a-good-password');
await page.getByTestId('site-dob').fill('1980-01-01');
await page.getByTestId('site-account-submit').click();
await page.waitForSelector('.field .err');
check(/taken/.test((await errs()).join()), 'a taken username is shown at the name');
// Forgotten password, on a server that cannot send email: it says whom to ask.
await page.getByTestId('site-mode-in').click();
await page.getByTestId('site-forgot').click();
await page.getByTestId('site-forgot-email').fill('dube@example.org');
await page.getByTestId('site-forgot-submit').click();
await page.getByTestId('site-account-note').waitFor();
check(/not set up/.test(await page.textContent('[data-testid=site-account-note]')), 'a reset without email set up says to ask the teacher or the server’s admin');

// The shop.
await page.goto(BASE + '/shop/robotics-kit');
check((await page.textContent('[data-testid=product-price]')) === '$120', 'the Robotics Kit costs $120');
await page.getByTestId('add-to-cart').click();
await page.getByTestId('add-to-cart').click();
await page.goto(BASE + '/shop/iot-kit');
await page.getByTestId('add-to-cart').click();
await page.goto(BASE + '/cart');
check((await page.$$('[data-testid=cart-line]')).length === 2, 'two lines in the cart');
check((await page.$$eval('[data-testid=qty-value]', (q) => q.map((x) => x.textContent))).join() === '2,1', 'quantities 2 and 1');
check((await page.textContent('[data-testid=cart-total]')) === 'Total $290', 'the total is 2 × $120 + $50');
await page.getByTestId('qty-minus').first().click();
await page.getByTestId('cart-checkout').click();
await page.waitForURL(/\/checkout$/);
check((await page.textContent('h1')) === 'Payment is coming soon', 'checkout stops before payment');
check((await page.$$('input')).length === 0, 'checkout asks for no details');
check(/1×.*Robotics/.test(await page.textContent('[data-testid=checkout-summary]')), 'the summary has the changed quantity');
await page.screenshot({ path: join(SHOTS, 'checkout.png'), timeout: 120000 });

// Downloads.
await page.goto(BASE + '/download');
await page.getByTestId('dl-file-linux-appimage').waitFor();
const kinds = await page.$$eval('[data-testid^=dl-file-]', (a) => a.map((x) => x.getAttribute('data-testid')));
check(kinds.join() === 'dl-file-linux-appimage,dl-file-linux-deb,dl-file-windows-exe,dl-file-android-apk', `download buttons ${kinds}`);
check((await page.textContent('[data-testid=dl-windows]')).includes('Tariro-Studio-Setup-0.1.0-x64.exe'), 'Windows has its installer');
const list = await (await fetch(BASE + '/api/downloads')).json();
check(list.length === 4 && !list.some((f) => f.file === 'notes.txt'), 'only installers are listed');
const dl = await fetch(BASE + '/downloads/Tariro-Studio-0.1.0-x86_64.AppImage');
check(dl.status === 200 && (await dl.arrayBuffer()).byteLength === 4096 && /attachment/.test(dl.headers.get('content-disposition')), 'the AppImage downloads');
const part = await fetch(BASE + '/downloads/Tariro-Studio-0.1.0-x86_64.AppImage', { headers: { Range: 'bytes=1000-' } });
check(part.status === 206 && part.headers.get('content-range') === 'bytes 1000-4095/4096', 'a download resumes from the middle');
check((await fetch(BASE + '/downloads/..%2Fdb.sqlite')).status === 404 && (await fetch(BASE + '/downloads/notes.txt')).status === 404, 'nothing else in the folder is served');
// The app opens at its own route for signed-in people, and its own files load beside the site's.
check((await fetch(BASE + '/app')).url.includes('/account?return='), '/app sends someone signed out to sign in');
check((await fetch(BASE + '/app/click.mp3')).status === 401 && (await fetch(BASE + '/models/mobilenet/model.json')).status === 401, 'none of the app’s files is served to someone signed out');
const signedIn = { headers: { Cookie: `tariro_session=${(await store.signIn('ms-dube', 'a-good-password')).token}` } };
const appHtml = await (await fetch(BASE + '/app/', signedIn)).text();
const siteHtml = await (await fetch(BASE + '/')).text();
check(appHtml !== siteHtml && /\/assets\//.test(appHtml) && /\/site-assets\//.test(siteHtml), 'the app and the site are separate pages with separate files');
check((await fetch(BASE + '/app/click.mp3', signedIn)).headers.get('content-type') === 'audio/mpeg', 'files the app loads beside its page (Blockly’s sounds) are served at /app/');
check((await fetch(BASE + '/models/mobilenet/model.json', signedIn)).headers.get('content-type')?.includes('json'), 'the app’s models load from their own paths');

// Delete the account: what goes is listed, a wrong password changes nothing, and then it is gone.
await page.goto(BASE + '/account');
await page.getByTestId('site-mode-in').click();
await page.getByTestId('site-name').fill('ms-dube');
await page.getByTestId('site-password').fill('a-good-password');
await page.getByTestId('site-account-submit').click();
await page.getByTestId('site-delete').click();
await page.getByTestId('site-delete-lines').waitFor();
await page.getByTestId('site-delete-password').fill('wrong-password-1');
await page.getByTestId('site-delete-submit').click();
await page.getByTestId('site-account-note').waitFor();
check(/not your password/.test(await page.textContent('[data-testid=site-account-note]')), 'deleting needs the right password');
await page.screenshot({ path: join(SHOTS, 'delete-account.png') });
await page.getByTestId('site-delete-password').fill('a-good-password');
await page.getByTestId('site-delete-submit').click();
await page.getByTestId('site-account-form').waitFor();
check(/is deleted/.test(await page.textContent('[data-testid=site-account-note]')), 'the account is deleted');
await page.getByTestId('site-name').fill('ms-dube');
await page.getByTestId('site-password').fill('a-good-password');
await page.getByTestId('site-account-submit').click();
await page.waitForFunction(() => /do not match/.test(document.querySelector('[data-testid=site-account-note]')?.textContent ?? ''));
check(true, 'a deleted account cannot sign in');

await browser.close();
server.close();
store.close();
log('errors', JSON.stringify(errors));
log('shots in', SHOTS);
if (errors.length || failed) process.exitCode = 1;
