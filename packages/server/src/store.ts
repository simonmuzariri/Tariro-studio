/**
 * The shared parts library's storage: one SQLite file (Node's built-in `node:sqlite`, no other
 * dependency). Accounts with scrypt password hashes, sessions kept only as SHA-256 hashes of their
 * tokens, parts and their versions with a review status, reports from members, and an audit log of
 * every review and moderation action.
 */
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';

export type Role = 'member' | 'moderator' | 'admin';
export type VersionStatus = 'submitted' | 'approved' | 'rejected' | 'removed';

export interface Account {
  id: number;
  name: string;
  role: Role;
  suspended: boolean;
  created: string;
}

const scrypt = (password: string, salt: Buffer, keylen: number, opts: ScryptOptions) =>
  new Promise<Buffer>((ok, fail) => scryptCb(password, salt, keylen, opts, (e, key) => (e ? fail(e) : ok(key))));

/** scrypt with a random 16-byte salt: N = 2^15, r = 8, p = 1, 64-byte key (about 32 MB and 0.1 s a check). */
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, n, r, p, salt, key] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !key) return false;
  const want = Buffer.from(key, 'base64');
  const got = await scrypt(password, Buffer.from(salt, 'base64'), want.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 });
  return got.length === want.length && timingSafeEqual(got, want);
}
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export const NAME_RULE = /^[a-z0-9_-]{3,32}$/i;
/** An email address as accounts keep it: lower case, one @, a dot in the domain, no spaces. */
export const EMAIL_RULE = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
export const normaliseEmail = (e: string): string => e.trim().toLowerCase();
/** How someone signs in besides a username: an email and password, or one of the sign-in services. */
export type Provider = 'email' | 'google' | 'github' | 'facebook';
export type ServiceName = Exclude<Provider, 'email'>;
/** The sign-in services' names, as people know them. */
export const SERVICES: Record<ServiceName, string> = { google: 'Google', github: 'GitHub', facebook: 'Facebook' };
/** A password-reset link lasts an hour. */
export const RESET_MS = 60 * 60 * 1000;
/** Accounts made by Google, GitHub or Facebook sign-in have no password: this hash never matches one. */
const NO_PASSWORD = '!';
export const PASSWORD_MIN = 10;
/** A session lasts 30 days. */
export const SESSION_MS = 30 * 24 * 3600 * 1000;

export class Store {
  readonly db: DatabaseSync;

