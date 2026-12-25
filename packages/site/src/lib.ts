import { useEffect, useSyncExternalStore } from 'react';

// ───────────────────────────── a small router (the server sends index.html for every site path)

const routeListeners = new Set<() => void>();
export function navigate(to: string): void {
  if (to === location.pathname + location.search + location.hash) return;
  history.pushState(null, '', to);
  for (const fn of routeListeners) fn();
  const hash = to.split('#')[1];
  if (hash) requestAnimationFrame(() => document.getElementById(hash)?.scrollIntoView());
  else window.scrollTo(0, 0);
}
window.addEventListener('popstate', () => {
  for (const fn of routeListeners) fn();
});
export function usePath(): string {
  return useSyncExternalStore(
    (fn) => {
      routeListeners.add(fn);
      return () => routeListeners.delete(fn);
    },
    () => location.pathname,
  );
}
/** What follows the ? in the address: a page that reads it is drawn again when it changes. */
export function useSearch(): string {
  return useSyncExternalStore(
    (fn) => {
      routeListeners.add(fn);
      return () => routeListeners.delete(fn);
    },
    () => location.search,
  );
}
/** Links inside the site go through the router; /app/, /downloads/ and others load normally. */
export function onLinkClick(e: React.MouseEvent<HTMLAnchorElement>): void {
  const href = e.currentTarget.getAttribute('href') ?? '';
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.currentTarget.target) return;
  if (!href.startsWith('/') || href.startsWith('/app') || href.startsWith('/downloads/') || href.startsWith('/api/')) return;
  e.preventDefault();
  navigate(href);
}
export function useTitle(title: string): void {
  useEffect(() => {
    document.title = title ? `${title} · Tariro Studio` : 'Tariro Studio';
  }, [title]);
}

// ───────────────────────────── accounts: the Tariro server's, shared with the app (same origin, same token)

export const TOKEN_KEY = 'tariro.online.token';
export interface Me {
  name: string;
  display: string;
  kind: 'member' | 'student' | 'educator' | 'school';
  band: 'child' | 'teen' | 'adult';
  seat: boolean;
  role: string;
  school: { name: string; status: string; approved: boolean } | null;
  email?: string | null;
}
/** The sign-in services, in the order their buttons are shown. */
export const SERVICES = { google: 'Google', facebook: 'Facebook', github: 'GitHub' } as const;
export type Service = keyof typeof SERVICES;
/** The ways this server lets people sign in besides a username (set up by whoever runs it). */
export interface Providers {
  google: boolean;
  github: boolean;
  facebook: boolean;
  email: boolean;
  /** False: from 13, people sign up only with one of the services above. */
  passwordSignup?: boolean;
  /** Can a forgotten password be reset with an emailed link? */
  reset: boolean;
}
interface AuthState {
  checked: boolean;
  /** Is a Tariro server behind this site (accounts work)? */
  online: boolean;
  me: Me | null;
  providers: Providers;
}
let auth: AuthState = { checked: false, online: false, me: null, providers: { google: false, github: false, facebook: false, email: true, reset: false } };
const authListeners = new Set<() => void>();
const setAuth = (s: Partial<AuthState>) => {
  auth = { ...auth, ...s };
  for (const fn of authListeners) fn();
};

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = localStorage.getItem(TOKEN_KEY);
  let r: Response;
  try {
    r = await fetch(path, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new ApiError(0, 'Tariro Studio cannot be reached. Check your connection and try again.');
  }
  const data = (await r.json().catch(() => ({}))) as { error?: string };
  if (!r.ok) throw new ApiError(r.status, data.error ?? `Something went wrong (${r.status}). Try again.`);
  return data as T;
}

/** Let this browser load Tariro Studio at /app/, which the server keeps for signed-in people. */
const allowApp = () => api('POST', '/api/app-session').then(() => undefined);
/** The page of Tariro Studio someone was sent here from (/account?return=/app/…), if any: only that. */
export function appReturn(): string | null {
  const r = new URLSearchParams(location.search).get('return');
  return r && /^\/app\/(\?[A-Za-z0-9_=&.-]*)?$/.test(r) ? r : null;
}
const OPENED = 'tariro.site.opened';
/** Go on to Tariro Studio. Throws when this browser came straight back, because it keeps no cookies. */
export async function openApp(to: string): Promise<void> {
  if (Date.now() - Number(sessionStorage.getItem(OPENED) ?? 0) < 5000) {
    sessionStorage.removeItem(OPENED);
    throw new ApiError(0, 'You are signed in, but this browser is blocking cookies, and Tariro Studio needs one to open. Allow cookies for this site, then try again.');
  }
  await allowApp();
  sessionStorage.setItem(OPENED, String(Date.now()));
  location.replace(to);
}

