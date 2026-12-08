import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { nextVersion, partFromTemplate, type CustomPart } from '@tariro-studio/core';
import { createPartsServer, hashPassword, Store, verifyPassword } from '../src/index.js';

const store = new Store();
const server = createPartsServer({ store });
let base = '';
beforeAll(async () => {
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await store.createAccount('mod', 'moderator-password', 'moderator');
  await store.createAccount('admin', 'admin-password-1', 'admin');
});
afterAll(() => new Promise<void>((ok) => server.close(() => (store.close(), ok()))));

const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const r = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: r.status, data: r.status === 204 ? null : ((await r.json()) as Record<string, unknown> & unknown[]) };
};
const signIn = async (name: string, password: string) => (await call('POST', '/api/sessions', { name, password })).data['token'] as string;

describe('passwords', () => {
  it('are hashed with scrypt and a salt; the same password hashes differently each time', async () => {
    const a = await hashPassword('correct horse battery');
    const b = await hashPassword('correct horse battery');
    expect(a).toMatch(/^scrypt\$32768\$8\$1\$/);
    expect(a).not.toBe(b);
    expect(await verifyPassword('correct horse battery', a)).toBe(true);
    expect(await verifyPassword('wrong horse battery', a)).toBe(false);
    // Nothing of the password is in the database.
    expect(JSON.stringify(store.db.prepare('SELECT * FROM accounts').all())).not.toContain('moderator-password');
  });
});

