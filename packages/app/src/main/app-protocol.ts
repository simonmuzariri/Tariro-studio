import { net, protocol } from 'electron';
import { join, normalize, relative, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The renderer is served from app://studio/… — no localhost HTTP server (IDE_DESIGN.md §3). */
export const APP_SCHEME = 'app';
export const APP_HOST = 'studio';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

/** Must run before app 'ready'. */
export function registerAppSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  ]);
}

/** Resolve a request path inside rootDir, refusing anything that escapes it. Exported for tests. */
export function resolveInside(rootDir: string, requestPath: string): string | null {
  const decoded = decodeURIComponent(requestPath);
  const rel = normalize(decoded === '/' || decoded === '' ? 'index.html' : decoded.replace(/^\/+/, ''));
  const full = join(rootDir, rel);
  const back = relative(rootDir, full);
  if (back.startsWith('..') || isAbsolute(back)) return null;
  return full;
}

/**
 * The page's content security policy keeps it to its own origin. The one exception is the Tariro
 * Online server the learner chose: its live-class socket (ws/wss) and nothing else is added to
 * connect-src when index.html is served. Exported for tests.
 */
export function widenConnectSrc(html: string, onlineOrigin: string | null): string {
  if (!onlineOrigin) return html;
  const u = new URL(onlineOrigin);
  if (!/^https?:$/.test(u.protocol)) return html;
  const ws = `${u.protocol === 'https:' ? 'wss' : 'ws'}://${u.host}`;
  return html.replace("connect-src 'self' blob:", `connect-src 'self' blob: ${ws}`);
}

/** Must run after app 'ready'. `onlineOrigin` gives the chosen Tariro Online server, if any. */
export function serveRendererFrom(rootDir: string, onlineOrigin: () => string | null = () => null): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.host !== APP_HOST) return new Response('Not found', { status: 404 });
    const file = resolveInside(rootDir, url.pathname);
    if (!file) return new Response('Forbidden', { status: 403 });
    const r = await net.fetch(pathToFileURL(file).toString());
    if (!file.endsWith('index.html') || !r.ok) return r;
    return new Response(widenConnectSrc(await r.text(), onlineOrigin()), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  });
}
