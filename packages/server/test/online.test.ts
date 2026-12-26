import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { decodeProject, encodeProject, newProject } from '@tariro-studio/core';
import type { HomeView } from '../src/home.js';
import { ageOn, createTariroServer, Store, type ClaudeClient } from '../src/index.js';

/** Claude, stood in for: it answers and proposes a change, and records what it was sent. */
const sent: Array<Record<string, unknown>> = [];
const fakeClaude: ClaudeClient = {
  beta: {
    messages: {
      create: async (body) => {
        sent.push(body);
        return {
          stop_reason: 'tool_use',
          usage: { input_tokens: 900, output_tokens: 120 },
          content: [
            { type: 'text', text: 'Your LED never turns off: add a wait and a second set block.' },
            { type: 'tool_use', name: 'propose_blocks', input: { summary: 'Blink: on, wait, off, wait.', workspace_json: JSON.stringify({ blocks: { languageVersion: 0, blocks: [{ type: 'arduino_loop' }] } }) } },
            { type: 'tool_use', name: 'propose_blocks', input: { summary: 'broken', workspace_json: '{not json' } },
          ],
        };
      },
    },
  },
};

const web = mkdtempSync(join(tmpdir(), 'tariro-web-'));
writeFileSync(join(web, 'index.html'), '<!doctype html><title>Tariro</title>');
writeFileSync(join(web, 'app.js'), 'console.log(1)');
const store = new Store();
const { server, online } = createTariroServer({ store, webRoot: web, claude: async () => fakeClaude });
let base = '';
beforeAll(async () => {
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await store.createAccount('platform', 'platform-admin-1', 'admin');
});
afterAll(() => new Promise<void>((ok) => server.close(() => (store.close(), rmSync(web, { recursive: true, force: true }), ok()))));

type Json = Record<string, unknown> & unknown[];
const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const bytes = body instanceof Uint8Array;
  const r = await fetch(base + path, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': bytes ? 'application/octet-stream' : 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body !== undefined ? { body: bytes ? body : JSON.stringify(body) } : {}),
  });
  const type = r.headers.get('content-type') ?? '';
  return { status: r.status, data: (r.status === 204 ? null : type.startsWith('application/json') ? await r.json() : new Uint8Array(await r.arrayBuffer())) as Json };
};
const yearsAgo = (y: number, days = 0) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - y);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
};
const signUp = async (body: Record<string, unknown>) => call('POST', '/api/signup', { password: 'a-good-password', ...body });
const signIn = async (name: string, password = 'a-good-password') => (await call('POST', '/api/sessions', { name, password })).data['token'] as string;
const tsp = (name: string, workspace: Record<string, unknown> = {}) => encodeProject(newProject({ board: 'uno', workspace, appVersion: '0.1.0', name }));

const t: Record<string, string> = {};
let classId = 0;
let classCode = '';

