/**
 * The shared parts library's HTTP API (JSON). Members publish parts made in the Part Creator; every
 * version waits for a moderator to approve it before anyone else sees it; anyone can browse and
 * download approved parts. Moderators review, take parts down, look at reports and suspend accounts;
 * an admin also gives and takes the moderator role. Every review and moderation action is logged.
 *
 * Authentication: `Authorization: Bearer <token>` from POST /api/sessions. The API reads no cookies, so
 * other sites cannot act for a signed-in learner, and the API answers any origin (the app runs from app://,
 * localhost or a phone). One cookie exists, for one job: with a site, the web app's page and files are
 * served only to a signed-in browser, and a page load cannot carry a header. Sign-ins are limited to 5 failures per name and address in 15 minutes.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createReadStream, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { extname, join, normalize, sep } from 'node:path';
import { parseCustomPart, partProblems, publishManifest, publishStep, type CustomPart } from '@tariro-studio/core';
import { newer, SESSION_MS, StoreError, type Account, type Role, type Store, type VersionRow } from './store.js';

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
  /**
   * Where the web build of the app is (packages/app/out/web). With a site it is served at /app/;
   * without one, at /. Either way the browser app and the API share one origin.
   */
  webRoot?: string;
  /**
   * The public website (packages/site/dist), served at /. With it, the web app is only for people who
   * are signed in: anyone else is sent to the site's sign-in page.
   */
  siteRoot?: string;
  /** A folder of installers (AppImage, .deb, Windows zip, APK), served at /downloads/ and listed at /api/downloads. */
  downloadsRoot?: string;
  /** The address people use for this server (https: the session cookie is then only sent over HTTPS). */
  publicUrl?: string;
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
  /** Let this browser load the web app with this session (null: no longer). */
  setSession: (token: string | null) => void;
}
/** A reply: a status and JSON, or bytes with their content type. */
export class Bytes {
  constructor(
    readonly data: Uint8Array,
    readonly type: string,
    readonly filename?: string,
  ) {}
}
/** A route's answer that sends the browser elsewhere (sign-in with Google, GitHub or Facebook). */
export class Redirect {
  constructor(readonly location: string) {}
}
/** A route's answer that is a small HTML page of its own (the end of a sign-in from the app). */
export class Html {
  constructor(readonly html: string) {}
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
    ['GET', /^\/api\/downloads$/, () => [200, opts.downloadsRoot ? listDownloads(opts.downloadsRoot) : []]],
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
      ({ token, setSession }) => {
        if (token) store.signOut(token);
        setSession(null);
        return [204, null];
      },
    ],
    // A signed-in page asks for this before it opens the web app at /app/.
    [
      'POST',
      /^\/api\/app-session$/,
      ({ me, token, setSession }) => {
        need(me);
        setSession(token!);
        return [200, { ok: true }];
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
    if (data instanceof Redirect) {
      res.writeHead(302, { Location: data.location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      return void res.end();
    }
    if (data instanceof Html) {
      res.writeHead(status, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      });
      return void res.end(data.html);
    }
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
        const setSession = (t: string | null) => void res.setHeader('Set-Cookie', sessionCookie(t, opts.publicUrl?.startsWith('https:') || String(req.headers['x-forwarded-proto'] ?? '').startsWith('https')));
        const [status, data] = await handler({ req, params: m.slice(1), query: url.searchParams, me, token, body, raw, setSession });
        return send(res, status, data);
      }
      if ((req.method === 'GET' || req.method === 'HEAD') && !url.pathname.startsWith('/api/')) {
        if (opts.downloadsRoot && url.pathname.startsWith('/downloads/')) return serveDownload(opts.downloadsRoot, url.pathname.slice('/downloads/'.length), req, res);
        if (opts.siteRoot) {
          // The app's page lives at /app/ (with files it loads relative to the page, such as Blockly's
          // sounds, beside it); its own files (/assets/, /models/, /pyodide/…) keep their paths, and
          // the site's are under /site-assets/, so the two never share a file name.
          if (url.pathname === '/app') return redirect(res, `/app/${url.search}`);
          if (!opts.webRoot) return serveStatic([opts.siteRoot], url.pathname, res);
          const inApp = url.pathname.startsWith('/app/');
          // Tariro Studio is only for people who are signed in: its page sends anyone else to sign in
          // and back, and none of its files is served to them.
          if (!store.session(cookieOf(req, SESSION_COOKIE))) {
            if (url.pathname === '/app/') {
              res.writeHead(302, { Location: `/account?return=${encodeURIComponent(`/app/${url.search}`)}`, 'Cache-Control': 'no-store' });
              return void res.end();
            }
            if (inApp || (!fileIn(opts.siteRoot, url.pathname) && fileIn(opts.webRoot, url.pathname))) return send(res, 401, { error: 'Sign in to use Tariro Studio.' });
            return serveStatic([opts.siteRoot], url.pathname, res);
          }
          if (inApp) return serveStatic([opts.webRoot], url.pathname.slice('/app'.length), res, true);
          return serveStatic([opts.siteRoot, opts.webRoot], url.pathname, res, !fileIn(opts.siteRoot, url.pathname));
        }
        if (opts.webRoot) return serveStatic([opts.webRoot], url.pathname, res);
      }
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
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.webm': 'video/webm',
  '.woff': 'font/woff',
  '.xml': 'application/xml',
};

const SESSION_COOKIE = 'tariro_session';
function sessionCookie(token: string | null, secure: boolean): string {
  return `${SESSION_COOKIE}=${token ?? ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? SESSION_MS / 1000 : 0}${secure ? '; Secure' : ''}`;
}
function cookieOf(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim() || undefined;
  }
  return undefined;
}