/** What deleting the account would take, from the server. */
export interface Deletion {
  blocked: string | null;
  proof: 'password' | 'recent-sign-in';
  recent: boolean;
  lines: string[];
  kept: string[];
}

export const account = {
  async check(): Promise<void> {
    if (auth.checked) return;
    try {
      const h = await api<{ online?: boolean }>('GET', '/api/health');
      if (!h.online) return setAuth({ checked: true, online: false });
    } catch {
      return setAuth({ checked: true, online: false });
    }
    setAuth({ online: true });
    await api<Providers>('GET', '/api/auth/providers').then(
      (providers) => setAuth({ providers }),
      () => undefined,
    );
    if (localStorage.getItem(TOKEN_KEY)) {
      try {
        setAuth({ me: await api<Me>('GET', '/api/whoami') });
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) localStorage.removeItem(TOKEN_KEY);
      }
    }
    setAuth({ checked: true });
  },
  async signIn(name: string, password: string): Promise<Me> {
    const s = await api<{ token: string }>('POST', '/api/sessions', { name, password });
    localStorage.setItem(TOKEN_KEY, s.token);
    await allowApp().catch(() => undefined);
    const me = await api<Me>('GET', '/api/whoami');
    setAuth({ me });
    return me;
  },
  async signUp(body: Record<string, unknown>): Promise<Me> {
    const s = await api<{ token: string; me: Me }>('POST', '/api/signup', body);
    localStorage.setItem(TOKEN_KEY, s.token);
    await allowApp().catch(() => undefined);
    setAuth({ me: s.me });
    return s.me;
  },
  /** A session from a sign-in service, a finished account or a reset: keep it and load who it is. */
  async keepToken(token: string): Promise<Me> {
    localStorage.setItem(TOKEN_KEY, token);
    await allowApp().catch(() => undefined);
    const me = await api<Me>('GET', '/api/whoami');
    setAuth({ me });
    return me;
  },
  /** The one-time code a sign-in service left in the address. */
  async exchange(code: string): Promise<Me> {
    const s = await api<{ token: string }>('POST', '/api/auth/exchange', { code });
    return account.keepToken(s.token);
  },
  /** Delete the account for good, once its password (or a recent sign-in) proves whose it is. */
  async remove(password: string): Promise<void> {
    await api('POST', '/api/account/delete', { password });
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem('tariro.online.projects');
    setAuth({ me: null });
  },
  async signOut(): Promise<void> {
    await api('DELETE', '/api/sessions').catch(() => undefined);
    localStorage.removeItem(TOKEN_KEY);
    setAuth({ me: null });
  },
};
export function useAccount(): AuthState {
  useEffect(() => {
    void account.check();
  }, []);
  return useSyncExternalStore(
    (fn) => {
      authListeners.add(fn);
      return () => authListeners.delete(fn);
    },
    () => auth,
  );
}

/** The same rules the server checks, so mistakes show before sending. */
export const NAME_RULE = /^[A-Za-z0-9_-]{3,32}$/;
export const PASSWORD_MIN = 10;
export const EMAIL_RULE = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
export function yearsSince(iso: string, now = new Date()): number {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age--;
  return age;
}

// ───────────────────────────── the cart (kept in this browser)

const CART_KEY = 'tariro.site.cart';
export type Cart = Record<string, number>;
const cartListeners = new Set<() => void>();
let cartCache: Cart | null = null;
function readCart(): Cart {
  if (cartCache) return cartCache;
  try {
    const c = JSON.parse(localStorage.getItem(CART_KEY) ?? '{}') as Cart;
    cartCache = Object.fromEntries(Object.entries(c).filter(([, n]) => Number.isInteger(n) && n > 0 && n <= 99));
  } catch {
    cartCache = {};
  }
  return cartCache;
}
export const cart = {
  get: readCart,
  set(id: string, qty: number): void {
    const next = { ...readCart() };
    const n = Math.max(0, Math.min(99, Math.round(qty)));
    if (n) next[id] = n;
    else delete next[id];
    cartCache = next;
    localStorage.setItem(CART_KEY, JSON.stringify(next));
    for (const fn of cartListeners) fn();
  },
  add(id: string, qty = 1): void {
    cart.set(id, (readCart()[id] ?? 0) + qty);
  },
  clear(): void {
    cartCache = {};
    localStorage.removeItem(CART_KEY);
    for (const fn of cartListeners) fn();
  },
};
export function useCart(): Cart {
  return useSyncExternalStore(
    (fn) => {
      cartListeners.add(fn);
      return () => cartListeners.delete(fn);
    },
    readCart,
  );
}

export const formatBytes = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
