import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { createServer as netServer, type Server as NetServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { createTariroServer, smtpMailer, Store, type Mailer } from '../src/index.js';

/** A stand-in for Google, GitHub and Facebook: it hands out codes and says who the person is. */
let who: { sub: string; email: string; verified: boolean } = { sub: 'g-1', email: 'ada@example.org', verified: true };
let fbEmail: string | null = 'tino@example.org';
const provider: Server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  res.setHeader('Content-Type', 'application/json');
  if (url.pathname === '/token') return res.end(JSON.stringify({ access_token: 'at-1' }));
  if (req.headers.authorization !== 'Bearer at-1') return res.writeHead(401).end('{}');
  if (url.pathname === '/userinfo') return res.end(JSON.stringify({ sub: who.sub, email: who.email, email_verified: who.verified }));
  if (url.pathname === '/user') return res.end(JSON.stringify({ id: 77, login: 'octo-learner' }));
  if (url.pathname === '/me') return res.end(JSON.stringify(/^[0-9a-f]{64}$/.test(url.searchParams.get('appsecret_proof') ?? '') ? { id: 'fb-9', first_name: 'Tino', ...(fbEmail ? { email: fbEmail } : {}) } : {}));
  if (url.pathname === '/user/emails') return res.end(JSON.stringify([{ email: 'octo@example.org', primary: true, verified: true }]));
  res.writeHead(404).end('{}');
});

const mail: Array<{ to: string; subject: string; text: string }> = [];
const mailer: Mailer = { send: async (to, subject, text) => void mail.push({ to, subject, text }) };

const store = new Store();
let base = '';
let prov = '';
let server: Server;
beforeAll(async () => {
  await new Promise<void>((ok) => provider.listen(0, '127.0.0.1', ok));
  prov = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
  const p = { clientId: 'cid', clientSecret: 'secret', authorizeUrl: `${prov}/authorize`, tokenUrl: `${prov}/token` };
  server = createTariroServer({ store, claude: async () => 'not set up', auth: { google: { ...p, apiUrl: `${prov}/userinfo` }, github: { ...p, apiUrl: prov }, facebook: { ...p, apiUrl: prov }, mailer, passwordSignup: true } }).server;
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((ok) => server.close(() => ok()));
  await new Promise<void>((ok) => provider.close(() => ok()));
  store.close();
});

const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const r = await fetch(base + path, {
    method,
    redirect: 'manual',
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const type = r.headers.get('content-type') ?? '';
  return { status: r.status, location: r.headers.get('location'), data: (type.startsWith('application/json') ? await r.json() : await r.text()) as Record<string, unknown> & string };
};
const yearsAgo = (y: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - y);
  return d.toISOString().slice(0, 10);
};
/** Press the button: start, let the stand-in provider say yes, and come back to the callback. */
async function oauth(name: 'google' | 'github' | 'facebook', extra = '') {
  const start = await call('GET', `/api/auth/${name}/start${extra}`);
  expect(start.status).toBe(302);
  const to = new URL(start.location!);
  expect(to.origin).toBe(prov);
  expect(to.searchParams.get('redirect_uri')).toBe(`${base}/api/auth/${name}/callback`);
  return call('GET', `/api/auth/${name}/callback?code=c-1&state=${to.searchParams.get('state')}`);
}

describe('email and password', () => {
  it('signs up with an email and signs in with it, as well as with the username', async () => {
    const up = await call('POST', '/api/signup', { kind: 'student', name: 'mail_teen', password: 'long enough pw', dob: yearsAgo(15), email: 'Teen@Example.org' });
    expect(up.status).toBe(201);
    expect((up.data['me'] as { email: string }).email).toBe('teen@example.org');
    expect((await call('POST', '/api/sessions', { name: 'TEEN@example.org', password: 'long enough pw' })).status).toBe(201);
    expect((await call('POST', '/api/sessions', { name: 'mail_teen', password: 'long enough pw' })).status).toBe(201);
    const wrong = await call('POST', '/api/sessions', { name: 'teen@example.org', password: 'not the password' });
    expect(wrong.status).toBe(401);
    expect(wrong.data['error']).toMatch(/email and password/);
  });
  it('refuses an email for under-13s, and an email already used', async () => {
    const child = await call('POST', '/api/signup', { kind: 'student', name: 'small_one', password: 'long enough pw', dob: yearsAgo(10), email: 'kid@example.org', classCode: 'NOPE00000' });
    expect(child.status).toBe(400);
    const twice = await call('POST', '/api/signup', { kind: 'student', name: 'other_teen', password: 'long enough pw', dob: yearsAgo(16), email: 'teen@example.org' });
    expect(twice.status).toBe(409);
    expect(twice.data['error']).toMatch(/already uses that email/);
  });
  it('resets a forgotten password with an emailed link, once', async () => {
    expect((await call('GET', '/api/auth/providers')).data).toEqual({ google: true, github: true, facebook: true, email: true, reset: true, passwordSignup: true });
    // The same answer for an email no account has (nothing is sent).
    expect((await call('POST', '/api/password/forgot', { email: 'nobody@example.org' })).status).toBe(200);
    expect(mail).toHaveLength(0);
    expect((await call('POST', '/api/password/forgot', { email: 'teen@example.org' })).status).toBe(200);
    expect(mail).toHaveLength(1);
    expect(mail[0]!.to).toBe('teen@example.org');
    const token = /\/account\?reset=([A-Za-z0-9_-]+)/.exec(mail[0]!.text)![1]!;
    const done = await call('POST', '/api/password/reset', { token, password: 'a brand new pass' });
    expect(done.status).toBe(200);
    expect((await call('POST', '/api/sessions', { name: 'teen@example.org', password: 'a brand new pass' })).status).toBe(201);
    expect((await call('POST', '/api/password/reset', { token, password: 'another new pass' })).status).toBe(400);
  });
});