/** The file a path names inside `root`, if there is one. Never anything outside it. */
function fileIn(root: string, pathname: string): { file: string; size: number } | undefined {
  try {
    const file = join(root, normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, ''));
    if (!file.startsWith(normalize(root) + sep)) return undefined;
    const st = statSync(file);
    return st.isFile() ? { file, size: st.size } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Static files: the first of `roots` that has the file serves it. A path with no file gets the first
 * root's index.html (the page routes itself). Nothing outside the roots is ever served. Files only for
 * signed-in people are not kept by shared caches.
 */
function serveStatic(roots: string[], pathname: string, res: ServerResponse, signedInOnly = false): void {
  let found: ReturnType<typeof fileIn>;
  for (const root of roots) if ((found = fileIn(root, pathname))) break;
  const index = join(roots[0]!, 'index.html');
  const { file, size } = found ?? { file: index, size: statSync(index).size };
  const html = file.endsWith('.html');
  res.writeHead(200, {
    'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': size,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': html ? (signedInOnly ? 'no-store' : 'no-cache') : `${signedInOnly ? 'private' : 'public'}, max-age=3600`,
    ...(html ? { 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Permissions-Policy': 'camera=(self), microphone=(self), display-capture=(self)' } : {}),
  });
  createReadStream(file).pipe(res);
}

function redirect(res: ServerResponse, to: string): void {
  res.writeHead(301, { Location: to });
  res.end();
}

/** Installers people may download: files directly in the folder (links followed), with a known kind. */
const DOWNLOAD_KINDS: Array<[RegExp, string, string]> = [
  [/\.AppImage$/i, 'linux-appimage', 'application/vnd.appimage'],
  [/\.deb$/i, 'linux-deb', 'application/vnd.debian.binary-package'],
  [/\.zip$/i, 'windows-zip', 'application/zip'],
  [/\.exe$/i, 'windows-exe', 'application/vnd.microsoft.portable-executable'],
  [/\.apk$/i, 'android-apk', 'application/vnd.android.package-archive'],
];
const checksums = new Map<string, { mtime: number; size: number; sha256: string }>();
function sha256Of(path: string, size: number, mtime: number): string | null {
  const known = checksums.get(path);
  if (known && known.mtime === mtime && known.size === size) return known.sha256;
  // Worked out in the background the first time (an AppImage is a few hundred MB); listed once known.
  if (!known || known.mtime !== mtime) {
    checksums.set(path, { mtime, size, sha256: '' });
    const h = createHash('sha256');
    createReadStream(path)
      .on('data', (c) => h.update(c))
      .on('end', () => checksums.set(path, { mtime, size, sha256: h.digest('hex') }))
      .on('error', () => checksums.delete(path));
  }
  return checksums.get(path)?.sha256 || null;
}
export function listDownloads(root: string): Array<{ file: string; kind: string; bytes: number; modified: string; sha256: string | null }> {
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return [];
  }
  const out = [];
  for (const file of names.sort()) {
    const kind = DOWNLOAD_KINDS.find(([re]) => re.test(file));
    if (!kind || file.startsWith('.')) continue;
    try {
      const st = statSync(join(root, file));
      if (!st.isFile()) continue;
      out.push({ file, kind: kind[1], bytes: st.size, modified: st.mtime.toISOString(), sha256: sha256Of(join(root, file), st.size, st.mtimeMs) });
    } catch {
      // A broken link is not listed.
    }
  }
  return out;
}

function serveDownload(root: string, name: string, req: IncomingMessage, res: ServerResponse): void {
  let file: string;
  try {
    file = decodeURIComponent(name);
  } catch {
    file = '';
  }
  const kind = DOWNLOAD_KINDS.find(([re]) => re.test(file));
  // Only a plain file name from the folder: no paths.
  if (!kind || !file || file.includes('/') || file.includes('\\') || file.startsWith('.')) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return void res.end('Not found.');
  }
  const path = join(root, file);
  let st;
  try {
    st = statSync(path);
  } catch {
    st = undefined;
  }
  if (!st?.isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return void res.end('Not found.');
  }
  const headers = { 'Content-Type': kind[2], 'Content-Disposition': `attachment; filename="${file.replace(/[^\w .()-]/g, '_')}"`, 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=3600' };
  // A resumed download asks for the rest of the file.
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
  if (range) {
    const start = Number(range[1]);
    const end = range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
    if (start > end || start >= st.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
      return void res.end();
    }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') return void res.end();
    return void createReadStream(path, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'Content-Length': st.size });
  if (req.method === 'HEAD') return void res.end();
  createReadStream(path).pipe(res);
}