describe('the shared parts library', () => {
  let ana = '';
  let ben = '';
  let mod = '';
  const sensor = partFromTemplate('sensor-housing');

  it('makes accounts, refuses weak passwords and taken names, and signs in', async () => {
    expect((await call('GET', '/api/health')).data).toMatchObject({ ok: true, api: 1 });
    expect((await call('POST', '/api/accounts', { name: 'ana', password: 'short' })).status).toBe(400);
    expect((await call('POST', '/api/accounts', { name: 'ana', password: 'ana-password-1' })).status).toBe(201);
    expect((await call('POST', '/api/accounts', { name: 'ANA', password: 'ana-password-1' })).status).toBe(409);
    await call('POST', '/api/accounts', { name: 'ben', password: 'ben-password-1' });
    expect((await call('POST', '/api/sessions', { name: 'ana', password: 'nope-nope-nope' })).status).toBe(401);
    ana = await signIn('ana', 'ana-password-1');
    ben = await signIn('ben', 'ben-password-1');
    mod = await signIn('mod', 'moderator-password');
    expect((await call('GET', '/api/me', undefined, ana)).data).toEqual({ name: 'ana', role: 'member' });
    // Only the token's hash is kept.
    expect(JSON.stringify(store.db.prepare('SELECT * FROM sessions').all())).not.toContain(ana);
  });

  it('limits failed sign-ins', async () => {
    for (let i = 0; i < 5; i++) await call('POST', '/api/sessions', { name: 'ben', password: 'wrong-password-x' });
    expect((await call('POST', '/api/sessions', { name: 'ben', password: 'ben-password-1' })).status).toBe(429);
  });

  it('publishing needs an account, and a valid part', async () => {
    expect((await call('POST', '/api/parts', { part: sensor })).status).toBe(401);
    expect((await call('POST', '/api/parts', { part: { ...sensor, shapes: [] } }, ana)).status).toBe(400);
    expect((await call('POST', '/api/parts', { part: { ...sensor, behaviour: { model: 'light', anode: 'X', cathode: 'Y', colour: 'red' } } }, ana)).status).toBe(400);
  });

  it('a published part waits for review: others do not see it, its maker and moderators do', async () => {
    expect((await call('POST', '/api/parts', { part: sensor }, ana)).data).toEqual({ id: sensor.id, version: '1.0.0', status: 'submitted' });
    expect((await call('GET', '/api/parts')).data).toEqual([]);
    expect((await call('GET', `/api/parts/${sensor.id}/1.0.0`)).status).toBe(404);
    expect((await call('GET', `/api/parts/${sensor.id}/1.0.0`, undefined, ben)).status).toBe(404);
    expect((await call('GET', `/api/parts/${sensor.id}/1.0.0`, undefined, ana)).status).toBe(200);
    expect((await call('GET', '/api/me/parts', undefined, ana)).data.map((r: { status: string }) => r.status)).toEqual(['submitted']);
    // The same version again, and someone else's part, are refused.
    expect((await call('POST', '/api/parts', { part: sensor }, ana)).status).toBe(409);
    expect((await call('POST', '/api/parts', { part: nextVersion(sensor) }, ben)).status).toBe(403);
  });

  it('only moderators review; a rejection says why; approval publishes it to everyone', async () => {
    expect((await call('GET', '/api/review', undefined, ana)).status).toBe(403);
    const queue = (await call('GET', '/api/review', undefined, mod)).data;
    expect(queue.map((r: { id: string; owner: string }) => [r.id, r.owner])).toEqual([[sensor.id, 'ana']]);
    expect((await call('POST', `/api/review/${sensor.id}/1.0.0`, { action: 'reject' }, mod)).status).toBe(400);
    expect((await call('POST', `/api/review/${sensor.id}/1.0.0`, { action: 'reject', notes: 'Add mounting holes' }, mod)).data).toMatchObject({ status: 'rejected' });
    expect((await call('GET', '/api/me/parts', undefined, ana)).data[0]).toMatchObject({ status: 'rejected', notes: 'Add mounting holes' });

    const v2 = nextVersion(sensor);
    expect((await call('POST', '/api/parts', { part: v2 }, ana)).status).toBe(201);
    expect((await call('POST', `/api/review/${sensor.id}/1.1.0`, { action: 'approve' }, mod)).data).toMatchObject({ status: 'approved' });
    const list = (await call('GET', '/api/parts')).data;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: sensor.id, version: '1.1.0', owner: 'ana', pins: 3, behaviour: 'digital-sensor' });
    const got = (await call('GET', `/api/parts/${sensor.id}/1.1.0`)).data as unknown as CustomPart;
    expect(got.publish).toMatchObject({ state: 'approved', reviewer: 'mod', version: '1.1.0' });
    expect(got.shapes).toEqual(v2.shapes);
    // Search and category filters.
    expect((await call('GET', '/api/parts?q=housing')).data).toHaveLength(1);
    expect((await call('GET', '/api/parts?q=wheel')).data).toHaveLength(0);
    expect((await call('GET', '/api/parts?category=bracket')).data).toHaveLength(0);
  });

  it('a moderator does not approve their own part (an admin may)', async () => {
    const own = partFromTemplate('bracket');
    await call('POST', '/api/parts', { part: own }, mod);
    expect((await call('POST', `/api/review/${own.id}/1.0.0`, { action: 'approve' }, mod)).status).toBe(403);
    const admin = await signIn('admin', 'admin-password-1');
    expect((await call('POST', `/api/review/${own.id}/1.0.0`, { action: 'approve' }, admin)).status).toBe(200);
  });

  it('members report a part; a moderator takes it down (with a reason) and can put it back', async () => {
    expect((await call('POST', '/api/reports', { id: sensor.id, version: '1.1.0', reason: '' }, ben)).status).toBe(400);
    expect((await call('POST', '/api/reports', { id: sensor.id, version: '1.1.0', reason: 'Copies a commercial design' }, ben)).status).toBe(201);
    expect((await call('GET', '/api/reports', undefined, mod)).data.map((r: { reporter: string }) => r.reporter)).toEqual(['ben']);
    expect((await call('POST', `/api/moderation/parts/${sensor.id}/1.1.0`, { action: 'remove' }, mod)).status).toBe(400);
    expect((await call('POST', `/api/moderation/parts/${sensor.id}/1.1.0`, { action: 'remove', reason: 'Report upheld' }, mod)).data).toMatchObject({ status: 'removed' });
    expect((await call('GET', '/api/parts?q=housing')).data).toHaveLength(0);
    expect((await call('GET', '/api/reports', undefined, mod)).data).toEqual([]);
    expect((await call('POST', `/api/moderation/parts/${sensor.id}/1.1.0`, { action: 'restore' }, mod)).data).toMatchObject({ status: 'approved' });
  });

  it('a suspended account is signed out and cannot sign in; moderators cannot suspend admins', async () => {
    expect((await call('POST', '/api/moderation/accounts/ana', { suspended: true }, ana)).status).toBe(403);
    expect((await call('POST', '/api/moderation/accounts/ana', { suspended: true }, mod)).data).toMatchObject({ suspended: true });
    expect((await call('GET', '/api/me', undefined, ana)).status).toBe(401);
    expect((await call('POST', '/api/sessions', { name: 'ana', password: 'ana-password-1' })).status).toBe(403);
    expect((await call('POST', '/api/moderation/accounts/admin', { suspended: true }, mod)).status).toBe(403);
    // Only an admin hands out the moderator role.
    expect((await call('POST', '/api/moderation/accounts/ben', { role: 'moderator' }, mod)).status).toBe(403);
  });

  it('keeps an audit log of reviews and moderation', async () => {
    const log = (await call('GET', '/api/audit', undefined, mod)).data.map((e: { action: string; actor: string }) => `${e.actor}:${e.action}`);
    expect(log).toEqual(expect.arrayContaining(['mod:rejected', 'mod:approved', 'admin:approved', 'mod:removed', 'mod:suspend']));
  });

  it('signing out ends the session', async () => {
    const t = await signIn('mod', 'moderator-password');
    expect((await call('DELETE', '/api/sessions', undefined, t)).status).toBe(204);
    expect((await call('GET', '/api/me', undefined, t)).status).toBe(401);
  });

  it('closed sign-up refuses new accounts', async () => {
    const closed = createPartsServer({ store: new Store(), openSignup: false });
    await new Promise<void>((ok) => closed.listen(0, '127.0.0.1', ok));
    const r = await fetch(`http://127.0.0.1:${(closed.address() as AddressInfo).port}/api/accounts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'zed', password: 'zed-password-1' }) });
    expect(r.status).toBe(403);
    await new Promise<void>((ok) => closed.close(() => ok()));
  });
});

describe('the admin’s command line', () => {
  it('a new password ends the account’s sessions, and the old one no longer works', async () => {
    const s = new Store();
    await s.createAccount('cat', 'cat-password-1');
    const { token } = await s.signIn('cat', 'cat-password-1');
    await s.setPassword('cat', 'cat-password-2');
    expect(s.session(token)).toBeUndefined();
    await expect(s.signIn('cat', 'cat-password-1')).rejects.toThrow(/do not match/);
    expect((await s.signIn('cat', 'cat-password-2')).account.name).toBe('cat');
    s.close();
  });
});
