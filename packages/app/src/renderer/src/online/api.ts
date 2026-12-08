import { useSyncExternalStore } from 'react';

/**
 * Tariro Online, from the app: present only when the web app is served by a Tariro server (the API
 * is on the same origin). The desktop app and the Android app never show it. The session token is
 * kept in this browser's storage; nothing else is.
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
  updated: string;
  bytes: number;
}

const TOKEN_KEY = 'tariro.online.token';
/** A class link (/?class=CODE) fills in the class code where it is asked for. */
export const linkClassCode = (() => {
  try {
    const c = new URLSearchParams(location.search).get('class');
    return c && /^[A-Za-z0-9]{6,12}$/.test(c) ? c.toUpperCase() : '';
  } catch {
    return '';
  }
})();

interface State {
  /** undefined: not checked yet; false: not served by a Tariro server. */
  available: boolean | undefined;
  me: Me | null;
  token: string | null;
}
let state: State = { available: undefined, me: null, token: null };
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

function signedOut() {
  localStorage.removeItem(TOKEN_KEY);
  set({ me: null, token: null });
}

export const online = {
  get: () => state,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Is this page served by a Tariro server with Tariro Online? Then sign back in from storage. */
  async detect(): Promise<void> {
    if (state.available !== undefined) return;
    // Electron (app://) and Capacitor (a phone) are never Tariro Online.
    if (!/^https?:$/.test(location.protocol) || (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()) return set({ available: false });
    try {
      const r = await fetch('/api/health');
      const h = (await r.json()) as { online?: boolean };
      if (!h.online) return set({ available: false });
    } catch {
      return set({ available: false });
    }
    const token = localStorage.getItem(TOKEN_KEY);
    set({ available: true, token });
    if (token) await online.refresh().catch(() => undefined);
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
    return (await online.refresh())!;
  },
  async signUp(body: Record<string, unknown>): Promise<Me> {
    const s = await api<{ token: string; me: Me }>('POST', '/api/signup', body);
    localStorage.setItem(TOKEN_KEY, s.token);
    set({ token: s.token, me: s.me });
    return s.me;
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
  return d.toLocaleDateString();
};
