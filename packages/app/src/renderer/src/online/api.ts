import { useSyncExternalStore } from 'react';

/**
 * Tariro Online, from the app. In a browser the page is served by a Tariro server, so the API is on
 * the same origin. The desktop app and the Android app reach a Tariro server at the address the
 * learner gives (asked for the first time they open Tariro Online): the desktop through its main
 * process, the phone directly. The address and the session token are kept in this device's storage;
 * nothing else is.
 */
export type Kind = 'member' | 'student' | 'educator' | 'school';
export interface Me {
  name: string;
  display: string;
  role: 'member' | 'moderator' | 'admin';
  kind: Kind;
  band: 'child' | 'teen' | 'adult';
  seat: boolean;
  school: { id: number; name: string; status: 'owner' | 'active' | 'pending'; approved: boolean } | null;
  email?: string | null;
}
export interface ClassSummary {
  id: number;
  name: string;
  role: 'teacher' | 'student';
  status: 'active' | 'invited';
  owner: string;
  students: number;
  live: boolean;
}
export interface ProjectSummary {
  id: number;
  name: string;
  /** The board it is for (projects saved before this was kept have none). */
  board?: string | null;
  updated: string;
  bytes: number;
}

/** The sign-in services, in the order their buttons are shown. */
export const SERVICES = { google: 'Google', facebook: 'Facebook', github: 'GitHub' } as const;
export type Service = keyof typeof SERVICES;
type Providers = Record<Service, boolean> & { reset: boolean } & { /** False: from 13, people sign up only with one of the services. */ passwordSignup?: boolean };

const TOKEN_KEY = 'tariro.online.token';
const SERVER_KEY = 'tariro.online.server';
/** Where the page runs: served by a Tariro server ('here'), or the desktop or phone app ('app'). */
const inApp = (): boolean =>
  !/^https?:$/.test(location.protocol) || !!(window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();
/** A class link (/?class=CODE) fills in the class code where it is asked for. */
export const linkClassCode = (() => {
  try {
    const c = new URLSearchParams(location.search).get('class');
    return c && /^[A-Za-z0-9]{6,12}$/.test(c) ? c.toUpperCase() : '';
  } catch {
    return '';
  }
})();

/**
 * Someone signed in or up just now, or came from the site's "Open your dashboard" (/app/?dashboard=1):
 * the app opens on their home page in Tariro Online, once.
 */
let arrived = ((): boolean => {
  try {
    const q = new URLSearchParams(location.search);
    if (!q.has('dashboard')) return false;
    q.delete('dashboard');
    history.replaceState(null, '', `${location.pathname}${q.size ? `?${q}` : ''}${location.hash}`);
    return true;
  } catch {
    return false;
  }
})();
export const takeArrived = (): boolean => {
  const was = arrived;
  arrived = false;
  return was;
};

interface State {
  /** undefined: not checked yet; false: Tariro Online is not offered here. */
  available: boolean | undefined;
  /** 'here': the page is served by the Tariro server; 'app': the desktop or phone app, with an address. */
  mode: 'here' | 'app' | null;
  /** In the app: the server's address ('' until the learner gives one). */
  server: string;
  /** In the app: did the server answer as Tariro Online (undefined while checking or before an address)? */
  reachable: boolean | undefined;
  me: Me | null;
  token: string | null;
  /** The ways this server lets people sign in besides a username. */
  providers: Providers;
  /** A sign-in with one of those services the app is waiting on (in the system browser), if any. */
  waiting: Service | null;
  /** In a browser: has the first check for a signed-in session finished? */
  checked: boolean;
  /** In a browser: there is a session, but the server did not answer when asked whose it is. */
  unanswered: boolean;
}
let state: State = { available: undefined, mode: null, server: '', reachable: undefined, me: null, token: null, providers: { google: false, github: false, facebook: false, reset: false }, waiting: null, checked: false, unanswered: false };
let pollTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const set = (s: Partial<State>) => {
  state = { ...state, ...s };
  for (const fn of listeners) fn();
};

export class OnlineError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** A call to the Tariro server's API: JSON in and out, or bytes. */
export async function api<T = unknown>(method: string, path: string, body?: unknown, opts: { bytes?: boolean } = {}): Promise<T> {
  if (state.mode === 'app') return appApi<T>(method, path, body, opts);
  const raw = body instanceof Uint8Array;
  let r: Response;
  try {
    r = await fetch(path, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}),
        ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      },
      ...(body !== undefined ? { body: raw ? (body as BodyInit) : JSON.stringify(body) } : {}),
    });
  } catch {
    throw new OnlineError(0, 'Tariro Online cannot be reached. Check the connection and try again.');
  }
  if (r.status === 401 && state.token && path !== '/api/sessions') signedOut();
  if (!r.ok) {
    const data = (await r.json().catch(() => ({}))) as { error?: string };
    throw new OnlineError(r.status, data.error ?? `Tariro Online answered ${r.status}.`);
  }
  if (r.status === 204) return undefined as T;
  if (opts.bytes) return new Uint8Array(await r.arrayBuffer()) as T;
  return (await r.json()) as T;
}