describe('signing up', () => {
  it('works out age from a date of birth', () => {
    expect(ageOn('2010-06-15', new Date('2026-06-14T00:00:00Z'))).toBe(15);
    expect(ageOn('2010-06-15', new Date('2026-06-15T00:00:00Z'))).toBe(16);
  });

  it('as an educator (adults only), a teen student, and a school that waits for approval', async () => {
    expect((await signUp({ name: 'young-teacher', kind: 'educator', dob: yearsAgo(16) })).status).toBe(400);
    const ed = await signUp({ name: 'ms-moyo', kind: 'educator', dob: yearsAgo(35), display: 'Ms Moyo' });
    expect(ed.status).toBe(201);
    expect(ed.data['me']).toMatchObject({ kind: 'educator', band: 'adult', display: 'Ms Moyo' });
    t['ed'] = ed.data['token'] as string;
    const teen = await signUp({ name: 'tendai', kind: 'student', dob: yearsAgo(14) });
    expect(teen.data['me']).toMatchObject({ kind: 'student', band: 'teen' });
    t['teen'] = teen.data['token'] as string;
    const school = await signUp({ name: 'harare-high', kind: 'school', schoolName: 'Harare High' });
    expect(school.data['me']).toMatchObject({ kind: 'school', school: { name: 'Harare High', status: 'owner', approved: false } });
    t['school'] = school.data['token'] as string;
    // A school does nothing as a school until the platform approves it.
    expect((await call('GET', '/api/school', undefined, t['school'])).status).toBe(403);
    expect((await call('POST', '/api/admin/schools/harare-high', { approved: true }, t['teen'])).status).toBe(403);
    const admin = await signIn('platform', 'platform-admin-1');
    expect((await call('GET', '/api/admin/schools', undefined, admin)).data.map((s: { account: string }) => s.account)).toContain('harare-high');
    expect((await call('POST', '/api/admin/schools/harare-high', { approved: true }, admin)).status).toBe(200);
    expect((await call('GET', '/api/school', undefined, t['school'])).status).toBe(200);
  });

  it('under 13: needs a class code, and stores no email (there is no email field at all)', async () => {
    const r = await signUp({ name: 'rudo', kind: 'student', dob: yearsAgo(10) });
    expect(r.status).toBe(400);
    expect(r.data['error']).toMatch(/class code/);
    expect(store.accountByName('rudo')).toBeUndefined();
    const columns = [...(store.db.prepare('PRAGMA table_info(accounts)').all() as Array<{ name: string }>), ...(store.db.prepare('PRAGMA table_info(profiles)').all() as Array<{ name: string }>)].map((c) => c.name);
    expect(columns.some((c) => /mail/i.test(c))).toBe(false);
  });
});

