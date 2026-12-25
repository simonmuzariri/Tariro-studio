import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTariroServer, Store } from '../src/index.js';

// A site, an app and a downloads folder, each a few small files.
const dir = mkdtempSync(join(tmpdir(), 'tariro-site-test-'));
const site = join(dir, 'site');
const app = join(dir, 'app');
const downloads = join(dir, 'downloads');
for (const d of [site, app, downloads, join(site, 'site-assets'), join(app, 'assets'), join(app, 'models')]) mkdirSync(d, { recursive: true });
writeFileSync(join(site, 'index.html'), '<title>site</title>');
writeFileSync(join(site, 'site-assets', 'site.js'), 'site()');
writeFileSync(join(app, 'index.html'), '<title>app</title>');
writeFileSync(join(app, 'assets', 'app.js'), 'app()');
writeFileSync(join(app, 'models', 'model.json'), '{}');
writeFileSync(join(app, 'click.mp3'), 'mp3');
writeFileSync(join(dir, 'secret.txt'), 'secret');
writeFileSync(join(downloads, 'Tariro-Studio-1.0.0-x86_64.AppImage'), Buffer.alloc(1000, 7));
writeFileSync(join(downloads, 'readme.txt'), 'not an installer');
symlinkSync(join(dir, 'nowhere.apk'), join(downloads, 'broken.apk'));

const store = new Store();
const { server } = createTariroServer({ store, siteRoot: site, webRoot: app, downloadsRoot: downloads, claude: async () => 'off' });
let base = '';
let token = '';
const signedIn = () => ({ headers: { Cookie: `theme=x; tariro_session=${token}` } });
beforeAll(async () => {
  await store.createAccount('learner', 'long enough pw');
  token = (await store.signIn('learner', 'long enough pw')).token;
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((ok) => server.close(() => (store.close(), ok()))));
const text = async (path: string, init?: RequestInit) => {
  const r = await fetch(base + path, init);
  return { status: r.status, type: r.headers.get('content-type') ?? '', body: await r.text(), r };
};

describe('the site, the app and the downloads on one server', () => {
  it('serves the site at /, with its own pages for any path', async () => {
    expect((await text('/')).body).toBe('<title>site</title>');
    expect((await text('/docs/wiring')).body).toBe('<title>site</title>');
    expect((await text('/site-assets/site.js')).body).toBe('site()');
  });

  it('keeps the app and its files from anyone who is not signed in', async () => {
    const r = await fetch(`${base}/app/?class=ABC123`, { redirect: 'manual' });
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe(`/account?return=${encodeURIComponent('/app/?class=ABC123')}`);
    for (const headers of [{}, { Cookie: 'tariro_session=made-up' }] as Array<Record<string, string>>)
      for (const p of ['/app/click.mp3', '/app/index.html', '/app/anything', '/assets/app.js', '/models/model.json', '/click.mp3', '/%61ssets/app.js', '/x/../assets/app.js', '/x/..%2fassets/app.js']) {
        const got = await text(p, { headers });
        expect([p, got.status]).toEqual([p, 401]);
        expect(got.body).not.toMatch(/app\(\)|<title>app|mp3/);
      }
  });

  it('lets a signed-in browser in, until it signs out; the cookie does nothing for the API', async () => {
    expect((await fetch(`${base}/api/app-session`, { method: 'POST' })).status).toBe(401);
    const r = await fetch(`${base}/api/app-session`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'X-Forwarded-Proto': 'https' } });
    expect(r.headers.get('set-cookie')).toMatch(/^tariro_session=[\w-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/);
    const page = await text('/app/', signedIn());
    expect(page.body).toBe('<title>app</title>');
    expect(page.r.headers.get('cache-control')).toBe('no-store');
    expect((await fetch(`${base}/api/me`, signedIn())).status).toBe(401);
    const other = (await store.signIn('learner', 'long enough pw')).token;
    const out = await fetch(`${base}/api/sessions`, { method: 'DELETE', headers: { Authorization: `Bearer ${other}` } });
    expect(out.headers.get('set-cookie')).toContain('Max-Age=0');
    expect((await fetch(`${base}/app/`, { redirect: 'manual', headers: { Cookie: `tariro_session=${other}` } })).status).toBe(302);
  });

  it('serves the app at /app/, its files beside its page, and its own files at their paths', async () => {
    const r = await fetch(`${base}/app?class=ABC`, { redirect: 'manual' });
    expect(r.status).toBe(301);
    expect(r.headers.get('location')).toBe('/app/?class=ABC');
    expect((await text('/app/', signedIn())).body).toBe('<title>app</title>');
    expect((await text('/app/click.mp3', signedIn())).type).toBe('audio/mpeg');
    expect((await text('/assets/app.js', signedIn())).body).toBe('app()');
    expect((await text('/models/model.json', signedIn())).body).toBe('{}');
  });

  it('never serves a file outside its folders', async () => {
    for (const p of ['/..%2fsecret.txt', '/app/..%2f..%2fsecret.txt', '/site-assets/..%2f..%2fsecret.txt'])
      for (const init of [{}, signedIn()]) expect((await text(p, init)).body).not.toContain('secret');
  });

  it('lists installers only, with their sizes; serves them as downloads, and resumes', async () => {
    const list = (await (await fetch(`${base}/api/downloads`)).json()) as Array<{ file: string; kind: string; bytes: number }>;
    expect(list.map((f) => [f.file, f.kind, f.bytes])).toEqual([['Tariro-Studio-1.0.0-x86_64.AppImage', 'linux-appimage', 1000]]);
    const d = await fetch(`${base}/downloads/Tariro-Studio-1.0.0-x86_64.AppImage`);
    expect(d.status).toBe(200);
    expect(d.headers.get('content-disposition')).toContain('attachment');
    expect((await d.arrayBuffer()).byteLength).toBe(1000);
    const part = await fetch(`${base}/downloads/Tariro-Studio-1.0.0-x86_64.AppImage`, { headers: { Range: 'bytes=900-' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 900-999/1000');
    expect((await part.arrayBuffer()).byteLength).toBe(100);
    expect((await fetch(`${base}/downloads/Tariro-Studio-1.0.0-x86_64.AppImage`, { headers: { Range: 'bytes=5000-' } })).status).toBe(416);
    for (const p of ['readme.txt', 'broken.apk', '..%2Fsecret.txt', '%2E%2E%2Fsecret.apk']) expect((await fetch(`${base}/downloads/${p}`)).status).toBe(404);
  });

  it('works out a checksum for each installer', async () => {
    let list: Array<{ sha256: string | null }> = [];
    for (let i = 0; i < 50 && !list[0]?.sha256; i++) {
      list = (await (await fetch(`${base}/api/downloads`)).json()) as Array<{ sha256: string | null }>;
      await new Promise((ok) => setTimeout(ok, 20));
    }
    expect(list[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});
