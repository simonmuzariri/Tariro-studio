/**
 * Tariro Online's HTTP API (JSON, the same bearer sessions as the parts library). See
 * docs/ONLINE_V1_DESIGN.md for who can do what.
 */
import type { Server } from 'node:http';
import { askAgent, checkRequest, claudeFromEnv, type ClaudeClient } from './agent.js';
import { deleteAccount, previewDeletion } from './deletion.js';
import { homeView } from './home.js';
import { Live } from './live.js';
import { ageOn, Online, PROJECT_MAX_BYTES, type Kind } from './online.js';
import { authFromEnv, authRoutes, passwordSignup, type AuthOptions } from './auth.js';
import { mailerFromEnv } from './mail.js';
import { pcbLibraries, pcbRoutes } from './pcb.js';
import { Bytes, createPartsServer, type Route, type ServerOptions } from './server.js';
import { StoreError, type Account } from './store.js';

const need = (me: Account | undefined): Account => {
  if (!me) throw new StoreError(401, 'Sign in first.');
  return me;
};
const id = (s: string | undefined) => Number(s);
const str = (v: unknown, max = 200) => String(v ?? '').slice(0, max);

export interface OnlineOptions {
  /** The Claude client for the code agent; by default, the SDK with ANTHROPIC_API_KEY (or why it is not set up). */
  claude?: () => Promise<ClaudeClient | string>;
  /** Google, GitHub and Facebook sign-in and reset emails; by default from the environment (auth.ts, mail.ts). */
  auth?: AuthOptions;
  /** The component libraries for the PCB Designer online: a folder holding symbols/ and footprints/. */
  pcbLibraries?: string;
}

