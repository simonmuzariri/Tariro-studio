/**
 * The shared parts library's HTTP API (JSON). Members publish parts made in the Part Creator; every
 * version waits for a moderator to approve it before anyone else sees it; anyone can browse and
 * download approved parts. Moderators review, take parts down, look at reports and suspend accounts;
 * an admin also gives and takes the moderator role. Every review and moderation action is logged.
 *
 * Authentication: `Authorization: Bearer <token>` from POST /api/sessions. No cookies, so other sites
 * cannot act for a signed-in learner, and the API answers any origin (the app runs from app://,
 * localhost or a phone). Sign-ins are limited to 5 failures per name and address in 15 minutes.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { parseCustomPart, partProblems, publishManifest, publishStep, type CustomPart } from '@tariro-studio/core';
import { newer, StoreError, type Account, type Role, type Store, type VersionRow } from './store.js';

export const API_VERSION = 1;
/** The largest request (a part with imported models is a few MB of base64). */
export const MAX_BODY = 9 * 1024 * 1024;
const FAILS = 5;
const FAIL_WINDOW_MS = 15 * 60 * 1000;

export interface ServerOptions {
  store: Store;
  /** Anyone may create an account (true), or only an admin, with the CLI (false). */
  openSignup?: boolean;
  now?: () => number;
  /** Tariro Online runs here too (the web app shows its sign-in and dashboard). */
  online?: boolean;
  /** More routes (Tariro Online's), tried after the library's. */
  routes?: Route[];
  /** Where the web build is (packages/app/out/web): served at /, so the browser app and the API share one origin. */
  webRoot?: string;
}

export interface HandlerContext {
  req: IncomingMessage;
  params: string[];
  query: URLSearchParams;
  me: Account | undefined;
  token: string | undefined;
  /** The request's JSON body (at most MAX_BODY). */
  body: () => Promise<unknown>;
  /** The request's bytes, for project files (at most `limit`). */
  raw: (limit: number) => Promise<Uint8Array>;
}
/** A reply: a status and JSON, or bytes with their content type. */
export class Bytes {
  constructor(
    readonly data: Uint8Array,
    readonly type: string,
    readonly filename?: string,
  ) {}
}
export type Handler = (ctx: HandlerContext) => Promise<[number, unknown]> | [number, unknown];
export type Route = [string, RegExp, Handler];