describe('schools and classes', () => {
  it('an educator joins a school with its code, and the school approves', async () => {
    const school = (await call('GET', '/api/school', undefined, t['school'])).data;
    expect(school['code']).toMatch(/^[A-Z2-9]{9}$/);
    expect((await call('POST', '/api/school/join', { code: school['code'] }, t['teen'])).status).toBe(403);
    expect((await call('POST', '/api/school/join', { code: school['code'] }, t['ed'])).data['school']).toMatchObject({ status: 'pending' });
    await call('POST', '/api/school/members/ms-moyo', { approve: true }, t['school']);
    expect((await call('GET', '/api/whoami', undefined, t['ed'])).data['school']).toMatchObject({ name: 'Harare High', status: 'active', approved: true });
  });

  it('only educators create classes; a class has a 9-character code that can be changed', async () => {
    expect((await call('POST', '/api/classes', { name: 'Robotics' }, t['teen'])).status).toBe(403);
    const c = await call('POST', '/api/classes', { name: 'Form 2 Robotics' }, t['ed']);
    expect(c.status).toBe(201);
    classId = c.data['id'] as number;
    expect(c.data['code']).toMatch(/^[A-Z2-9]{9}$/);
    classCode = (await call('POST', `/api/classes/${classId}/code`, undefined, t['ed'])).data['code'] as string;
    expect(classCode).not.toBe(c.data['code']);
    expect((await call('GET', '/api/school', undefined, t['school'])).data['classes']).toEqual([{ id: classId, name: 'Form 2 Robotics', owner: 'ms-moyo' }]);
  });

  it('the teacher invites a signed-up student, who accepts', async () => {
    expect((await call('POST', `/api/classes/${classId}/invites`, { name: 'tendai' }, t['teen'])).status).toBe(403);
    expect((await call('POST', `/api/classes/${classId}/invites`, { name: 'nobody-here' }, t['ed'])).status).toBe(404);
    expect((await call('POST', `/api/classes/${classId}/invites`, { name: 'tendai' }, t['ed'])).status).toBe(201);
    // Invited is not in: the class stays closed until they accept.
    expect((await call('GET', `/api/classes/${classId}`, undefined, t['teen'])).status).toBe(404);
    expect((await call('GET', '/api/classes', undefined, t['teen'])).data[0]).toMatchObject({ id: classId, status: 'invited' });
    await call('POST', `/api/classes/${classId}/accept`, undefined, t['teen']);
    const view = (await call('GET', `/api/classes/${classId}`, undefined, t['teen'])).data;
    expect(view).toMatchObject({ role: 'student', name: 'Form 2 Robotics' });
    // Students do not see the code or the roster.
    expect(view['code']).toBeUndefined();
    expect(view['students']).toBeUndefined();
  });

  it('a child finishes signing up with the class code and lands in the class', async () => {
    const r = await signUp({ name: 'rudo', kind: 'student', dob: yearsAgo(10), classCode: classCode.toLowerCase() });
    expect(r.status).toBe(201);
    expect(r.data['me']).toMatchObject({ band: 'child' });
    t['child'] = r.data['token'] as string;
    const roster = (await call('GET', `/api/classes/${classId}`, undefined, t['ed'])).data['students'] as Array<{ name: string; type: string }>;
    expect(roster.map((s) => [s.name, s.type])).toEqual(expect.arrayContaining([['rudo', 'child'], ['tendai', 'account']]));
  });

  it('seats: logins the teacher makes, with no date of birth; they sign in with their code', async () => {
    const seats = (await call('POST', `/api/classes/${classId}/seats`, { count: 2, names: ['Farai'] }, t['ed'])).data as Array<{ name: string; code: string; display: string }>;
    expect(seats).toHaveLength(2);
    expect(seats[0]).toMatchObject({ display: 'Farai' });
    const token = await signIn(seats[0]!.name, seats[0]!.code);
    expect((await call('GET', '/api/whoami', undefined, token)).data).toMatchObject({ seat: true, band: 'child', display: 'Farai' });
    t['seat'] = token;
    t['seatName'] = seats[0]!.name;
    // The teacher renames a seat's display name; a student cannot rename someone else.
    expect((await call('POST', `/api/accounts/${seats[0]!.name}/display`, { display: 'Farai M.' }, t['ed'])).status).toBe(200);
    expect((await call('POST', `/api/accounts/${seats[0]!.name}/display`, { display: 'x' }, t['teen'])).status).toBe(403);
  });

  it('teachers suspend children and seats (not older students); a suspended seat is signed out', async () => {
    expect((await call('POST', `/api/classes/${classId}/students/tendai`, { action: 'suspend' }, t['ed'])).status).toBe(403);
    expect((await call('POST', `/api/classes/${classId}/students/${t['seatName']}`, { action: 'suspend' }, t['ed'])).status).toBe(200);
    expect((await call('GET', '/api/whoami', undefined, t['seat'])).status).toBe(401);
    await call('POST', `/api/classes/${classId}/students/${t['seatName']}`, { action: 'unsuspend' }, t['ed']);
  });

  it('a co-teacher is added and teaches the class too', async () => {
    const co = await signUp({ name: 'mr-dube', kind: 'educator', dob: yearsAgo(40) });
    t['co'] = co.data['token'] as string;
    expect((await call('POST', `/api/classes/${classId}/teachers`, { name: 'tendai' }, t['ed'])).status).toBe(404);
    expect((await call('POST', `/api/classes/${classId}/teachers`, { name: 'mr-dube' }, t['ed'])).status).toBe(201);
    expect((await call('GET', `/api/classes/${classId}`, undefined, t['co'])).data).toMatchObject({ role: 'teacher' });
  });
});