  constructor(file = ':memory:', private readonly now: () => Date = () => new Date()) {
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS accounts (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member', suspended INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        created TEXT NOT NULL, expires TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS parts (
        id TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES accounts(id), created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS versions (
        part_id TEXT NOT NULL REFERENCES parts(id), version TEXT NOT NULL, status TEXT NOT NULL,
        json TEXT NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL, checksum TEXT NOT NULL, bytes INTEGER NOT NULL,
        pins INTEGER NOT NULL, behaviour TEXT NOT NULL, submitted TEXT NOT NULL, reviewed TEXT, reviewer_id INTEGER, notes TEXT,
        PRIMARY KEY (part_id, version));
      CREATE TABLE IF NOT EXISTS reports (
        id INTEGER PRIMARY KEY, part_id TEXT NOT NULL, version TEXT NOT NULL, reporter_id INTEGER NOT NULL,
        reason TEXT NOT NULL, created TEXT NOT NULL, resolved INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS identities (
        provider TEXT NOT NULL, subject TEXT NOT NULL, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        email TEXT, created TEXT NOT NULL, PRIMARY KEY (provider, subject));
      CREATE INDEX IF NOT EXISTS identities_email ON identities(email);
      CREATE TABLE IF NOT EXISTS password_resets (
        token_hash TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        expires TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS audit (
        id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor_id INTEGER, action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT);
    `);
  }

  close(): void {
    this.db.close();
  }

  private iso = () => this.now().toISOString();

  // ── accounts and sessions

  /** A new account. `password` null: it signs in only through Google, GitHub or Facebook. */
  async createAccount(name: string, password: string | null, role: Role = 'member'): Promise<Account> {
    if (!NAME_RULE.test(name)) throw new StoreError(400, 'A name is 3 to 32 letters, digits, - or _.');
    if (password !== null && (password.length < PASSWORD_MIN || password.length > 200)) throw new StoreError(400, `A password is at least ${PASSWORD_MIN} characters.`);
    if (this.accountByName(name)) throw new StoreError(409, 'That name is taken.');
    const hash = password === null ? NO_PASSWORD : await hashPassword(password);
    this.db.prepare('INSERT INTO accounts (name, hash, role, created) VALUES (?, ?, ?, ?)').run(name, hash, role, this.iso());
    return this.accountByName(name)!;
  }

  accountByName(name: string): Account | undefined {
    const r = this.db.prepare('SELECT id, name, role, suspended, created FROM accounts WHERE name = ?').get(name) as { id: number; name: string; role: Role; suspended: number; created: string } | undefined;
    return r && { ...r, suspended: !!r.suspended };
  }
  private accountById(id: number): Account | undefined {
    const r = this.db.prepare('SELECT id, name, role, suspended, created FROM accounts WHERE id = ?').get(id) as { id: number; name: string; role: Role; suspended: number; created: string } | undefined;
    return r && { ...r, suspended: !!r.suspended };
  }

  /** Sign in with a username, or an email address the account added, and the password: a new session token (shown once; only its hash is kept). */
  async signIn(nameOrEmail: string, password: string): Promise<{ token: string; account: Account; expires: string }> {
    const byEmail = nameOrEmail.includes('@');
    const row = (
      byEmail
        ? this.db.prepare("SELECT a.id, a.hash FROM identities i JOIN accounts a ON a.id = i.account_id WHERE i.provider = 'email' AND i.subject = ?").get(normaliseEmail(nameOrEmail))
        : this.db.prepare('SELECT id, hash FROM accounts WHERE name = ?').get(nameOrEmail)
    ) as { id: number; hash: string } | undefined;
    // Without an account the check still runs on a made-up hash, so a wrong name takes as long as a wrong password.
    const ok = await verifyPassword(password, row?.hash ?? 'scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAA');
    if (!row || !ok) throw new StoreError(401, byEmail ? 'That email and password do not match.' : 'That name and password do not match.');
    return this.newSession(row.id);
  }

  /** A session for an account whose owner proved who they are another way (Google, GitHub, Facebook). */
  newSession(accountId: number): { token: string; account: Account; expires: string } {
    const account = this.accountById(accountId);
    if (!account) throw new StoreError(404, 'No such account.');
    if (account.suspended) throw new StoreError(403, 'This account is suspended. Ask a moderator.');
    const token = randomBytes(32).toString('base64url');
    const expires = new Date(this.now().getTime() + SESSION_MS).toISOString();
    this.db.prepare('INSERT INTO sessions (token_hash, account_id, created, expires) VALUES (?, ?, ?, ?)').run(sha256(token), accountId, this.iso(), expires);
    return { token, account, expires };
  }

  // ── other ways to sign in: an email address, Google, GitHub, Facebook

  /** Which account signs in this way (`subject`: the email for 'email', the provider's user id otherwise). */
  identity(provider: Provider, subject: string): Account | undefined {
    const r = this.db.prepare('SELECT account_id FROM identities WHERE provider = ? AND subject = ?').get(provider, provider === 'email' ? normaliseEmail(subject) : subject) as { account_id: number } | undefined;
    return r ? this.accountById(r.account_id) : undefined;
  }
  /** Is this email already used by any account, whichever way it signs in? */
  emailInUse(email: string): Provider | undefined {
    const r = this.db.prepare('SELECT provider FROM identities WHERE email = ? LIMIT 1').get(normaliseEmail(email)) as { provider: Provider } | undefined;
    return r?.provider;
  }
  addIdentity(account: Account, provider: Provider, subject: string, email: string | null): void {
    const e = email ? normaliseEmail(email) : null;
    if (provider === 'email' && (!e || !EMAIL_RULE.test(e))) throw new StoreError(400, 'Check the email address.');
    try {
      this.db.prepare('INSERT INTO identities (provider, subject, account_id, email, created) VALUES (?, ?, ?, ?, ?)').run(provider, provider === 'email' ? e : subject, account.id, e, this.iso());
    } catch {
      throw new StoreError(409, provider === 'email' ? 'An account already uses that email.' : 'That sign-in is already linked to an account.');
    }
  }
  /** The email address an account signs in with, if it added one. */
  emailOf(account: Account): string | null {
    const r = this.db.prepare("SELECT email FROM identities WHERE account_id = ? AND email IS NOT NULL ORDER BY provider = 'email' DESC LIMIT 1").get(account.id) as { email: string } | undefined;
    return r?.email ?? null;
  }

  /** A password-reset link's token for the account with this email and password sign-in, or nothing (the caller says the same either way). */
  startReset(email: string): { token: string; account: Account; email: string } | undefined {
    const e = normaliseEmail(email);
    const a = this.identity('email', e);
    if (!a || a.suspended) return undefined;
    const token = randomBytes(32).toString('base64url');
    this.db.prepare('DELETE FROM password_resets WHERE account_id = ? OR expires <= ?').run(a.id, this.iso());
    this.db.prepare('INSERT INTO password_resets (token_hash, account_id, expires) VALUES (?, ?, ?)').run(sha256(token), a.id, new Date(this.now().getTime() + RESET_MS).toISOString());
    this.log(a, 'reset-requested', `account:${a.name}`);
    return { token, account: a, email: e };
  }
  /** Set a new password with a reset link's token (once, within the hour): every other session ends. */
  async finishReset(token: string, password: string): Promise<Account> {
    const r = this.db.prepare('SELECT account_id, expires FROM password_resets WHERE token_hash = ?').get(sha256(token)) as { account_id: number; expires: string } | undefined;
    if (!r || r.expires <= this.iso()) throw new StoreError(400, 'This link has expired or was already used. Ask for a new one.');
    if (password.length < PASSWORD_MIN || password.length > 200) throw new StoreError(400, `A password is at least ${PASSWORD_MIN} characters.`);
    this.db.prepare('DELETE FROM password_resets WHERE account_id = ?').run(r.account_id);
    this.db.prepare('UPDATE accounts SET hash = ? WHERE id = ?').run(await hashPassword(password), r.account_id);
    this.db.prepare('DELETE FROM sessions WHERE account_id = ?').run(r.account_id);
    const a = this.accountById(r.account_id)!;
    this.log(a, 'reset-done', `account:${a.name}`);
    return a;
  }

  /** The account a session token belongs to, while the session lasts and the account is not suspended. */
  session(token: string | undefined): Account | undefined {
    if (!token) return undefined;
    const r = this.db.prepare('SELECT account_id, expires FROM sessions WHERE token_hash = ?').get(sha256(token)) as { account_id: number; expires: string } | undefined;
    if (!r) return undefined;
    if (r.expires <= this.iso()) {
      this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
      return undefined;
    }
    const a = this.accountById(r.account_id);
    return a && !a.suspended ? a : undefined;
  }

  /** When a session began (milliseconds), while there is one. */
  sessionStarted(token: string): number | undefined {
    const r = this.db.prepare('SELECT created FROM sessions WHERE token_hash = ?').get(sha256(token)) as { created: string } | undefined;
    return r && Date.parse(r.created);
  }
  /** Does this account have a password (not only Google, GitHub or Facebook)? */
  hasPassword(a: Account): boolean {
    return this.hashOf(a) !== NO_PASSWORD;
  }
  async checkPassword(a: Account, password: string): Promise<boolean> {
    return verifyPassword(password, this.hashOf(a));
  }
  private hashOf(a: Account): string {
    return (this.db.prepare('SELECT hash FROM accounts WHERE id = ?').get(a.id) as { hash: string } | undefined)?.hash ?? NO_PASSWORD;
  }

  signOut(token: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  }

  /** A new password (an admin's reset, from the command line): every session of the account ends. */
  async setPassword(name: string, password: string): Promise<void> {
    const a = this.accountByName(name);
    if (!a) throw new StoreError(404, 'No such account.');
    if (password.length < PASSWORD_MIN || password.length > 200) throw new StoreError(400, `A password is at least ${PASSWORD_MIN} characters.`);
    this.db.prepare('UPDATE accounts SET hash = ? WHERE id = ?').run(await hashPassword(password), a.id);
    this.db.prepare('DELETE FROM sessions WHERE account_id = ?').run(a.id);
    this.log(undefined, 'set-password', `account:${a.name}`);
  }

  setSuspended(actor: Account, name: string, suspended: boolean): Account {
    const a = this.accountByName(name);
    if (!a) throw new StoreError(404, 'No such account.');
    if (a.role === 'admin' || (a.role === 'moderator' && actor.role !== 'admin')) throw new StoreError(403, 'Only an admin can suspend a moderator, and no one can suspend an admin.');
    this.db.prepare('UPDATE accounts SET suspended = ? WHERE id = ?').run(suspended ? 1 : 0, a.id);
    // A suspended account's sessions end at once.
    if (suspended) this.db.prepare('DELETE FROM sessions WHERE account_id = ?').run(a.id);
    this.log(actor, suspended ? 'suspend' : 'unsuspend', `account:${a.name}`);
    return this.accountById(a.id)!;
  }

  setRole(actor: Account, name: string, role: Role): Account {
    if (actor.role !== 'admin') throw new StoreError(403, 'Only an admin can change roles.');
    const a = this.accountByName(name);
    if (!a) throw new StoreError(404, 'No such account.');
    this.db.prepare('UPDATE accounts SET role = ? WHERE id = ?').run(role, a.id);
    this.log(actor, 'role', `account:${a.name}`, role);
    return this.accountById(a.id)!;
  }

  // ── parts and versions

  partOwner(id: string): Account | undefined {
    const r = this.db.prepare('SELECT owner_id FROM parts WHERE id = ?').get(id) as { owner_id: number } | undefined;
    return r ? this.accountById(r.owner_id) : undefined;
  }

  addPart(owner: Account, id: string): void {
    this.db.prepare('INSERT INTO parts (id, owner_id, created) VALUES (?, ?, ?)').run(id, owner.id, this.iso());
  }

  versionsOf(id: string): VersionRow[] {
    return this.db.prepare('SELECT * FROM versions WHERE part_id = ? ORDER BY submitted DESC').all(id) as unknown as VersionRow[];
  }

  version(id: string, version: string): VersionRow | undefined {
    return this.db.prepare('SELECT * FROM versions WHERE part_id = ? AND version = ?').get(id, version) as unknown as VersionRow | undefined;
  }

  addVersion(row: Omit<VersionRow, 'submitted' | 'reviewed' | 'reviewer_id' | 'notes'>): void {
    this.db
      .prepare('INSERT INTO versions (part_id, version, status, json, name, category, checksum, bytes, pins, behaviour, submitted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(row.part_id, row.version, row.status, row.json, row.name, row.category, row.checksum, row.bytes, row.pins, row.behaviour, this.iso());
  }

  setStatus(actor: Account, id: string, version: string, status: VersionStatus, json: string, notes: string | null): void {
    this.db.prepare('UPDATE versions SET status = ?, json = ?, reviewed = ?, reviewer_id = ?, notes = ? WHERE part_id = ? AND version = ?').run(status, json, this.iso(), actor.id, notes, id, version);
    this.log(actor, status, `part:${id}@${version}`, notes ?? undefined);
  }

  /** The newest approved version of every part (what the library shows), matching a search. */
  approved(q = '', category = ''): Array<VersionRow & { owner: string }> {
    const like = `%${q.replace(/[%_]/g, (c) => `\\${c}`)}%`;
    return this.db
      .prepare(
        `SELECT v.*, a.name AS owner FROM versions v JOIN parts p ON p.id = v.part_id JOIN accounts a ON a.id = p.owner_id
         WHERE v.status = 'approved' AND (v.name LIKE ? ESCAPE '\\' OR v.part_id LIKE ? ESCAPE '\\') AND (? = '' OR v.category = ?)
         ORDER BY v.name COLLATE NOCASE`,
      )
      .all(like, like, category, category)
      .filter((r, i, all) => {
        const row = r as unknown as VersionRow;
        // Keep the newest approved version of each part.
        return !all.some((o, j) => j !== i && (o as unknown as VersionRow).part_id === row.part_id && newer((o as unknown as VersionRow).version, row.version));
      }) as unknown as Array<VersionRow & { owner: string }>;
  }

  /** Versions waiting for review, oldest first. */
  queue(): Array<VersionRow & { owner: string }> {
    return this.db
      .prepare(`SELECT v.*, a.name AS owner FROM versions v JOIN parts p ON p.id = v.part_id JOIN accounts a ON a.id = p.owner_id WHERE v.status = 'submitted' ORDER BY v.submitted`)
      .all() as unknown as Array<VersionRow & { owner: string }>;
  }

  mine(account: Account): VersionRow[] {
    return this.db.prepare('SELECT v.* FROM versions v JOIN parts p ON p.id = v.part_id WHERE p.owner_id = ? ORDER BY v.submitted DESC').all(account.id) as unknown as VersionRow[];
  }

  // ── reports and the audit log

  report(by: Account, id: string, version: string, reason: string): void {
    this.db.prepare('INSERT INTO reports (part_id, version, reporter_id, reason, created) VALUES (?, ?, ?, ?, ?)').run(id, version, by.id, reason, this.iso());
  }
  openReports(): Array<{ id: number; part_id: string; version: string; reason: string; created: string; reporter: string }> {
    return this.db
      .prepare('SELECT r.id, r.part_id, r.version, r.reason, r.created, a.name AS reporter FROM reports r JOIN accounts a ON a.id = r.reporter_id WHERE r.resolved = 0 ORDER BY r.created')
      .all() as unknown as Array<{ id: number; part_id: string; version: string; reason: string; created: string; reporter: string }>;
  }
  resolveReports(id: string, version: string): void {
    this.db.prepare('UPDATE reports SET resolved = 1 WHERE part_id = ? AND version = ?').run(id, version);
  }
  log(actor: Account | undefined, action: string, target: string, detail?: string): void {
    this.db.prepare('INSERT INTO audit (at, actor_id, action, target, detail) VALUES (?, ?, ?, ?, ?)').run(this.iso(), actor?.id ?? null, action, target, detail ?? null);
  }
  auditLog(limit = 100): Array<{ at: string; actor: string | null; action: string; target: string; detail: string | null }> {
    return this.db
      .prepare('SELECT l.at, a.name AS actor, l.action, l.target, l.detail FROM audit l LEFT JOIN accounts a ON a.id = l.actor_id ORDER BY l.id DESC LIMIT ?')
      .all(limit) as unknown as Array<{ at: string; actor: string | null; action: string; target: string; detail: string | null }>;
  }
}

export interface VersionRow {
  part_id: string;
  version: string;
  status: VersionStatus;
  json: string;
  name: string;
  category: string;
  checksum: string;
  bytes: number;
  pins: number;
  behaviour: string;
  submitted: string;
  reviewed: string | null;
  reviewer_id: number | null;
  notes: string | null;
}

export class StoreError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Is semantic version `a` newer than `b`? */
export function newer(a: string, b: string): boolean {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}
