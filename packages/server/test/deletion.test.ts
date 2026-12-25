import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { encodeProject, newProject } from '@tariro-studio/core';
import { createTariroServer, Store } from '../src/index.js';

const store = new Store();
const { server, online } = createTariroServer({ store, claude: async () => 'off' });
let base = '';
beforeAll(async () => {
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((ok) => server.close(() => (store.close(), ok()))));

const PASSWORD = 'a-good-password';
const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const bytes = body instanceof Uint8Array;
  const r = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': bytes ? 'application/octet-stream' : 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body !== undefined ? { body: bytes ? body : JSON.stringify(body) } : {}),
  });
  return { status: r.status, data: (r.status === 204 ? {} : await r.json()) as Record<string, never> & { [k: string]: unknown } };
};
const signUp = async (name: string, more: Record<string, unknown> = {}) => (await call('POST', '/api/signup', { name, password: PASSWORD, kind: 'student', dob: '2008-01-01', ...more })).data['token'] as string;
const teacher = (name: string) => signUp(name, { kind: 'educator', dob: '1980-01-01' });
const save = async (token: string, name: string) => (await call('POST', '/api/projects', encodeProject(newProject({ board: 'uno', workspace: {}, appVersion: '0.1.0', name })), token)).data['id'] as number;
const newClass = async (token: string, name: string) => (await call('POST', '/api/classes', { name }, token)).data as { id: number; code: string };
const remove = (token: string, password: string = PASSWORD) => call('POST', '/api/account/delete', { password }, token);
const count = (sql: string, ...v: Array<string | number>) => (store.db.prepare(sql).get(...v) as { n: number }).n;

/** Every place a name or a number could be left behind, whatever tables are added later. */
function leftovers(id: number, words: string[]): string[] {
  const out: string[] = [];
  const tables = store.db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).all() as Array<{ name: string }>;
  for (const t of tables) {
    const cols = store.db.prepare(`PRAGMA table_info(${t.name})`).all() as Array<{ name: string }>;
    for (const c of cols) {
      if (/^(account_id|owner_id|author_id|reporter_id|reviewer_id|actor_id|created_by)$/.test(c.name) && count(`SELECT COUNT(*) AS n FROM ${t.name} WHERE ${c.name} = ?`, id)) out.push(`${t.name}.${c.name}`);
      for (const w of words) if (count(`SELECT COUNT(*) AS n FROM ${t.name} WHERE CAST(${c.name} AS TEXT) LIKE ?`, `%${w}%`)) out.push(`${t.name}.${c.name} has ${w}`);
    }
  }
  return out;
}