describe('projects online', () => {
  let pid = 0;
  it('saves a real .tsp with versions; refuses anything else', async () => {
    expect((await call('POST', '/api/projects', new Uint8Array([1, 2, 3]), t['teen'])).status).toBe(400);
    const a = await call('POST', '/api/projects', tsp('Traffic light'), t['teen']);
    expect(a.status).toBe(201);
    pid = a.data['id'] as number;
    expect((await call('PUT', `/api/projects/${pid}`, tsp('Traffic light v2'), t['teen'])).data).toMatchObject({ versions: 2, name: 'Traffic light v2' });
    const back = await call('GET', `/api/projects/${pid}`, undefined, t['teen']);
    expect(decodeProject(back.data as unknown as Uint8Array).project.name).toBe('Traffic light v2');
    // Someone else's project is not theirs to change.
    expect((await call('PUT', `/api/projects/${pid}`, tsp('Mine now'), t['child'])).status).toBe(404);
  });

  it('the student’s teacher sees its versions and can open an earlier one; classmates cannot', async () => {
    const versions = (await call('GET', `/api/projects/${pid}/versions`, undefined, t['ed'])).data as Array<{ id: number }>;
    expect(versions).toHaveLength(2);
    const first = await call('GET', `/api/projects/${pid}?version=${versions[1]!.id}`, undefined, t['ed']);
    expect(decodeProject(first.data as unknown as Uint8Array).project.name).toBe('Traffic light');
    expect((await call('GET', `/api/projects/${pid}`, undefined, t['child'])).status).toBe(404);
  });

  it('shared to the class gallery, classmates open and copy it; a teacher can hide it', async () => {
    await call('POST', `/api/projects/${pid}/share`, { classId }, t['teen']);
    expect((await call('GET', `/api/classes/${classId}/gallery`, undefined, t['child'])).data.map((g: { name: string }) => g.name)).toEqual(['Traffic light v2']);
    const copy = await call('POST', `/api/projects/${pid}/copy`, undefined, t['child']);
    expect(copy.status).toBe(201);
    expect((await call('GET', '/api/projects', undefined, t['child'])).data.map((p: { name: string }) => p.name)).toEqual(['Traffic light v2']);
    await call('POST', `/api/classes/${classId}/gallery/${pid}`, { hidden: true }, t['ed']);
    expect((await call('GET', `/api/classes/${classId}/gallery`, undefined, t['child'])).data).toEqual([]);
    expect((await call('GET', `/api/projects/${pid}`, undefined, t['child'])).status).toBe(404);
    expect((await call('GET', `/api/classes/${classId}/gallery`, undefined, t['ed'])).data[0]).toMatchObject({ hidden: 1 });
  });
});

describe('home: what each kind of account sees first', () => {
  const home = async (token: string) => (await call('GET', '/api/home?tz=120', undefined, token)).data as unknown as HomeView;

  it('a teacher: their classes with who has been working, the latest work, and who has not started', async () => {
    const h = await home(t['ed']!);
    const c = h.classes.find((x) => x.id === classId)!;
    expect(c).toMatchObject({ role: 'teacher', live: false, code: expect.stringMatching(/^[A-Z0-9]{9}$/) });
    expect(h.days).toHaveLength(14);
    expect(h.days.at(-1)!.projects).toBeGreaterThan(0);
    expect(h.teaching!.students).toBe(c.students);
    expect(h.teaching!.work.length).toBeGreaterThan(0);
    expect(h.teaching!.savedThisWeek).toBeGreaterThanOrEqual(h.teaching!.work.length);
    expect(h.teaching!.notStarted.length + h.teaching!.active).toBeLessThanOrEqual(h.teaching!.students);
    expect(h.school).toBeUndefined();
  });

  it('a school: counts by class, and the educators who asked to join; no student’s name or project', async () => {
    const h = await home(t['school']!);
    expect(h.school).toMatchObject({ educators: 1, pending: [], students: expect.any(Number) });
    expect(h.classes.map((c) => c.id)).toContain(classId);
    const teacher = await home(t['ed']!);
    const said = JSON.stringify(h);
    for (const w of teacher.teaching!.work) {
      expect(said).not.toContain(`"${w.owner}"`);
      expect(said).not.toContain(`"${w.name}"`);
    }
  });

  it('a learner: their own projects and what classmates shared; never another student’s unshared work', async () => {
    const h = await home(t['teen']!);
    expect(h.teaching).toBeUndefined();
    expect(h.school).toBeUndefined();
    expect(h.projects).toBe(h.recent.length);
    for (const c of h.classes) expect(c).not.toHaveProperty('code');
    const gallery = (await call('GET', `/api/classes/${classId}/gallery`, undefined, t['teen'])).data as unknown as Array<{ id: number }>;
    for (const s of h.shared!) expect(gallery.map((g) => g.id)).toContain(s.id);
  });

  it('needs a sign-in, and a school waiting for approval sees no classes', async () => {
    expect((await call('GET', '/api/home')).status).toBe(401);
    await signUp({ name: 'waiting-school', kind: 'school', schoolName: 'Waiting High' });
    const h = await home(await signIn('waiting-school'));
    expect(h.school).toBeUndefined();
    expect(h.classes).toEqual([]);
  });
});