describe('Google and GitHub', () => {
  it('a new Google user finishes their account on the site, then signs straight in next time', async () => {
    const back = await oauth('google', '?return=/app/');
    expect(back.status).toBe(302);
    const finish = /^\/account\?finish=([A-Za-z0-9_-]+)$/.exec(back.location!)![1]!;
    const info = await call('GET', `/api/auth/finish/${finish}`);
    expect(info.data).toMatchObject({ provider: 'google', email: 'ada@example.org', name: 'ada', app: false });
    const done = await call('POST', '/api/auth/finish', { finish, name: 'ada_g', kind: 'educator', dob: yearsAgo(30) });
    expect(done.status).toBe(201);
    expect((done.data['me'] as { email: string }).email).toBe('ada@example.org');
    expect(done.data['return']).toBe('/app/');
    // Next time: a one-time code back on the page it started from, swapped once for the session.
    const again = await oauth('google', '?return=/app/');
    const code = /^\/app\/\?signin=([A-Za-z0-9_-]+)$/.exec(again.location!)![1]!;
    const s = await call('POST', '/api/auth/exchange', { code });
    expect((await call('GET', '/api/whoami', undefined, s.data['token'] as string)).data['name']).toBe('ada_g');
    expect((await call('POST', '/api/auth/exchange', { code })).status).toBe(400);
    // That account has no password to guess.
    expect((await call('POST', '/api/sessions', { name: 'ada_g', password: '!' })).status).toBe(401);
  });
  it('Facebook works the same way, and copes with an account that shares no email', async () => {
    fbEmail = null;
    const back = await oauth('facebook', '?return=/app/?class=ABC123');
    const finish = /finish=([A-Za-z0-9_-]+)/.exec(back.location!)![1]!;
    expect((await call('GET', `/api/auth/finish/${finish}`)).data).toMatchObject({ provider: 'facebook', email: null, name: 'Tino' });
    const done = await call('POST', '/api/auth/finish', { finish, name: 'tino_f', kind: 'student', dob: yearsAgo(16) });
    expect(done.status).toBe(201);
    expect(done.data['return']).toBe('/app/?class=ABC123');
    const again = await oauth('facebook', '?return=/app/');
    const code = /^\/app\/\?signin=([A-Za-z0-9_-]+)$/.exec(again.location!)![1]!;
    const s = await call('POST', '/api/auth/exchange', { code });
    expect((await call('GET', '/api/whoami', undefined, s.data['token'] as string)).data['name']).toBe('tino_f');
    fbEmail = 'tino@example.org';
  });
  it('refuses under-13s at the finish step', async () => {
    who = { sub: 'g-2', email: 'young@example.org', verified: true };
    const back = await oauth('google');
    const finish = /finish=([A-Za-z0-9_-]+)/.exec(back.location!)![1]!;
    const r = await call('POST', '/api/auth/finish', { finish, name: 'young_g', kind: 'student', dob: yearsAgo(11), classCode: 'ABCDEFGHJ' });
    expect(r.status).toBe(400);
  });
  it('never joins an account by email alone', async () => {
    who = { sub: 'g-3', email: 'teen@example.org', verified: true };
    const back = await oauth('google');
    const finish = /finish=([A-Za-z0-9_-]+)/.exec(back.location!)![1]!;
    const r = await call('POST', '/api/auth/finish', { finish, name: 'teen_g', kind: 'student', dob: yearsAgo(16) });
    expect(r.status).toBe(409);
    expect(r.data['error']).toMatch(/Sign in with it and its password/);
  });
  it('the desktop app waits on its flow id; GitHub gives the primary verified email', async () => {
    const flow = 'app-flow-0123456789abcdef';
    expect((await call('POST', '/api/auth/poll', { flow })).data).toEqual({ waiting: true });
    const back = await oauth('github', `?flow=${flow}`);
    const finish = /finish=([A-Za-z0-9_-]+)/.exec(back.location!)![1]!;
    expect((await call('GET', `/api/auth/finish/${finish}`)).data).toMatchObject({ provider: 'github', email: 'octo@example.org', name: 'octo-learner', app: true });
    await call('POST', '/api/auth/finish', { finish, name: 'octo_learner', kind: 'student', dob: yearsAgo(17) });
    const got = await call('POST', '/api/auth/poll', { flow });
    expect((await call('GET', '/api/whoami', undefined, got.data['token'] as string)).data['name']).toBe('octo_learner');
    // Signing in again from the app ends on a page that sends the learner back to it.
    const again = await oauth('github', `?flow=${flow}`);
    expect(again.status).toBe(200);
    expect(again.data).toMatch(/Go back to Tariro Studio/);
    expect((await call('POST', '/api/auth/poll', { flow })).data['token']).toBeTruthy();
  });
  it('refuses a forged or reused state, and only returns to its own pages', async () => {
    expect((await call('GET', '/api/auth/google/callback?code=x&state=made-up')).status).toBe(400);
    const start = await call('GET', '/api/auth/google/start?return=https://evil.example/');
    const state = new URL(start.location!).searchParams.get('state');
    who = { sub: 'g-1', email: 'ada@example.org', verified: true };
    const back = await call('GET', `/api/auth/google/callback?code=c&state=${state}`);
    expect(back.location).toMatch(/^\/account\?signin=/);
    expect((await call('GET', `/api/auth/google/callback?code=c&state=${state}`)).status).toBe(400);
  });
});