export function createPartsServer(opts: ServerOptions): Server {
  const { store } = opts;
  const now = opts.now ?? Date.now;
  const fails = new Map<string, number[]>();

  const need = (me: Account | undefined): Account => {
    if (!me) throw new StoreError(401, 'Sign in first.');
    return me;
  };
  const moderator = (me: Account | undefined): Account => {
    const a = need(me);
    if (a.role !== 'moderator' && a.role !== 'admin') throw new StoreError(403, 'Only a moderator can do that.');
    return a;
  };
  const listing = (r: VersionRow & { owner?: string }) => ({
    id: r.part_id,
    version: r.version,
    status: r.status,
    name: r.name,
    category: r.category,
    pins: r.pins,
    behaviour: r.behaviour,
    bytes: r.bytes,
    checksum: r.checksum,
    submitted: r.submitted,
    reviewed: r.reviewed,
    notes: r.notes,
    ...(r.owner ? { owner: r.owner } : {}),
  });
  /** Can this account see this version (approved: everyone; otherwise its owner and moderators)? */
  const canSee = (me: Account | undefined, id: string, r: VersionRow) =>
    r.status === 'approved' || (!!me && (me.role !== 'member' || store.partOwner(id)?.id === me.id));

  const routes: Route[] = [
    ['GET', /^\/api\/health$/, () => [200, { ok: true, api: API_VERSION, signup: opts.openSignup !== false, online: !!opts.online }]],

    // ── accounts and sessions
    [
      'POST',
      /^\/api\/accounts$/,
      async ({ body }) => {
        if (opts.openSignup === false) throw new StoreError(403, 'This library does not take new accounts here. Ask its admin for one.');
        const b = (await body()) as { name?: unknown; password?: unknown };
        const a = await store.createAccount(String(b.name ?? ''), String(b.password ?? ''));
        store.log(a, 'signup', `account:${a.name}`);
        return [201, { name: a.name, role: a.role }];
      },
    ],
    [
      'POST',
      /^\/api\/sessions$/,
      async ({ req, body }) => {
        const b = (await body()) as { name?: unknown; password?: unknown };
        const name = String(b.name ?? '').toLowerCase();
        const key = `${name}|${req.socket.remoteAddress ?? ''}`;
        const recent = (fails.get(key) ?? []).filter((t) => now() - t < FAIL_WINDOW_MS);
        if (recent.length >= FAILS) throw new StoreError(429, 'Too many tries. Wait 15 minutes, then try again.');
        try {
          const s = await store.signIn(String(b.name ?? ''), String(b.password ?? ''));
          fails.delete(key);
          return [201, { token: s.token, name: s.account.name, role: s.account.role, expires: s.expires }];
        } catch (e) {
          if (e instanceof StoreError && e.status === 401) fails.set(key, [...recent, now()]);
          throw e;
        }
      },
    ],
    [
      'DELETE',
      /^\/api\/sessions$/,
      ({ token }) => {
        if (token) store.signOut(token);
        return [204, null];
      },
    ],
    ['GET', /^\/api\/me$/, ({ me }) => [200, { name: need(me).name, role: me!.role }]],
    ['GET', /^\/api\/me\/parts$/, ({ me }) => [200, store.mine(need(me)).map(listing)]],

    // ── parts
    [
      'GET',
      /^\/api\/parts$/,
      ({ query }) => [200, store.approved((query.get('q') ?? '').slice(0, 60), (query.get('category') ?? '').slice(0, 30)).map(listing)],
    ],
    [
      'GET',
      /^\/api\/parts\/([a-z0-9-]{1,40})$/,
      ({ params, me }) => {
        const id = params[0]!;
        const owner = store.partOwner(id);
        const versions = store.versionsOf(id).filter((r) => canSee(me, id, r));
        if (!owner || !versions.length) throw new StoreError(404, 'No such part in this library.');
        return [200, { id, owner: owner.name, versions: versions.map(listing) }];
      },
    ],
    [
      'GET',
      /^\/api\/parts\/([a-z0-9-]{1,40})\/(\d{1,4}\.\d{1,4}\.\d{1,4})$/,
      ({ params, me }) => {
        const [id, version] = params as [string, string];
        const r = store.version(id, version);
        if (!r || !canSee(me, id, r)) throw new StoreError(404, 'No such part version in this library.');
        return [200, JSON.parse(r.json)];
      },
    ],
    [
      'POST',
      /^\/api\/parts$/,
      async ({ me, body }) => {
        const a = need(me);
        const raw = (await body()) as { part?: unknown };
        const read = parseCustomPart(raw.part);
        if (!read.ok) throw new StoreError(400, read.message);
        const part = read.part;
        const errors = partProblems(part).filter((p) => p.severity === 'error');
        if (errors.length) throw new StoreError(400, errors[0]!.message);
        const owner = store.partOwner(part.id);
        if (owner && owner.id !== a.id) throw new StoreError(403, 'This part belongs to another account. Save it as a new part (Part Creator → Save as a copy) to publish your own.');
        const versions = owner ? store.versionsOf(part.id) : [];
        if (versions.some((v) => !newer(part.version, v.version))) throw new StoreError(409, `This library already has version ${versions[0]!.version} or newer of this part. Save a new version, then publish it.`);
        // What reviewers see is the part as submitted: its publish state says so.
        const submitted: CustomPart = publishStep({ ...part, publish: { state: 'private', ...(part.publish?.forkedFrom ? { forkedFrom: part.publish.forkedFrom } : {}) } }, 'submit');
        const m = publishManifest(submitted);
        if (!owner) store.addPart(a, part.id);
        store.addVersion({ part_id: part.id, version: part.version, status: 'submitted', json: JSON.stringify(submitted), name: part.name, category: part.category, checksum: m.checksum, bytes: m.bytes, pins: m.pins, behaviour: m.behaviour });
        store.log(a, 'submit', `part:${part.id}@${part.version}`);
        return [201, { id: part.id, version: part.version, status: 'submitted' }];
      },
    ],
    [
      'POST',
      /^\/api\/reports$/,
      async ({ me, body }) => {
        const a = need(me);
        const b = (await body()) as { id?: unknown; version?: unknown; reason?: unknown };
        const r = store.version(String(b.id ?? ''), String(b.version ?? ''));
        if (!r || r.status !== 'approved') throw new StoreError(404, 'No such part version in this library.');
        const reason = String(b.reason ?? '').trim().slice(0, 1000);
        if (!reason) throw new StoreError(400, 'Say what is wrong with it.');
        store.report(a, r.part_id, r.version, reason);
        return [201, { ok: true }];
      },
    ],

    // ── review and moderation (moderators)
    ['GET', /^\/api\/review$/, ({ me }) => (moderator(me), [200, store.queue().map(listing)])],
    [
      'POST',
      /^\/api\/review\/([a-z0-9-]{1,40})\/(\d{1,4}\.\d{1,4}\.\d{1,4})$/,
      async ({ me, params, body }) => {
        const mod = moderator(me);
        const [id, version] = params as [string, string];
        const r = store.version(id, version);
        if (!r || r.status !== 'submitted') throw new StoreError(404, 'That version is not waiting for review.');
        // A moderator does not approve their own parts (an admin may, on a one-person library).
        if (store.partOwner(id)?.id === mod.id && mod.role !== 'admin') throw new StoreError(403, 'Another moderator reviews your own parts.');
        const b = (await body()) as { action?: unknown; notes?: unknown };
        const action = b.action === 'approve' ? 'approve' : b.action === 'reject' ? 'reject' : undefined;
        if (!action) throw new StoreError(400, 'Approve or reject.');
        const notes = String(b.notes ?? '').trim().slice(0, 2000);
        if (action === 'reject' && !notes) throw new StoreError(400, 'Say why, so the maker can fix it.');
        const reviewed = publishStep(JSON.parse(r.json) as CustomPart, action, { reviewer: mod.name, ...(notes ? { notes } : {}) });
        store.setStatus(mod, id, version, action === 'approve' ? 'approved' : 'rejected', JSON.stringify(reviewed), notes || null);
        return [200, { id, version, status: action === 'approve' ? 'approved' : 'rejected' }];
      },
    ],
    ['GET', /^\/api\/reports$/, ({ me }) => (moderator(me), [200, store.openReports()])],
    ['GET', /^\/api\/audit$/, ({ me }) => (moderator(me), [200, store.auditLog()])],
    [
      'POST',
      /^\/api\/moderation\/parts\/([a-z0-9-]{1,40})\/(\d{1,4}\.\d{1,4}\.\d{1,4})$/,
      async ({ me, params, body }) => {
        const mod = moderator(me);
        const [id, version] = params as [string, string];
        const r = store.version(id, version);
        if (!r) throw new StoreError(404, 'No such part version in this library.');
        const b = (await body()) as { action?: unknown; reason?: unknown };
        const reason = String(b.reason ?? '').trim().slice(0, 1000);
        if (b.action === 'remove') {
          if (!reason) throw new StoreError(400, 'Say why it is taken down.');
          store.setStatus(mod, id, version, 'removed', r.json, reason);
          store.resolveReports(id, version);
          return [200, { id, version, status: 'removed' }];
        }
        if (b.action === 'restore' && r.status === 'removed') {
          store.setStatus(mod, id, version, 'approved', r.json, reason || null);
          return [200, { id, version, status: 'approved' }];
        }
        if (b.action === 'dismiss') {
          store.resolveReports(id, version);
          store.log(mod, 'dismiss-reports', `part:${id}@${version}`, reason || undefined);
          return [200, { id, version, status: r.status }];
        }
        throw new StoreError(400, 'Remove, restore or dismiss its reports.');
      },
    ],
    [
      'POST',
      /^\/api\/moderation\/accounts\/([A-Za-z0-9_-]{3,32})$/,
      async ({ me, params, body }) => {
        const mod = moderator(me);
        const b = (await body()) as { suspended?: unknown; role?: unknown };
        let a: Account | undefined;
        if (typeof b.suspended === 'boolean') a = store.setSuspended(mod, params[0]!, b.suspended);
        if (b.role === 'member' || b.role === 'moderator' || b.role === 'admin') a = store.setRole(mod, params[0]!, b.role as Role);
        if (!a) throw new StoreError(400, 'Nothing to change.');
        return [200, { name: a.name, role: a.role, suspended: a.suspended }];
      },
    ],
    ...(opts.routes ?? []),
  ];

  const send = (res: ServerResponse, status: number, data: unknown) => {
    if (data instanceof Bytes) {
      res.writeHead(status, {
        'Content-Type': data.type,
        'Content-Length': data.data.length,
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        ...(data.filename ? { 'Content-Disposition': `attachment; filename="${data.filename.replace(/[^\w .()-]/g, '_')}"` } : {}),
      });
      return void res.end(data.data);
    }
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(status === 204 ? undefined : JSON.stringify(data));
  };

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (req.method === 'OPTIONS') return send(res, 204, null);
      const auth = req.headers.authorization;
      const token = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : undefined;
      const me = store.session(token);
      for (const [method, path, handler] of routes) {
        const m = path.exec(url.pathname);
        if (!m || method !== req.method) continue;
        const body = async () => {
          if (!(req.headers['content-type'] ?? '').startsWith('application/json')) throw new StoreError(415, 'Send JSON.');
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const c of req) {
            size += (c as Buffer).length;
            if (size > MAX_BODY) throw new StoreError(413, 'That is too big for this library.');
            chunks.push(c as Buffer);
          }
          try {
            return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
          } catch {
            throw new StoreError(400, 'That is not JSON.');
          }
        };
        const raw = async (limit: number) => {
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const c of req) {
            size += (c as Buffer).length;
            if (size > limit) throw new StoreError(413, 'That is too big.');
            chunks.push(c as Buffer);
          }
          return new Uint8Array(Buffer.concat(chunks));
        };
        const [status, data] = await handler({ req, params: m.slice(1), query: url.searchParams, me, token, body, raw });
        return send(res, status, data);
      }
      if (opts.webRoot && req.method === 'GET' && !url.pathname.startsWith('/api/')) return serveStatic(opts.webRoot, url.pathname, res);
      send(res, 404, { error: 'Not found.' });
    } catch (e) {
      if (e instanceof StoreError) send(res, e.status, { error: e.message });
      else {
        console.error(e);
        send(res, 500, { error: 'The library had a problem. Try again.' });
      }
    }
  });
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.bin': 'application/octet-stream',
  '.txt': 'text/plain; charset=utf-8',
  '.whl': 'application/zip',
  '.zip': 'application/zip',
  '.tar': 'application/x-tar',
  '.data': 'application/octet-stream',
};

/** The web build, with index.html for any path that is not a file (the app routes itself). */
function serveStatic(root: string, pathname: string, res: ServerResponse): void {
  let rel: string;
  try {
    rel = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  } catch {
    rel = '';
  }
  let file = join(root, rel);
  if (!file.startsWith(normalize(root) + sep) && file !== normalize(root)) file = join(root, 'index.html');
  let st = (() => {
    try {
      return statSync(file);
    } catch {
      return undefined;
    }
  })();
  if (!st || st.isDirectory()) {
    file = join(root, 'index.html');
    st = statSync(file);
  }
  const html = file.endsWith('.html');
  res.writeHead(200, {
    'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': st.size,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': html ? 'no-cache' : 'public, max-age=3600',
    ...(html ? { 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Permissions-Policy': 'camera=(self), microphone=(self), display-capture=(self)' } : {}),
  });
  createReadStream(file).pipe(res);
}