describe('the forum', () => {
  let topic = 0;
  it('13+ students and educators write; children read only; the teachers’ room is for educators', async () => {
    expect((await call('GET', '/api/forum', undefined, t['teen'])).data.map((c: { id: string }) => c.id)).toEqual(['show', 'help', 'ideas']);
    expect((await call('GET', '/api/forum', undefined, t['ed'])).data.map((c: { id: string }) => c.id)).toContain('teachers');
    expect((await call('GET', '/api/forum/c/teachers', undefined, t['teen'])).status).toBe(404);
    const pid = ((await call('GET', '/api/projects', undefined, t['teen'])).data[0] as { id: number }).id;
    const r = await call('POST', '/api/forum/c/show', { title: 'My traffic light', body: 'It changes every 3 seconds.', projectId: pid }, t['teen']);
    expect(r.status).toBe(201);
    topic = r.data['id'] as number;
    const child = await call('POST', `/api/forum/t/${topic}`, { body: 'cool' }, t['child']);
    expect(child.status).toBe(403);
    expect(child.data['error']).toMatch(/13 and over/);
    expect((await call('POST', `/api/forum/t/${topic}`, { body: 'Try a pedestrian button next.' }, t['ed'])).status).toBe(201);
    // Anyone can read it, signed in or not, and open the attached project.
    const read = await call('GET', `/api/forum/t/${topic}`);
    expect(read.data['posts']).toHaveLength(2);
    expect((await call('GET', `/api/projects/${pid}`)).status).toBe(200);
  });

  it('a report reaches the moderators, who hide the topic', async () => {
    await call('POST', '/api/forum/reports', { kind: 'topic', id: topic, reason: 'Testing reports' }, t['ed']);
    expect((await call('GET', '/api/forum/reports', undefined, t['ed'])).status).toBe(403);
    const admin = await signIn('platform', 'platform-admin-1');
    expect((await call('GET', '/api/forum/reports', undefined, admin)).data).toHaveLength(1);
    await call('POST', '/api/forum/moderation', { kind: 'topic', id: topic, hidden: true }, admin);
    expect((await call('GET', `/api/forum/t/${topic}`)).status).toBe(404);
    expect((await call('GET', '/api/forum/reports', undefined, admin)).data).toHaveLength(0);
    expect(store.auditLog().some((e) => e.action === 'forum-hide')).toBe(true);
  });
});

