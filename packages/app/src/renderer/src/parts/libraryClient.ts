/**
 * The shared parts library (packages/parts-server), as the app talks to it: the address the learner
 * chose (Settings: none until they add one, so nothing leaves the device before that), the signed-in
 * session, and one function per thing the app does there. Requests go through the app's bridge
 * (`window.studio.library.request`): the main process on the desktop, the page itself on a phone.
 */
import { parseCustomPart, type CustomPart } from '@tariro-studio/core';

const ADDRESS_KEY = 'tariro.parts.server';
const SESSION_KEY = 'tariro.parts.session';

export interface Session {
  token: string;
  name: string;
  role: 'member' | 'moderator' | 'admin';
  expires: string;
}
export interface Listing {
  id: string;
  version: string;
  status: 'submitted' | 'approved' | 'rejected' | 'removed';
  name: string;
  category: string;
  pins: number;
  behaviour: string;
  bytes: number;
  submitted: string;
  reviewed: string | null;
  notes: string | null;
  owner?: string;
}

export class LibraryError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const read = <T>(key: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
};

/** The library's address, or '' (the shared library is off). */
export const libraryAddress = (): string => read<string>(ADDRESS_KEY) ?? '';
export function setLibraryAddress(address: string): void {
  const a = address.trim().replace(/\/+$/, '');
  if (a && !/^https?:\/\/[^\s/]+(\/\S*)?$/.test(a)) throw new LibraryError(0, 'Write the address as http://… or https://….');
  if (a !== libraryAddress()) localStorage.removeItem(SESSION_KEY);
  if (a) localStorage.setItem(ADDRESS_KEY, JSON.stringify(a));
  else localStorage.removeItem(ADDRESS_KEY);
}
/** The signed-in session while it lasts. */
export function currentSession(): Session | null {
  const s = read<Session>(SESSION_KEY);
  if (!s || new Date(s.expires).getTime() <= Date.now()) return null;
  return s;
}

async function call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const base = libraryAddress();
  if (!base) throw new LibraryError(0, 'Add the shared library’s address first.');
  const s = currentSession();
  const r = await window.studio.library.request(base, method, path, body === undefined ? null : JSON.stringify(body), s?.token ?? null);
  let data: unknown;
  try {
    data = r.body ? JSON.parse(r.body) : null;
  } catch {
    throw new LibraryError(r.status, 'That address answered, but not as a Tariro parts library.');
  }
  if (r.status === 401 && s) localStorage.removeItem(SESSION_KEY);
  if (r.status === 0 || r.status >= 400) throw new LibraryError(r.status, (data as { error?: string } | null)?.error ?? `The library answered ${r.status}.`);
  return data as T;
}

export async function checkLibrary(): Promise<{ ok: boolean; signup: boolean }> {
  let h: { ok?: boolean; api?: number; signup?: boolean } | null;
  try {
    h = await call<{ ok?: boolean; api?: number; signup?: boolean }>('GET', '/api/health');
  } catch (e) {
    // Something answers there, but it is not a parts library (a web page, another service).
    if (e instanceof LibraryError && e.status >= 300) throw new LibraryError(e.status, 'That address answered, but it is not a Tariro parts library. Check the address with whoever runs it.');
    throw e;
  }
  if (!h?.ok || h.api !== 1) throw new LibraryError(0, 'That address is not a Tariro parts library this app knows.');
  return { ok: true, signup: h.signup !== false };
}
export async function signUp(name: string, password: string): Promise<Session> {
  await call('POST', '/api/accounts', { name, password });
  return signIn(name, password);
}
export async function signIn(name: string, password: string): Promise<Session> {
  const s = await call<Session>('POST', '/api/sessions', { name, password });
  localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  return s;
}
export async function signOut(): Promise<void> {
  try {
    await call('DELETE', '/api/sessions');
  } finally {
    localStorage.removeItem(SESSION_KEY);
  }
}

export const browse = (q = '', category = '') => call<Listing[]>('GET', `/api/parts?q=${encodeURIComponent(q)}&category=${encodeURIComponent(category)}`);
export const mySubmissions = () => call<Listing[]>('GET', '/api/me/parts');
export async function download(id: string, version: string): Promise<CustomPart> {
  const raw = await call<unknown>('GET', `/api/parts/${id}/${version}`);
  const r = parseCustomPart(raw);
  if (!r.ok) throw new LibraryError(0, r.message);
  return r.part;
}
export const publish = (part: CustomPart) => call<{ id: string; version: string; status: string }>('POST', '/api/parts', { part });
export const report = (id: string, version: string, reason: string) => call('POST', '/api/reports', { id, version, reason });
export const reviewQueue = () => call<Listing[]>('GET', '/api/review');
export const review = (id: string, version: string, action: 'approve' | 'reject', notes: string) => call<{ status: string }>('POST', `/api/review/${id}/${version}`, { action, notes });
export const takeDown = (id: string, version: string, reason: string) => call<{ status: string }>('POST', `/api/moderation/parts/${id}/${version}`, { action: 'remove', reason });
export const openReports = () => call<Array<{ id: number; part_id: string; version: string; reason: string; reporter: string; created: string }>>('GET', '/api/reports');