describe('the SMTP sender', () => {
  it('speaks SMTP to a mail server and keeps headers to one line', async () => {
    const got: string[] = [];
    const smtp: NetServer = netServer((sock) => {
      sock.write('220 test\r\n');
      let data = false;
      let buf = '';
      sock.on('data', (d) => {
        buf += d.toString();
        let i: number;
        while ((i = buf.indexOf('\r\n')) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 2);
          got.push(line);
          if (data) {
            if (line === '.') {
              data = false;
              sock.write('250 queued\r\n');
            }
            continue;
          }
          if (line.startsWith('EHLO')) sock.write('250-test\r\n250 AUTH PLAIN\r\n');
          else if (line.startsWith('AUTH PLAIN')) sock.write('235 ok\r\n');
          else if (line === 'DATA') {
            data = true;
            sock.write('354 go\r\n');
          } else if (line === 'QUIT') sock.end('221 bye\r\n');
          else sock.write('250 ok\r\n');
        }
      });
    });
    await new Promise<void>((ok) => smtp.listen(0, '127.0.0.1', ok));
    // Plain SMTP here would need STARTTLS; the test server stands in for an smtps one with TLS off.
    const port = (smtp.address() as AddressInfo).port;
    const m = smtpMailer(`smtp://user:pw@127.0.0.1:${port}`, 'Tariro <no-reply@example.org>');
    // STARTTLS is required, so a server that refuses it is an error, not a plain-text send.
    await expect(m.send('teen@example.org', 'Hi', 'Body')).rejects.toThrow(/mail server said/);
    expect(got.some((l) => l.startsWith('AUTH'))).toBe(false);
    await expect(m.send('a@b.org\r\nBcc: x@y.org', 'Hi', 'Body')).rejects.toThrow(/Not one email address/);
    await new Promise<void>((ok) => smtp.close(() => ok()));
  });
});

describe('a server with a sign-in service', () => {
  it('takes only under-13s with a username and password', async () => {
    const s = createTariroServer({ store: new Store(), claude: async () => 'off', auth: { google: { clientId: 'c', clientSecret: 's' } } });
    await new Promise<void>((ok) => s.server.listen(0, '127.0.0.1', ok));
    const at = `http://127.0.0.1:${(s.server.address() as AddressInfo).port}`;
    const post = async (path: string, body: unknown) => {
      const r = await fetch(at + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return { status: r.status, error: ((await r.json()) as { error?: string }).error };
    };
    try {
      expect(await (await fetch(at + '/api/auth/providers')).json()).toMatchObject({ google: true, facebook: false, passwordSignup: false });
      const teacher = await s.online.signUp({ name: 'the-teacher', password: 'long enough pw', kind: 'educator', dob: yearsAgo(40) });
      const { code } = s.online.createClass(teacher, 'One');
      const who = { password: 'long enough pw', classCode: code };
      for (const b of [{ name: 'a-teen', kind: 'student', dob: yearsAgo(15) }, { name: 'a-teacher', kind: 'educator', dob: yearsAgo(30) }, { name: 'a-school', kind: 'school', schoolName: 'High' }])
        expect(await post('/api/signup', { ...who, ...b })).toEqual({ status: 400, error: 'From 13, sign up with Google, Facebook or GitHub.' });
      expect((await post('/api/accounts', { name: 'side-door', password: 'long enough pw' })).status).toBe(403);
      expect((await post('/api/signup', { ...who, name: 'a-child', kind: 'student', dob: yearsAgo(10) })).status).toBe(201);
      expect((await post('/api/sessions', { name: 'the-teacher', password: 'long enough pw' })).status).toBe(201);
    } finally {
      await new Promise<void>((ok) => s.server.close(() => ok()));
    }
  });
});