describe('the code agent', () => {
  const ask = { question: 'Why does my LED stay on?', board: 'uno', mode: 'blocks', workspace: { blocks: { languageVersion: 0, blocks: [] } }, blockTypes: ['arduino_loop'] };
  it('answers with proposals the learner can apply; sends only the project and the question', async () => {
    const r = await call('POST', '/api/agent', ask, t['teen']);
    expect(r.status).toBe(200);
    expect(r.data['text']).toMatch(/LED/);
    // The broken proposal is dropped.
    expect(r.data['proposals']).toEqual([{ kind: 'blocks', summary: 'Blink: on, wait, off, wait.', workspace: { blocks: { languageVersion: 0, blocks: [{ type: 'arduino_loop' }] } } }]);
    const body = JSON.stringify(sent.at(-1));
    expect(body).toContain('claude-opus-5-5');
    for (const secret of ['tendai', 'Form 2', 'Harare', 'Moyo', yearsAgo(14)]) expect(body).not.toContain(secret);
  });

  it('the teacher sees it, sets the daily limit, and can turn it off', async () => {
    expect((await call('GET', `/api/classes/${classId}/agent-log`, undefined, t['ed'])).data[0]).toMatchObject({ student: 'tendai', question: 'Why does my LED stay on?' });
    expect((await call('GET', `/api/classes/${classId}/agent-log`, undefined, t['teen'])).status).toBe(403);
    await call('POST', `/api/classes/${classId}/settings`, { agentDaily: 1 }, t['ed']);
    expect((await call('POST', '/api/agent', ask, t['teen'])).status).toBe(403);
    await call('POST', `/api/classes/${classId}/settings`, { agentDaily: 20, agentEnabled: false }, t['ed']);
    const off = await call('POST', '/api/agent', ask, t['child']);
    expect(off.status).toBe(403);
    expect(off.data['error']).toMatch(/turned the code agent off/);
    await call('POST', `/api/classes/${classId}/settings`, { agentEnabled: true }, t['ed']);
  });

  it('refuses oversized requests before anything goes to Claude', async () => {
    const before = sent.length;
    expect((await call('POST', '/api/agent', { ...ask, mode: 'code', code: 'x'.repeat(70_000) }, t['ed'])).status).toBe(413);
    expect(sent.length).toBe(before);
  });

  it('without a key it says it is not set up', async () => {
    const s2 = new Store();
    const { server: srv } = createTariroServer({ store: s2, claude: async () => 'The code agent is not set up on this server yet.' });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
    const b2 = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const r = await fetch(`${b2}/api/signup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'solo', password: 'a-good-password', kind: 'student', dob: yearsAgo(15) }) });
    const token = ((await r.json()) as { token: string }).token;
    const st = (await (await fetch(`${b2}/api/agent`, { headers: { Authorization: `Bearer ${token}` } })).json()) as { setUp: boolean };
    expect(st.setUp).toBe(false);
    const a = await fetch(`${b2}/api/agent`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(ask) });
    expect(a.status).toBe(503);
    await new Promise<void>((ok) => srv.close(() => (s2.close(), ok())));
  });
});

describe('live classes', () => {
  const open = (token: string) =>
    new Promise<{ ws: WebSocket; msgs: Array<Record<string, unknown>>; next: (type: string) => Promise<Record<string, unknown>>; closed: Promise<number> }>((ok, fail) => {
      const ws = new WebSocket(`${base.replace('http', 'ws')}/api/live?class=${classId}`);
      const msgs: Array<Record<string, unknown>> = [];
      const waiters: Array<[string, (m: Record<string, unknown>) => void]> = [];
      const closed = new Promise<number>((done) => ws.on('close', (code) => done(code)));
      ws.on('message', (d) => {
        const m = JSON.parse(d.toString()) as Record<string, unknown>;
        msgs.push(m);
        const i = waiters.findIndex(([t]) => t === m['type']);
        if (i >= 0) waiters.splice(i, 1)[0]![1](m);
      });
      const next = (type: string) => {
        const i = msgs.findIndex((m) => m['type'] === type);
        if (i >= 0) return Promise.resolve(msgs.splice(i, 1)[0]!);
        return new Promise<Record<string, unknown>>((done) => waiters.push([type, (m) => (msgs.splice(msgs.indexOf(m), 1), done(m))]));
      };
      ws.on('open', () => (ws.send(JSON.stringify({ type: 'auth', token })), ok({ ws, msgs, next, closed })));
      ws.on('error', fail);
    });

  it('mirrors the teacher’s project to students, late joiners get it first; hands go up; video setup is relayed', async () => {
    const teacher = await open(t['ed']!);
    expect(await teacher.next('hello')).toMatchObject({ role: 'teacher', live: false });
    const student = await open(t['teen']!);
    expect(await student.next('hello')).toMatchObject({ role: 'student', live: false });
    teacher.ws.send(JSON.stringify({ type: 'start' }));
    expect(await student.next('live')).toMatchObject({ by: 'ms-moyo', display: 'Ms Moyo' });
    expect((await call('GET', '/api/classes', undefined, t['child'])).data[0]).toMatchObject({ live: true });
    teacher.ws.send(JSON.stringify({ type: 'state', project: { name: 'Blink', workspace: { a: 1 }, code: '' }, view: { env: 'blocks' } }));
    expect(await student.next('state')).toMatchObject({ project: { name: 'Blink' }, view: { env: 'blocks' } });
    teacher.ws.send(JSON.stringify({ type: 'patch', fields: { workspace: { a: 2 } } }));
    expect(await student.next('patch')).toEqual({ type: 'patch', fields: { workspace: { a: 2 } } });
    teacher.ws.send(JSON.stringify({ type: 'pointer', x: 0.5, y: 0.25, area: 'blocks' }));
    expect(await student.next('pointer')).toMatchObject({ x: 0.5, y: 0.25 });
    // A student cannot drive the mirror.
    student.ws.send(JSON.stringify({ type: 'state', project: { name: 'Hacked' } }));
    // Late joiner: the whole project as it is now, first.
    const late = await open(t['child']!);
    expect(await late.next('state')).toMatchObject({ project: { name: 'Blink', workspace: { a: 2 } } });
    student.ws.send(JSON.stringify({ type: 'hand', up: true }));
    let roster = await teacher.next('roster');
    while (!(roster['students'] as Array<{ hand: boolean }>).some((s) => s.hand)) roster = await teacher.next('roster');
    expect(roster['students']).toEqual(expect.arrayContaining([{ name: 'tendai', display: 'tendai', hand: true }]));
    student.ws.send(JSON.stringify({ type: 'rtc', data: { answer: 'sdp' } }));
    expect(await teacher.next('rtc')).toEqual({ type: 'rtc', from: 'tendai', data: { answer: 'sdp' } });
    teacher.ws.send(JSON.stringify({ type: 'rtc', to: 'tendai', data: { offer: 'sdp' } }));
    expect(await student.next('rtc')).toEqual({ type: 'rtc', from: 'ms-moyo', data: { offer: 'sdp' } });
    expect(late.msgs.some((m) => m['type'] === 'rtc')).toBe(false);
    // Removed from the class mid-lesson: the next message closes the connection.
    await call('POST', `/api/classes/${classId}/students/rudo`, { action: 'remove' }, t['ed']);
    late.ws.send(JSON.stringify({ type: 'hand', up: true }));
    expect(await late.closed).toBe(4403);
    teacher.ws.send(JSON.stringify({ type: 'stop' }));
    await student.next('ended');
    expect(student.msgs.some((m) => m['type'] === 'state' && (m['project'] as { name: string }).name === 'Hacked')).toBe(false);
    teacher.ws.close();
    student.ws.close();
  });

  it('outsiders cannot join', async () => {
    const out = await signUp({ name: 'outsider', kind: 'student', dob: yearsAgo(15) });
    const c = await open(out.data['token'] as string);
    expect(await c.closed).toBe(4403);
  });
});

describe('the web app, from the same server', () => {
  it('serves files, falls back to index.html, and never serves outside its folder', async () => {
    expect(await (await fetch(`${base}/app.js`)).text()).toBe('console.log(1)');
    const page = await fetch(`${base}/class/12`);
    expect(page.headers.get('content-type')).toMatch(/text\/html/);
    expect(page.headers.get('x-frame-options')).toBe('DENY');
    expect(await (await fetch(`${base}/..%2f..%2fetc/passwd`)).text()).toContain('<title>Tariro</title>');
    expect((await fetch(`${base}/api/nothing`)).status).toBe(404);
  });
  it('keeps the parts library working beside it', async () => {
    expect((await call('GET', '/api/health')).data).toMatchObject({ ok: true });
    expect(online.profile(store.accountByName('platform')!).kind).toBe('member');
  });
});