export function onlineRoutes(online: Online, live: Live, opts: OnlineOptions = {}): Route[] {
  const claude = opts.claude ?? claudeFromEnv;
  let client: Promise<ClaudeClient | string> | undefined;
  /** Wrong passwords given when deleting an account, by account, in the last 15 minutes. */
  const wrong = new Map<number, number[]>();
  return [
    // ── who someone is
    [
      'POST',
      /^\/api\/signup$/,
      async ({ body }) => {
        const b = (await body()) as Record<string, unknown>;
        const dob = str(b['dob'], 10);
        const child = b['kind'] === 'student' && (!dob || ageOn(dob, new Date()) < 13);
        if (opts.auth && !passwordSignup(opts.auth) && !child) throw new StoreError(400, 'From 13, sign up with Google, Facebook or GitHub.');
        const a = await online.signUp({
          name: str(b['name'], 40),
          password: str(b['password'], 300),
          email: b['email'] ? str(b['email'], 254) : undefined,
          kind: str(b['kind'], 20) as Kind,
          dob: b['dob'] ? str(b['dob'], 10) : undefined,
          display: b['display'] ? str(b['display'], 40) : undefined,
          classCode: b['classCode'] ? str(b['classCode'], 20) : undefined,
          schoolName: b['schoolName'] ? str(b['schoolName'], 120) : undefined,
        });
        const s = await online.store.signIn(a.name, str(b['password'], 300));
        return [201, { token: s.token, expires: s.expires, me: online.me(a) }];
      },
    ],
    ['GET', /^\/api\/whoami$/, ({ me }) => [200, online.me(need(me))]],
    ['GET', /^\/api\/account\/deletion$/, ({ me, token }) => [200, previewDeletion(online, need(me), token)]],
    [
      'POST',
      /^\/api\/account\/delete$/,
      async ({ me, token, body, setSession }) => {
        const a = need(me);
        const b = (await body()) as { password?: unknown };
        const p = previewDeletion(online, a, token);
        if (p.blocked) throw new StoreError(403, p.blocked);
        if (p.proof === 'password') {
          const recent = (wrong.get(a.id) ?? []).filter((t) => Date.now() - t < 15 * 60 * 1000);
          if (recent.length >= 5) throw new StoreError(429, 'Too many tries. Wait 15 minutes, then try again.');
          // Counted before the check, so tries sent together do not slip past the limit.
          wrong.set(a.id, [...recent, Date.now()]);
          // 403, not 401: the session is good, and a 401 would sign the person out.
          if (!(await online.store.checkPassword(a, str(b.password, 300)))) throw new StoreError(403, 'That is not your password.');
          wrong.delete(a.id);
        } else if (!p.recent) throw new StoreError(403, 'Sign out and sign in again first, then delete your account within 15 minutes.');
        // The password check took a moment: the account may have gone or changed meanwhile.
        const still = online.store.session(token);
        if (!still || still.id !== a.id) throw new StoreError(401, 'Sign in first.');
        deleteAccount(online, still, 'by its owner');
        live.recheck();
        setSession(null);
        return [200, { deleted: true }];
      },
    ],
    [
      'POST',
      /^\/api\/accounts\/([A-Za-z0-9_-]{3,32})\/display$/,
      async ({ me, params, body }) => {
        online.setDisplay(need(me), params[0]!, str(((await body()) as { display?: unknown }).display, 40));
        return [200, { ok: true }];
      },
    ],

    // ── schools
    // ── what they see first
    [
      'GET',
      /^\/api\/home$/,
      ({ me, query }) => {
        const v = homeView(online, need(me), Number(query.get('tz') ?? 0));
        return [200, { ...v, classes: v.classes.map((c) => ({ ...c, live: live.status(c.id).live })) }];
      },
    ],
    ['GET', /^\/api\/school$/, ({ me }) => [200, online.schoolView(need(me))]],
    [
      'POST',
      /^\/api\/school\/join$/,
      async ({ me, body }) => {
        online.joinSchool(need(me), str(((await body()) as { code?: unknown }).code, 20));
        return [200, { ok: true, school: online.schoolOf(me!) }];
      },
    ],
    [
      'POST',
      /^\/api\/school\/members\/([A-Za-z0-9_-]{3,32})$/,
      async ({ me, params, body }) => {
        online.decideMember(need(me), params[0]!, ((await body()) as { approve?: unknown }).approve === true);
        return [200, { ok: true }];
      },
    ],
    ['GET', /^\/api\/admin\/schools$/, ({ me }) => (moderatorOnly(me), [200, online.pendingSchools()])],
    [
      'POST',
      /^\/api\/admin\/schools\/([A-Za-z0-9_-]{3,32})$/,
      async ({ me, params, body }) => {
        online.approveSchool(need(me), params[0]!, ((await body()) as { approved?: unknown }).approved !== false);
        return [200, { ok: true }];
      },
    ],

    // ── classes
    ['GET', /^\/api\/classes$/, ({ me }) => [200, online.myClasses(need(me)).map((c) => ({ ...c, live: live.status(c.id).live }))]],
    [
      'POST',
      /^\/api\/classes$/,
      async ({ me, body }) => [201, online.createClass(need(me), str(((await body()) as { name?: unknown }).name, 80))],
    ],
    [
      'POST',
      /^\/api\/classes\/join$/,
      async ({ me, body }) => [200, online.joinByCode(need(me), str(((await body()) as { code?: unknown }).code, 20))],
    ],
    ['GET', /^\/api\/classes\/(\d+)$/, ({ me, params }) => [200, { ...online.classView(need(me), id(params[0])), live: live.status(id(params[0])) }]],
    [
      'POST',
      /^\/api\/classes\/(\d+)\/settings$/,
      async ({ me, params, body }) => {
        const b = (await body()) as { agentEnabled?: unknown; agentDaily?: unknown };
        online.settings(need(me), id(params[0]), {
          ...(typeof b.agentEnabled === 'boolean' ? { agentEnabled: b.agentEnabled } : {}),
          ...(typeof b.agentDaily === 'number' ? { agentDaily: b.agentDaily } : {}),
        });
        return [200, { ok: true }];
      },
    ],
    ['POST', /^\/api\/classes\/(\d+)\/code$/, ({ me, params }) => [200, { code: online.newClassCode(need(me), id(params[0])) }]],
    ['DELETE', /^\/api\/classes\/(\d+)$/, ({ me, params }) => (online.archiveClass(need(me), id(params[0])), [204, null])],
    [
      'POST',
      /^\/api\/classes\/(\d+)\/invites$/,
      async ({ me, params, body }) => {
        online.invite(need(me), id(params[0]), str(((await body()) as { name?: unknown }).name, 40));
        return [201, { ok: true }];
      },
    ],
    ['POST', /^\/api\/classes\/(\d+)\/accept$/, ({ me, params }) => (online.accept(need(me), id(params[0])), [200, { ok: true }])],
    ['POST', /^\/api\/classes\/(\d+)\/decline$/, ({ me, params }) => (online.decline(need(me), id(params[0])), [200, { ok: true }])],
    [
      'POST',
      /^\/api\/classes\/(\d+)\/teachers$/,
      async ({ me, params, body }) => {
        online.addCoTeacher(need(me), id(params[0]), str(((await body()) as { name?: unknown }).name, 40));
        return [201, { ok: true }];
      },
    ],
    [
      'POST',
      /^\/api\/classes\/(\d+)\/students\/([A-Za-z0-9_-]{3,32})$/,
      async ({ me, params, body }) => {
        const action = ((await body()) as { action?: unknown }).action;
        if (action === 'delete') {
          deleteAccount(online, online.studentToDelete(need(me), id(params[0]), params[1]!), 'by their teacher');
          live.recheck();
          return [200, { ok: true }];
        }
        if (action !== 'remove' && action !== 'suspend' && action !== 'unsuspend') throw new StoreError(400, 'Remove, suspend, unsuspend or delete.');
        online.memberAction(need(me), id(params[0]), params[1]!, action);
        return [200, { ok: true }];
      },
    ],
    [
      'POST',
      /^\/api\/classes\/(\d+)\/seats$/,
      async ({ me, params, body }) => {
        const b = (await body()) as { count?: unknown; names?: unknown };
        const names = Array.isArray(b.names) ? b.names.map((n) => str(n, 40)) : [];
        return [201, await online.makeSeats(need(me), id(params[0]), Number(b.count ?? names.length) || 1, names)];
      },
    ],
    ['GET', /^\/api\/classes\/(\d+)\/gallery$/, ({ me, params }) => [200, online.gallery(need(me), id(params[0]))]],
    [
      'POST',
      /^\/api\/classes\/(\d+)\/gallery\/(\d+)$/,
      async ({ me, params, body }) => {
        online.hideInGallery(need(me), id(params[0]), id(params[1]), ((await body()) as { hidden?: unknown }).hidden === true);
        return [200, { ok: true }];
      },
    ],
    ['GET', /^\/api\/classes\/(\d+)\/activity$/, ({ me, params }) => [200, online.activity(need(me), id(params[0]))]],
    ['GET', /^\/api\/classes\/(\d+)\/agent-log$/, ({ me, params }) => [200, online.agentLog(need(me), id(params[0]))]],
    [
      'GET',
      /^\/api\/classes\/(\d+)\/live$/,
      ({ me, params }) => {
        if (!online.inClass(id(params[0]), need(me))) throw new StoreError(404, 'No such class.');
        return [200, live.status(id(params[0]))];
      },
    ],

    // ── projects (the .tsp file is the body, application/octet-stream)
    ['GET', /^\/api\/projects$/, ({ me }) => [200, online.myProjects(need(me))]],
    [
      'POST',
      /^\/api\/projects$/,
      async ({ me, raw }) => [201, online.saveProject(need(me), await raw(PROJECT_MAX_BYTES))],
    ],
    [
      'PUT',
      /^\/api\/projects\/(\d+)$/,
      async ({ me, params, raw }) => [200, online.saveProject(need(me), await raw(PROJECT_MAX_BYTES), id(params[0]))],
    ],
    [
      'GET',
      /^\/api\/projects\/(\d+)$/,
      ({ me, params, query }) => {
        const v = query.get('version');
        const p = online.openProject(me, id(params[0]), v ? Number(v) : undefined);
        return [200, new Bytes(p.data, 'application/octet-stream', `${p.name}.tsp`)];
      },
    ],
    ['GET', /^\/api\/projects\/(\d+)\/versions$/, ({ me, params }) => [200, online.versions(need(me), id(params[0]))]],
    ['DELETE', /^\/api\/projects\/(\d+)$/, ({ me, params }) => (online.deleteProject(need(me), id(params[0])), [204, null])],
    ['POST', /^\/api\/projects\/(\d+)\/copy$/, ({ me, params }) => [201, online.copyProject(need(me), id(params[0]))]],
    [
      'POST',
      /^\/api\/projects\/(\d+)\/share$/,
      async ({ me, params, body }) => {
        online.shareToClass(need(me), id(params[0]), Number(((await body()) as { classId?: unknown }).classId));
        return [200, { ok: true }];
      },
    ],

    // ── forum (reading is open to anyone; writing to 13+ students and educators)
    ['GET', /^\/api\/forum$/, ({ me }) => [200, online.categories(me)]],
    ['GET', /^\/api\/forum\/c\/([a-z]{1,20})$/, ({ me, params }) => [200, online.topics(me, params[0]!)]],
    [
      'POST',
      /^\/api\/forum\/c\/([a-z]{1,20})$/,
      async ({ me, params, body }) => {
        const b = (await body()) as { title?: unknown; body?: unknown; projectId?: unknown };
        return [201, online.newTopic(need(me), params[0]!, str(b.title, 200), str(b.body, 12_000), typeof b.projectId === 'number' ? b.projectId : undefined)];
      },
    ],
    ['GET', /^\/api\/forum\/t\/(\d+)$/, ({ me, params }) => [200, online.topic(me, id(params[0]))]],
    [
      'POST',
      /^\/api\/forum\/t\/(\d+)$/,
      async ({ me, params, body }) => [201, online.reply(need(me), id(params[0]), str(((await body()) as { body?: unknown }).body, 12_000))],
    ],
    [
      'POST',
      /^\/api\/forum\/posts\/(\d+)$/,
      async ({ me, params, body }) => {
        online.editPost(need(me), id(params[0]), str(((await body()) as { body?: unknown }).body, 12_000));
        return [200, { ok: true }];
      },
    ],
    [
      'POST',
      /^\/api\/forum\/reports$/,
      async ({ me, body }) => {
        const b = (await body()) as { kind?: unknown; id?: unknown; reason?: unknown };
        if (b.kind !== 'topic' && b.kind !== 'post') throw new StoreError(400, 'Report a topic or a post.');
        online.reportForum(need(me), b.kind, Number(b.id), str(b.reason, 1000));
        return [201, { ok: true }];
      },
    ],
    ['GET', /^\/api\/forum\/reports$/, ({ me }) => (moderatorOnly(me), [200, online.forumReports()])],
    [
      'POST',
      /^\/api\/forum\/moderation$/,
      async ({ me, body }) => {
        const b = (await body()) as { kind?: unknown; id?: unknown; hidden?: unknown };
        if (b.kind !== 'topic' && b.kind !== 'post') throw new StoreError(400, 'A topic or a post.');
        online.moderateForum(need(me), b.kind, Number(b.id), b.hidden !== false);
        return [200, { ok: true }];
      },
    ],

    // ── the code agent
    ['GET', /^\/api\/agent$/, async ({ me }) => {
      const a = need(me);
      client ??= claude();
      const c = await client;
      return [200, { ...online.agentAllowance(a), setUp: typeof c !== 'string', ...(typeof c === 'string' ? { why: c } : {}) }];
    }],
    [
      'POST',
      /^\/api\/agent$/,
      async ({ me, body }) => {
        const a = need(me);
        const allowance = online.agentAllowance(a);
        if (!allowance.allowed) throw new StoreError(403, allowance.why ?? 'The code agent is not available.');
        const req = checkRequest(await body());
        client ??= claude();
        const c = await client;
        if (typeof c === 'string') throw new StoreError(503, c);
        let reply;
        try {
          reply = await askAgent(c, req);
        } catch (e) {
          console.error('code agent', e instanceof Error ? e.message : e);
          throw new StoreError(502, 'The code agent could not answer just now. Try again in a minute.');
        }
        online.logAgent(a, allowance.classId, req.question, JSON.stringify({ text: reply.text, proposals: reply.proposals.map((p) => ({ kind: p.kind, summary: p.summary })) }), reply.usage);
        return [200, { text: reply.text, proposals: reply.proposals, left: allowance.left - 1 }];
      },
    ],
  ];
}

function moderatorOnly(me: Account | undefined): void {
  const a = need(me);
  if (a.role !== 'moderator' && a.role !== 'admin') throw new StoreError(403, 'Only the platform’s moderators can do that.');
}

/** The Tariro server: the parts library, Tariro Online, live classes, and the web build at /. */
export function createTariroServer(opts: ServerOptions & OnlineOptions): { server: Server; online: Online; live: Live } {
  const online = new Online(opts.store, undefined, pcbLibraries(opts.pcbLibraries));
  const live = new Live(online);
  const auth = opts.auth ?? { ...authFromEnv(), ...(mailerFromEnv() ? { mailer: mailerFromEnv()! } : {}) };
  const server = createPartsServer({ ...(auth.publicUrl ? { publicUrl: auth.publicUrl } : {}), ...opts, ...(passwordSignup(auth) ? {} : { openSignup: false }), online: true, routes: [...onlineRoutes(online, live, { ...opts, auth }), ...pcbRoutes(online.pcb), ...authRoutes(online, auth), ...(opts.routes ?? [])] });
  live.attach(server);
  server.on('close', () => live.close());
  return { server, online, live };
}