/** The same call from the desktop or phone app, to the server at the address the learner gave. */
async function appApi<T>(method: string, path: string, body: unknown, opts: { bytes?: boolean }): Promise<T> {
  if (!state.server) throw new OnlineError(0, 'Give the address of your Tariro server first.');
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new OnlineError(0, 'This device is not connected to a network.');
  const payload = body === undefined ? null : body instanceof Uint8Array ? body : JSON.stringify(body);
  const r = await window.studio.online.request(state.server, method as 'GET' | 'POST' | 'PUT' | 'DELETE', path, payload, state.token, !!opts.bytes);
  if (r.status === 0) throw new OnlineError(0, 'Tariro Online cannot be reached. Check the connection and the server address, and try again.');
  if (r.status === 401 && state.token && path !== '/api/sessions') signedOut();
  if (r.status < 200 || r.status >= 300) {
    let msg: string | undefined;
    try {
      msg = (JSON.parse(r.body ?? '{}') as { error?: string }).error;
    } catch {
      // not JSON
    }
    throw new OnlineError(r.status, msg ?? `Tariro Online answered ${r.status}.`);
  }
  if (r.status === 204) return undefined as T;
  if (opts.bytes) return (r.bytes ?? new Uint8Array()) as T;
  return JSON.parse(r.body ?? 'null') as T;
}