describe('deleting an account', () => {
  it('needs the password, then leaves nothing of the person, and keeps other people’s work', async () => {
    const zola = await signUp('zola-gone', { display: 'Zola Moyo', email: 'zola@example.org' });
    const other = await signUp('stays-here');
    const id = store.accountByName('zola-gone')!.id;
    const project = await save(zola, 'Zola robot');
    // A PCB project online, with a history and a folder.
    const board = (await call('POST', '/api/pcb/projects', { name: 'Zola board', folder: 'Zola boards', template: 'led-indicator' }, zola)).data['project'] as unknown as { id: string };
    const sheet = (await call('GET', `/api/pcb/projects/${board.id}/file?name=@schematic`, undefined, zola)).data as unknown as { text: string; rev: number };
    expect((await call('PUT', `/api/pcb/projects/${board.id}/file?name=@schematic&rev=${sheet.rev}`, new TextEncoder().encode(sheet.text), zola)).status).toBe(200);
    expect(count('SELECT COUNT(*) AS n FROM pcb_snapshots')).toBe(1);
    await call('POST', `/api/projects/${project}/copy`, undefined, zola);
    const alone = (await call('POST', '/api/forum/c/help', { title: 'Zola alone', body: 'Zola asks' }, zola)).data['id'];
    const talk = (await call('POST', '/api/forum/c/help', { title: 'Zola and others', body: 'Zola asks again', projectId: project }, zola)).data['id'];
    expect((await call('POST', `/api/forum/t/${String(talk)}`, { body: 'An answer' }, other)).status).toBe(201);
    const theirs = online.newTopic(store.accountByName('stays-here')!, 'help', 'A question', 'Who knows?');
    online.reply(store.accountByName('zola-gone')!, theirs.id, 'Zola knows');
    online.reportForum(store.accountByName('zola-gone')!, 'topic', theirs.id, 'a mistake');
    store.addPart(store.accountByName('zola-gone')!, 'zola-part');

    const seen = (await call('GET', '/api/account/deletion', undefined, zola)).data as unknown as { blocked: null; proof: string; lines: string[] };
    expect(seen).toMatchObject({ blocked: null, proof: 'password' });
    expect(seen.lines.join('\n')).toMatch(/2 projects[\s\S]*3 forum posts[\s\S]*1 part/);

    expect((await call('POST', '/api/account/delete', { password: PASSWORD })).status).toBe(401);
    expect(await remove(zola, 'not-the-password')).toMatchObject({ status: 403, data: { error: 'That is not your password.' } });
    expect(store.accountByName('zola-gone')).toBeDefined();
    expect((await remove(zola)).status).toBe(200);
    for (const t of ['pcb_projects', 'pcb_files', 'pcb_snapshots', 'pcb_folders']) expect(count(`SELECT COUNT(*) AS n FROM ${t}`), t).toBe(0);

    expect(leftovers(id, ['zola'])).toEqual([]);
    expect(store.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect((await call('GET', '/api/whoami', undefined, zola)).status).toBe(401);
    expect((await call('POST', '/api/sessions', { name: 'zola-gone', password: PASSWORD })).status).toBe(401);
    expect((await call('GET', `/api/forum/t/${String(alone)}`)).status).toBe(404);
    const kept = (await call('GET', `/api/forum/t/${String(talk)}`)).data as unknown as { title: string; projectId: null; posts: Array<{ body: string }> };
    expect(kept).toMatchObject({ title: 'Deleted topic', projectId: null });
    expect(kept.posts.map((p) => p.body)).toEqual(['An answer']);
    expect(online.topic(undefined, theirs.id).posts).toHaveLength(1);
    expect(online.forumReports()).toHaveLength(1);
    // The email and the name are free again.
    expect(await signUp('zola-gone', { email: 'zola@example.org' })).toBeTruthy();
  });

  it('stops guessing after five wrong passwords, even all at once', async () => {
    const t = await signUp('guess-me');
    const r = await Promise.all(Array.from({ length: 7 }, () => remove(t, 'wrong-password')));
    expect(r.filter((x) => x.status === 403)).toHaveLength(5);
    expect((await remove(t)).status).toBe(429);
    expect(store.accountByName('guess-me')).toBeDefined();
  });

  it('with no password, needs a recent sign-in', async () => {
    const a = await online.signUp({ name: 'by-google', kind: 'student', dob: '2008-01-01', identity: { provider: 'google', subject: 'g-1', email: 'g@example.org' } });
    const { token } = store.newSession(a.id);
    store.db.prepare('UPDATE sessions SET created = ? WHERE account_id = ?').run(new Date(Date.now() - 3600_000).toISOString(), a.id);
    expect((await call('GET', '/api/account/deletion', undefined, token)).data).toMatchObject({ proof: 'recent-sign-in', recent: false });
    expect((await remove(token)).status).toBe(403);
    expect((await remove(store.newSession(a.id).token)).status).toBe(200);
    expect(store.identity('google', 'g-1')).toBeUndefined();
  });

  it('a teacher’s class goes to the co-teacher, or closes with its seats', async () => {
    const boss = await teacher('t-leaves');
    const co = await teacher('t-stays');
    const shared = await newClass(boss, 'Shared');
    const solo = await newClass(boss, 'Solo');
    await call('POST', `/api/classes/${shared.id}/teachers`, { name: 't-stays' }, boss);
    const me = store.accountByName('t-leaves')!;
    const [keep] = await online.makeSeats(me, shared.id, 1);
    const [go] = await online.makeSeats(me, solo.id, 1);
    await signUp('kid-solo', { dob: '2018-01-01', classCode: solo.code });
    const goId = store.accountByName(go!.name)!.id;
    const lines = (await call('GET', '/api/account/deletion', undefined, boss)).data as unknown as { lines: string[]; kept: string[] };
    expect(lines.lines.join('\n')).toMatch(/The class “Solo”[\s\S]*1 class seat/);
    expect(lines.kept).toEqual(['The class “Shared”, which t-stays takes over']);
    expect((await remove(boss)).status).toBe(200);
    expect(leftovers(me.id, ['t-leaves'])).toEqual([]);
    expect(leftovers(goId, [go!.name])).toEqual([]);
    expect(store.accountByName(keep!.name)).toBeDefined();
    expect(store.accountByName('kid-solo')).toBeDefined();
    expect((await call('GET', `/api/classes/${shared.id}`, undefined, co)).status).toBe(200);
    expect(online.classByCode(solo.code)).toBeUndefined();
    expect(store.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('children and seats ask an adult; their own teacher can do it, others cannot', async () => {
    const t1 = await teacher('kid-teacher');
    const t2 = await teacher('kid-teacher-2');
    const c1 = await newClass(t1, 'One');
    const c2 = await newClass(t2, 'Two');
    const kid = await signUp('kid-one', { dob: '2018-01-01', classCode: c1.code });
    await signUp('teen-one');
    expect((await remove(kid)).status).toBe(403);
    const del = (token: string, classId: number, name: string) => call('POST', `/api/classes/${classId}/students/${name}`, { action: 'delete' }, token);
    online.joinByCode(store.accountByName('teen-one')!, c1.code);
    expect((await del(t1, c1.id, 'teen-one')).status).toBe(403);
    expect((await del(t2, c1.id, 'kid-one')).status).toBe(403);
    expect((await del(kid, c1.id, 'kid-one')).status).toBe(403);
    // Inviting a child does not give a teacher the right to delete them; nor does sharing them with another teacher.
    online.invite(store.accountByName('kid-teacher-2')!, c2.id, 'kid-one');
    expect((await del(t2, c2.id, 'kid-one')).status).toBe(403);
    online.joinByCode(store.accountByName('kid-one')!, c2.code);
    expect((await del(t1, c1.id, 'kid-one')).status).toBe(403);
    online.memberAction(store.accountByName('kid-teacher-2')!, c2.id, 'kid-one', 'remove');
    expect((await del(t1, c1.id, 'kid-one')).status).toBe(200);
    expect(store.accountByName('kid-one')).toBeUndefined();
  });

  it('a school goes without its educators, and staff accounts are refused', async () => {
    const school = await signUp('school-gone', { kind: 'school', dob: undefined, schoolName: 'Gone High' });
    const t = await teacher('school-teacher');
    const s = store.db.prepare('SELECT id, code FROM schools WHERE name = ?').get('Gone High') as { id: number; code: string };
    store.db.prepare('UPDATE schools SET approved = 1 WHERE id = ?').run(s.id);
    online.joinSchool(store.accountByName('school-teacher')!, s.code);
    online.decideMember(store.accountByName('school-gone')!, 'school-teacher', true);
    const c = await newClass(t, 'In school');
    expect((await remove(school)).status).toBe(200);
    expect((await call('GET', `/api/classes/${c.id}`, undefined, t)).status).toBe(200);
    expect(count('SELECT COUNT(*) AS n FROM classes WHERE school_id = ?', s.id)).toBe(0);
    await store.createAccount('the-admin', PASSWORD, 'admin');
    expect((await remove((await store.signIn('the-admin', PASSWORD)).token)).status).toBe(403);
  });
});