/** Write an address as the origin the app keeps: http(s)://host[:port], no path. */
export function normaliseServer(address: string): string {
  let a = address.trim().replace(/\/+$/, '');
  if (a && !/^[a-z]+:\/\//i.test(a)) a = `https://${a}`;
  let u: URL;
  try {
    u = new URL(a);
  } catch {
    throw new OnlineError(0, 'Write the server address like tariro.example.org or http://192.168.1.20:8787.');
  }
  if (!/^https?:$/.test(u.protocol)) throw new OnlineError(0, 'The address must start with http:// or https://.');
  return u.origin;
}

/** The live-class socket's address for a path on the Tariro server. */
export function socketUrl(path: string): string {
  if (state.mode === 'app') {
    const u = new URL(state.server);
    return `${u.protocol === 'https:' ? 'wss' : 'ws'}://${u.host}${path}`;
  }
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`;
}

function signedOut() {
  localStorage.removeItem(TOKEN_KEY);
  set({ me: null, token: null });
}

/** In a browser: let it load the app again next time (the server keeps the app for signed-in people). */
const keepApp = async () => {
  if (state.mode === 'here') await api('POST', '/api/app-session').catch(() => undefined);
};

export const online = {
  get: () => state,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /**
   * Where Tariro Online is: on this page's own server (a browser), or at the address the learner gave
   * (the desktop and phone apps, which always offer it). Then sign back in from storage.
   */
  async detect(): Promise<void> {
    if (state.available !== undefined) return;
    if (inApp()) {
      if (!window.studio?.online) return set({ available: false });
      const server = localStorage.getItem(SERVER_KEY) ?? '';
      set({ available: true, mode: 'app', server, token: server ? localStorage.getItem(TOKEN_KEY) : null });
      if (server) await online.check();
      return;
    }
    try {
      const r = await fetch('/api/health');
      const h = (await r.json()) as { online?: boolean };
      if (!h.online) return set({ available: false });
    } catch {
      return set({ available: false });
    }
    set({ available: true, mode: 'here', token: localStorage.getItem(TOKEN_KEY) });
    // Back from a sign-in service: a one-time code in the address, swapped once for the session.
    const code = new URLSearchParams(location.search).get('signin');
    if (code) {
      const q = new URLSearchParams(location.search);
      q.delete('signin');
      history.replaceState(null, '', `${location.pathname}${q.size ? `?${q}` : ''}${location.hash}`);
      await api<{ token: string }>('POST', '/api/auth/exchange', { code }).then(
        (r) => (localStorage.setItem(TOKEN_KEY, r.token), set({ token: r.token }), (arrived = true)),
        () => undefined,
      );
    }
    void online.loadProviders();
    if (state.token) await online.retry();
    set({ checked: true });
  },
  async loadProviders(): Promise<void> {
    const p = await api<Providers>('GET', '/api/auth/providers').catch(() => null);
    if (p) set({ providers: { google: !!p.google, github: !!p.github, facebook: !!p.facebook, reset: !!p.reset, passwordSignup: p.passwordSignup !== false } });
  },
  /**
   * Sign in with Google, Facebook or GitHub. In a browser the page goes there and comes back. The desktop and
   * phone apps open the system browser and wait for the server to have the session for their flow id.
   */
  async signInWith(provider: Service): Promise<void> {
    if (state.mode === 'here') {
      location.assign(`/api/auth/${provider}/start?return=${encodeURIComponent(location.pathname.startsWith('/app/') ? `/app/${location.search}` : '/app/')}`);
      return;
    }
    if (!state.server) throw new OnlineError(0, 'Give the address of your Tariro server first.');
    online.cancelWaiting();
    const flow = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');
    const url = `${state.server}/api/auth/${provider}/start?flow=${flow}`;
    const native = (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();
    // The desktop window hands new windows to the system browser; the phone's web view does the same with links that leave the app.
    if (native) {
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener';
      a.click();
    } else window.open(url, '_blank', 'noopener');
    set({ waiting: provider });
    const until = Date.now() + 10 * 60 * 1000;
    const poll = async () => {
      if (state.waiting !== provider) return;
      if (Date.now() > until) return set({ waiting: null });
      const r = await appApi<{ token?: string }>('POST', '/api/auth/poll', { flow }, {}).catch(() => ({}) as { token?: string });
      if (state.waiting !== provider) return;
      if (r.token) {
        localStorage.setItem(TOKEN_KEY, r.token);
        set({ token: r.token, waiting: null });
        await online.refresh().catch(() => undefined);
        return;
      }
      pollTimer = setTimeout(() => void poll(), 2000);
    };
    pollTimer = setTimeout(() => void poll(), 2000);
  },
  cancelWaiting(): void {
    clearTimeout(pollTimer);
    if (state.waiting) set({ waiting: null });
  },
  /** Ask for a link to choose a new password (accounts with an email; when the server can send one). */
  async forgot(email: string): Promise<void> {
    await api('POST', '/api/password/forgot', { email });
  },
  /** In the app: does the server at the address answer as Tariro Online? Signs back in if so. */
  async check(): Promise<boolean> {
    if (state.mode !== 'app' || !state.server) return false;
    set({ reachable: undefined });
    try {
      const h = await appApi<{ online?: boolean }>('GET', '/api/health', undefined, {});
      if (!h?.online) throw new OnlineError(0, 'That server is not a Tariro Online server.');
      set({ reachable: true });
      void online.loadProviders();
    } catch {
      set({ reachable: false });
      return false;
    }
    if (state.token) await online.refresh().catch(() => undefined);
    return true;
  },
  /** In the app: use the Tariro server at this address (signing out of a different one). */
  async setServer(address: string): Promise<void> {
    const server = normaliseServer(address);
    if (server !== state.server) {
      localStorage.removeItem(TOKEN_KEY);
      set({ me: null, token: null });
    }
    localStorage.setItem(SERVER_KEY, server);
    set({ server });
    if (!(await online.check())) throw new OnlineError(0, `${server} did not answer as a Tariro Online server. Check the address and that this device is on the network.`);
  },
  /** Ask again whose session this is (a 401 has already signed out). */
  async retry(): Promise<void> {
    await online.refresh().then(
      () => set({ unanswered: false }),
      () => set({ unanswered: !!state.token }),
    );
  },
  async refresh(): Promise<Me | null> {
    if (!state.token) return null;
    const me = await api<Me>('GET', '/api/whoami');
    set({ me });
    return me;
  },
  async signIn(name: string, password: string): Promise<Me> {
    const s = await api<{ token: string }>('POST', '/api/sessions', { name, password });
    localStorage.setItem(TOKEN_KEY, s.token);
    set({ token: s.token });
    await keepApp();
    arrived = true;
    return (await online.refresh())!;
  },
  async signUp(body: Record<string, unknown>): Promise<Me> {
    const s = await api<{ token: string; me: Me }>('POST', '/api/signup', body);
    localStorage.setItem(TOKEN_KEY, s.token);
    set({ token: s.token });
    await keepApp();
    arrived = true;
    set({ me: s.me });
    return s.me;
  },
  /** Delete the account for good, once its password (or a recent sign-in) proves whose it is. */
  async deleteAccount(password: string): Promise<void> {
    await api('POST', '/api/account/delete', { password });
    localStorage.removeItem(ONLINE_IDS);
    signedOut();
  },
  async signOut(): Promise<void> {
    await api('DELETE', '/api/sessions').catch(() => undefined);
    signedOut();
  },
};

export function useOnline(): State {
  return useSyncExternalStore(online.subscribe, online.get);
}

/** Which online project each open project is saved as (by the project's own id), for "Save online". */
const ONLINE_IDS = 'tariro.online.projects';
export const onlineIds = {
  get(projectId: string): number | undefined {
    const all = JSON.parse(localStorage.getItem(ONLINE_IDS) ?? '{}') as Record<string, number>;
    return all[projectId];
  },
  set(projectId: string, id: number): void {
    const all = JSON.parse(localStorage.getItem(ONLINE_IDS) ?? '{}') as Record<string, number>;
    all[projectId] = id;
    localStorage.setItem(ONLINE_IDS, JSON.stringify(all));
  },
};

export const when = (iso: string) => {
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)} h ago`;
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
  if (days <= 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  // "3 Dec", in the reader's own order; the year only when it is another one.
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
};
