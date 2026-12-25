/**
 * Tariro Online's data: who someone is on the platform (student, educator or school; their age band),
 * schools, classes and their members, class seats, projects kept online with their versions, the forum,
 * and the code agent's use. Kept in the same SQLite file as the accounts and the shared parts library
 * (`store.ts`), in tables of its own, so the parts library is unchanged.
 *
 * Children (under 13, by date of birth; and every class seat): no email is ever stored, and they cannot
 * use email, Google or GitHub sign-in; they finish signing up only with a class code (a responsible
 * educator); they do not write in the forum.
 */
import { randomBytes, randomInt } from 'node:crypto';
import { decodeProject, type LibraryIndex } from '@tariro-studio/core';
import { PcbStore } from './pcb.js';
import { EMAIL_RULE, normaliseEmail, SERVICES, StoreError, type Account, type Provider, type Store } from './store.js';

export type Kind = 'member' | 'student' | 'educator' | 'school';
/** How old someone is, as the rules need it (a seat, or a student with no date of birth, is a child). */
export type AgeBand = 'child' | 'teen' | 'adult';

export interface Profile {
  account_id: number;
  kind: Kind;
  dob: string | null;
  display: string;
  seat: boolean;
  created_by: number | null;
}
export interface Me {
  name: string;
  display: string;
  role: Account['role'];
  kind: Kind;
  band: AgeBand;
  seat: boolean;
  school: { id: number; name: string; status: 'owner' | 'active' | 'pending'; approved: boolean } | null;
  /** The email it signs in with, if any (never for children). */
  email: string | null;
}
/** Google, GitHub or Facebook vouched for this person; they are finishing their Tariro account. */
export interface ProvenIdentity {
  provider: Exclude<Provider, 'email'>;
  subject: string;
  email: string | null;
}

/** 9 characters people can read aloud and type: no 0/O, 1/I/L. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const newCode = (n = 9): string => Array.from({ length: n }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

/** Whole years between a date of birth (YYYY-MM-DD) and `now`. */
export function ageOn(dob: string, now: Date): number {
  const [y, m, d] = dob.split('-').map(Number) as [number, number, number];
  let age = now.getUTCFullYear() - y;
  if (now.getUTCMonth() + 1 < m || (now.getUTCMonth() + 1 === m && now.getUTCDate() < d)) age--;
  return age;
}

export const PROJECT_MAX_BYTES = 20 * 1024 * 1024;
/** Versions kept for each project (the oldest go first). */
export const PROJECT_VERSIONS = 30;
export const FORUM_CATEGORIES = [
  { id: 'show', name: 'Show your project', educatorsOnly: false },
  { id: 'help', name: 'Help', educatorsOnly: false },
  { id: 'ideas', name: 'Ideas', educatorsOnly: false },
  { id: 'teachers', name: 'Teachers’ room', educatorsOnly: true },
] as const;
/** A forum post can be edited for this long after it is written. */
export const EDIT_WINDOW_MS = 30 * 60 * 1000;

export class Online {
  /** PCB projects kept online (their tables go with an account like everything else here). */
  readonly pcb: PcbStore;

  constructor(
    readonly store: Store,
    private readonly now: () => Date = () => new Date(),
    pcbLibraries?: LibraryIndex,
  ) {
    this.pcb = new PcbStore(store, pcbLibraries, now);
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS profiles (
        account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, kind TEXT NOT NULL,
        dob TEXT, display TEXT NOT NULL, seat INTEGER NOT NULL DEFAULT 0, created_by INTEGER);
      CREATE TABLE IF NOT EXISTS schools (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, owner_id INTEGER NOT NULL UNIQUE REFERENCES accounts(id),
        code TEXT NOT NULL UNIQUE, approved INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS school_members (
        school_id INTEGER NOT NULL REFERENCES schools(id) ON DELETE CASCADE, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        status TEXT NOT NULL, created TEXT NOT NULL, PRIMARY KEY (school_id, account_id));
      CREATE TABLE IF NOT EXISTS classes (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, owner_id INTEGER NOT NULL REFERENCES accounts(id), school_id INTEGER,
        code TEXT NOT NULL UNIQUE, agent_enabled INTEGER NOT NULL DEFAULT 1, agent_daily INTEGER NOT NULL DEFAULT 20,
        archived INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS class_members (
        class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        role TEXT NOT NULL, status TEXT NOT NULL, added TEXT NOT NULL, PRIMARY KEY (class_id, account_id));
      CREATE TABLE IF NOT EXISTS projects (
        id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, name TEXT NOT NULL,
        created TEXT NOT NULL, updated TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, copied_from INTEGER);
      CREATE TABLE IF NOT EXISTS project_versions (
        id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, data BLOB NOT NULL,
        bytes INTEGER NOT NULL, saved TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS class_gallery (
        class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        shared TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (class_id, project_id));
      CREATE TABLE IF NOT EXISTS forum_topics (
        id INTEGER PRIMARY KEY, category TEXT NOT NULL, author_id INTEGER NOT NULL REFERENCES accounts(id), title TEXT NOT NULL,
        project_id INTEGER, created TEXT NOT NULL, last_post TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS forum_posts (
        id INTEGER PRIMARY KEY, topic_id INTEGER NOT NULL REFERENCES forum_topics(id) ON DELETE CASCADE, author_id INTEGER NOT NULL REFERENCES accounts(id),
        body TEXT NOT NULL, created TEXT NOT NULL, edited TEXT, hidden INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS forum_reports (
        id INTEGER PRIMARY KEY, kind TEXT NOT NULL, target_id INTEGER NOT NULL, reporter_id INTEGER NOT NULL, reason TEXT NOT NULL,
        created TEXT NOT NULL, resolved INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS agent_log (
        id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, class_id INTEGER,
        at TEXT NOT NULL, question TEXT NOT NULL, answer TEXT NOT NULL, input_tokens INTEGER, output_tokens INTEGER);
    `);
    // Added later: which board a project is for (the class gallery draws it). Older rows stay null.
    const cols = this.db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'board')) this.db.exec('ALTER TABLE projects ADD COLUMN board TEXT');
  }

  private iso = () => this.now().toISOString();
  private get db() {
    return this.store.db;
  }

  // ───────────────────────────── who someone is

  profile(a: Account): Profile {
    const p = this.db.prepare('SELECT * FROM profiles WHERE account_id = ?').get(a.id) as (Omit<Profile, 'seat'> & { seat: number }) | undefined;
    // Accounts from the parts library (before Tariro Online) are members: the library, nothing more.
    return p ? { ...p, seat: !!p.seat } : { account_id: a.id, kind: 'member', dob: null, display: a.name, seat: false, created_by: null };
  }

  band(p: Profile): AgeBand {
    if (p.seat || !p.dob) return p.kind === 'educator' || p.kind === 'school' ? 'adult' : 'child';
    const age = ageOn(p.dob, this.now());
    return age < 13 ? 'child' : age < 18 ? 'teen' : 'adult';
  }

  me(a: Account): Me {
    const p = this.profile(a);
    return { name: a.name, display: p.display, role: a.role, kind: p.kind, band: this.band(p), seat: p.seat, school: this.schoolOf(a), email: this.store.emailOf(a) };
  }

  /**
   * Sign up on Tariro Online. Students give a date of birth: under 13, a class code is needed to finish
   * (the class's educator becomes responsible). Educators must be adults. A school waits for a platform
   * admin to approve it before it can act as a school.
   *
   * Sign-in besides the username: an email address (with the password), or Google, GitHub or
   * Facebook (`identity`, then no password). Both are for 13 and over: a child's sign-up is refused with them.
   */
  async signUp(input: {
    name: string;
    password?: string | undefined;
    kind: Kind;
    dob?: string | undefined;
    display?: string | undefined;
    classCode?: string | undefined;
    schoolName?: string | undefined;
    email?: string | undefined;
    identity?: ProvenIdentity | undefined;
  }): Promise<Account> {
    const kind = input.kind;
    const email = input.email ? normaliseEmail(input.email) : input.identity?.email ? normaliseEmail(input.identity.email) : null;
    if (input.email && !EMAIL_RULE.test(email!)) throw new StoreError(400, 'Check the email address.');
    if (!input.identity && (input.password === undefined || input.password === '')) throw new StoreError(400, 'Choose a password.');
    if (input.identity && this.store.identity(input.identity.provider, input.identity.subject)) throw new StoreError(409, 'That sign-in is already linked to an account. Sign in instead.');
    const used = email ? this.store.emailInUse(email) : undefined;
    if (used) throw new StoreError(409, used === 'email' ? 'An account already uses that email. Sign in with it and its password.' : `An account already uses that email, signing in with ${SERVICES[used]}. Use that button instead.`);
    if (kind !== 'student' && kind !== 'educator' && kind !== 'school') throw new StoreError(400, 'Sign up as a student, an educator or a school.');
    const display = (input.display ?? input.name).trim().slice(0, 40) || input.name;
    let dob: string | null = null;
    let joinClass: { id: number } | undefined;
    if (kind === 'student' || kind === 'educator') {
      if (!input.dob || !/^\d{4}-\d{2}-\d{2}$/.test(input.dob) || Number.isNaN(Date.parse(input.dob)) || Date.parse(input.dob) > this.now().getTime())
        throw new StoreError(400, 'Give your date of birth.');
      dob = input.dob;
      const age = ageOn(dob, this.now());
      if (age > 120) throw new StoreError(400, 'Check your date of birth.');
      if (kind === 'educator' && age < 18) throw new StoreError(400, 'Educators are adults. Sign up as a student instead.');
      if (input.classCode) {
        joinClass = this.classByCode(input.classCode);
        if (!joinClass) throw new StoreError(400, 'No class has that code. Check it with your teacher.');
      }
      if (kind === 'student' && age < 13 && !joinClass) throw new StoreError(400, 'Under 13? Ask your teacher for the class code, and enter it to finish signing up.');
      if (age < 13 && (email || input.identity))
        throw new StoreError(400, 'Email, Google, GitHub and Facebook sign-in are for 13 and over. Sign up with a username and your teacher’s class code instead.');
    }
    if (kind === 'school' && !input.schoolName?.trim()) throw new StoreError(400, 'Give the school’s name.');
    const a = await this.store.createAccount(input.name, input.identity ? null : input.password!);
    if (input.identity) this.store.addIdentity(a, input.identity.provider, input.identity.subject, email);
    else if (email) this.store.addIdentity(a, 'email', email, email);
    this.db.prepare('INSERT INTO profiles (account_id, kind, dob, display, seat) VALUES (?, ?, ?, ?, 0)').run(a.id, kind, dob, display);
    if (kind === 'school') this.db.prepare('INSERT INTO schools (name, owner_id, code, approved, created) VALUES (?, ?, ?, 0, ?)').run(input.schoolName!.trim().slice(0, 120), a.id, newCode(), this.iso());
    if (joinClass) this.addMember(joinClass.id, a.id, 'student', 'active');
    this.store.log(a, 'signup', `account:${a.name}`, kind);
    return a;
  }

  /** Display names as the learner and their teacher see them (seats and children get no real name unless a teacher gives one). */
  setDisplay(by: Account, name: string, display: string): void {
    const a = this.store.accountByName(name);
    if (!a) throw new StoreError(404, 'No such account.');
    if (a.id !== by.id && !this.teachesAccount(by, a)) throw new StoreError(403, 'Only the student or their teacher can change this.');
    this.db.prepare('UPDATE profiles SET display = ? WHERE account_id = ?').run(display.trim().slice(0, 40) || a.name, a.id);
  }

  // ───────────────────────────── schools

  schoolOf(a: Account): Me['school'] {
    const own = this.db.prepare('SELECT id, name, approved FROM schools WHERE owner_id = ?').get(a.id) as { id: number; name: string; approved: number } | undefined;
    if (own) return { id: own.id, name: own.name, status: 'owner', approved: !!own.approved };
    const m = this.db.prepare('SELECT s.id, s.name, s.approved, m.status FROM school_members m JOIN schools s ON s.id = m.school_id WHERE m.account_id = ?').get(a.id) as
      | { id: number; name: string; approved: number; status: 'active' | 'pending' }
      | undefined;
    return m ? { id: m.id, name: m.name, status: m.status, approved: !!m.approved } : null;
  }
  private ownSchool(a: Account): { id: number; name: string; code: string; approved: number } {
    const s = this.db.prepare('SELECT id, name, code, approved FROM schools WHERE owner_id = ?').get(a.id) as { id: number; name: string; code: string; approved: number } | undefined;
    if (!s) throw new StoreError(403, 'Only a school account can do that.');
    if (!s.approved) throw new StoreError(403, 'Your school is waiting for approval by the platform. You can do this once it is approved.');
    return s;
  }
  /** An educator asks to join a school with its code; the school approves. */
  joinSchool(a: Account, code: string): void {
    if (this.profile(a).kind !== 'educator') throw new StoreError(403, 'Educators join schools.');
    const s = this.db.prepare('SELECT id FROM schools WHERE code = ? AND approved = 1').get(code.trim().toUpperCase()) as { id: number } | undefined;
    if (!s) throw new StoreError(404, 'No school has that code.');
    this.db.prepare('INSERT OR IGNORE INTO school_members (school_id, account_id, status, created) VALUES (?, ?, ?, ?)').run(s.id, a.id, 'pending', this.iso());
  }
  schoolView(a: Account) {
    const s = this.ownSchool(a);
    const members = this.db
      .prepare(`SELECT a.name, p.display, m.status, m.created FROM school_members m JOIN accounts a ON a.id = m.account_id JOIN profiles p ON p.account_id = a.id WHERE m.school_id = ? ORDER BY m.status, a.name`)
      .all(s.id) as Array<{ name: string; display: string; status: string; created: string }>;
    const classes = this.db.prepare('SELECT c.id, c.name, a.name AS owner FROM classes c JOIN accounts a ON a.id = c.owner_id WHERE c.school_id = ? AND c.archived = 0').all(s.id);
    return { id: s.id, name: s.name, code: s.code, members, classes };
  }
  decideMember(a: Account, name: string, approve: boolean): void {
    const s = this.ownSchool(a);
    const m = this.store.accountByName(name);
    if (!m) throw new StoreError(404, 'No such account.');
    if (approve) this.db.prepare(`UPDATE school_members SET status = 'active' WHERE school_id = ? AND account_id = ?`).run(s.id, m.id);
    else this.db.prepare('DELETE FROM school_members WHERE school_id = ? AND account_id = ?').run(s.id, m.id);
    this.store.log(a, approve ? 'school-approve' : 'school-remove', `account:${name}`);
  }
  /** A platform admin approves a school (so no one poses as one). */
  approveSchool(admin: Account, schoolAccount: string, approved: boolean): void {
    if (admin.role !== 'admin' && admin.role !== 'moderator') throw new StoreError(403, 'Only the platform’s moderators approve schools.');
    const a = this.store.accountByName(schoolAccount);
    const r = a && this.db.prepare('UPDATE schools SET approved = ? WHERE owner_id = ?').run(approved ? 1 : 0, a.id);
    if (!r || !r.changes) throw new StoreError(404, 'No such school.');
    this.store.log(admin, approved ? 'school-approved' : 'school-unapproved', `account:${schoolAccount}`);
  }
  pendingSchools(): Array<{ name: string; account: string; created: string }> {
    return this.db.prepare('SELECT s.name, a.name AS account, s.created FROM schools s JOIN accounts a ON a.id = s.owner_id WHERE s.approved = 0 ORDER BY s.created').all() as Array<{ name: string; account: string; created: string }>;
  }

  // ───────────────────────────── classes

  private classRow(id: number) {
    return this.db.prepare('SELECT * FROM classes WHERE id = ? AND archived = 0').get(id) as
      | { id: number; name: string; owner_id: number; school_id: number | null; code: string; agent_enabled: number; agent_daily: number; created: string }
      | undefined;
  }
  classByCode(code: string): { id: number; name: string } | undefined {
    return this.db.prepare('SELECT id, name FROM classes WHERE code = ? AND archived = 0').get(code.trim().toUpperCase()) as { id: number; name: string } | undefined;
  }
  memberRole(classId: number, accountId: number): { role: 'teacher' | 'student'; status: 'active' | 'invited' } | undefined {
    return this.db.prepare('SELECT role, status FROM class_members WHERE class_id = ? AND account_id = ?').get(classId, accountId) as { role: 'teacher' | 'student'; status: 'active' | 'invited' } | undefined;
  }
  isTeacher(classId: number, a: Account): boolean {
    return this.memberRole(classId, a.id)?.role === 'teacher';
  }
  /** Is `a` in the class (active), as a teacher or a student? */
  inClass(classId: number, a: Account): 'teacher' | 'student' | undefined {
    const m = this.memberRole(classId, a.id);
    return m?.status === 'active' ? m.role : undefined;
  }
  /** Does `teacher` teach a class `student` is in? */
  teachesAccount(teacher: Account, student: { id: number }): boolean {
    return !!this.db
      .prepare(`SELECT 1 FROM class_members t JOIN class_members s ON s.class_id = t.class_id WHERE t.account_id = ? AND t.role = 'teacher' AND s.account_id = ? AND s.role = 'student'`)
      .get(teacher.id, student.id);
  }
  private needTeacher(classId: number, a: Account) {
    const c = this.classRow(classId);
    if (!c) throw new StoreError(404, 'No such class.');
    if (!this.isTeacher(classId, a)) throw new StoreError(403, 'Only the class’s teachers can do that.');
    return c;
  }
  private addMember(classId: number, accountId: number, role: 'teacher' | 'student', status: 'active' | 'invited'): void {
    this.db.prepare('INSERT INTO class_members (class_id, account_id, role, status, added) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET status = excluded.status').run(classId, accountId, role, status, this.iso());
  }

  createClass(a: Account, name: string): { id: number; code: string } {
    if (this.profile(a).kind !== 'educator') throw new StoreError(403, 'Educators create classes.');
    const title = name.trim().slice(0, 80);
    if (!title) throw new StoreError(400, 'Give the class a name.');
    const school = this.schoolOf(a);
    const code = this.uniqueClassCode();
    const r = this.db.prepare('INSERT INTO classes (name, owner_id, school_id, code, created) VALUES (?, ?, ?, ?, ?)').run(title, a.id, school?.status === 'active' ? school.id : null, code, this.iso());
    const id = Number(r.lastInsertRowid);
    this.addMember(id, a.id, 'teacher', 'active');
    this.store.log(a, 'class-create', `class:${id}`, title);
    return { id, code };
  }
  private uniqueClassCode(): string {
    for (;;) {
      const c = newCode();
      if (!this.classByCode(c)) return c;
    }
  }
  newClassCode(a: Account, classId: number): string {
    this.needTeacher(classId, a);
    const code = this.uniqueClassCode();
    this.db.prepare('UPDATE classes SET code = ? WHERE id = ?').run(code, classId);
    this.store.log(a, 'class-code', `class:${classId}`);
    return code;
  }
  settings(a: Account, classId: number, s: { agentEnabled?: boolean; agentDaily?: number }): void {
    this.needTeacher(classId, a);
    if (s.agentEnabled !== undefined) this.db.prepare('UPDATE classes SET agent_enabled = ? WHERE id = ?').run(s.agentEnabled ? 1 : 0, classId);
    if (s.agentDaily !== undefined) this.db.prepare('UPDATE classes SET agent_daily = ? WHERE id = ?').run(Math.max(0, Math.min(200, Math.round(s.agentDaily))), classId);
  }
  archiveClass(a: Account, classId: number): void {
    const c = this.needTeacher(classId, a);
    if (c.owner_id !== a.id) throw new StoreError(403, 'Only the class’s owner can close it.');
    this.db.prepare('UPDATE classes SET archived = 1 WHERE id = ?').run(classId);
  }

  /** Classes someone teaches, is in, or is invited to. */
  myClasses(a: Account) {
    return this.db
      .prepare(
        `SELECT c.id, c.name, m.role, m.status, o.name AS owner, (SELECT COUNT(*) FROM class_members s WHERE s.class_id = c.id AND s.role = 'student' AND s.status = 'active') AS students
         FROM class_members m JOIN classes c ON c.id = m.class_id JOIN accounts o ON o.id = c.owner_id WHERE m.account_id = ? AND c.archived = 0 ORDER BY c.name COLLATE NOCASE`,
      )
      .all(a.id) as Array<{ id: number; name: string; role: 'teacher' | 'student'; status: 'active' | 'invited'; owner: string; students: number }>;
  }

  /** A class as its teachers see it (roster, code, settings) or its students (name, teachers, gallery). */
  classView(a: Account, classId: number) {
    const c = this.classRow(classId);
    const role = c && this.inClass(classId, a);
    if (!c || !role) throw new StoreError(404, 'No such class.');
    const members = this.db
      .prepare(
        `SELECT a.name, p.display, p.seat, p.dob, p.kind, a.suspended, m.role, m.status, m.added FROM class_members m JOIN accounts a ON a.id = m.account_id
         LEFT JOIN profiles p ON p.account_id = a.id WHERE m.class_id = ? ORDER BY m.role DESC, p.display COLLATE NOCASE`,
      )
      .all(classId) as Array<{ name: string; display: string | null; seat: number | null; dob: string | null; kind: Kind | null; suspended: number; role: string; status: string; added: string }>;
    const teachers = members.filter((m) => m.role === 'teacher').map((m) => ({ name: m.name, display: m.display ?? m.name }));
    const base = { id: c.id, name: c.name, role, teachers, agentEnabled: !!c.agent_enabled, agentDaily: c.agent_daily };
    if (role !== 'teacher') return base;
    return {
      ...base,
      code: c.code,
      students: members
        .filter((m) => m.role === 'student')
        .map((m) => ({
          name: m.name,
          display: m.display ?? m.name,
          type: m.seat ? 'seat' : m.dob && ageOn(m.dob, this.now()) < 13 ? 'child' : 'account',
          status: m.status,
          suspended: !!m.suspended,
          added: m.added,
        })),
    };
  }

  /** The teacher invites a signed-up student by name; the student accepts. */
  invite(a: Account, classId: number, name: string): void {
    this.needTeacher(classId, a);
    const s = this.store.accountByName(name);
    if (!s) throw new StoreError(404, 'No account has that name. Ask the student for their username.');
    const p = this.profile(s);
    if (p.kind !== 'student') throw new StoreError(400, 'Only students are invited to a class. Add teachers as co-teachers.');
    if (this.memberRole(classId, s.id)?.status === 'active') throw new StoreError(409, 'Already in this class.');
    this.addMember(classId, s.id, 'student', 'invited');
    this.store.log(a, 'class-invite', `class:${classId}`, name);
  }
  accept(a: Account, classId: number): void {
    const m = this.memberRole(classId, a.id);
    if (!m || m.status !== 'invited') throw new StoreError(404, 'No invitation to this class.');
    this.db.prepare(`UPDATE class_members SET status = 'active' WHERE class_id = ? AND account_id = ?`).run(classId, a.id);
  }
  decline(a: Account, classId: number): void {
    this.db.prepare(`DELETE FROM class_members WHERE class_id = ? AND account_id = ? AND status = 'invited'`).run(classId, a.id);
  }
  /** A student joins with the class code. */
  joinByCode(a: Account, code: string): { id: number; name: string } {
    const c = this.classByCode(code);
    if (!c) throw new StoreError(404, 'No class has that code. Check it with your teacher.');
    const p = this.profile(a);
    if (p.kind !== 'student') throw new StoreError(400, 'Students join classes with a code. Teachers are added as co-teachers.');
    this.addMember(c.id, a.id, 'student', 'active');
    return c;
  }
  addCoTeacher(a: Account, classId: number, name: string): void {
    this.needTeacher(classId, a);
    const t = this.store.accountByName(name);
    if (!t || this.profile(t).kind !== 'educator') throw new StoreError(404, 'No educator has that name.');
    this.addMember(classId, t.id, 'teacher', 'active');
    this.store.log(a, 'class-coteacher', `class:${classId}`, name);
  }
  /** The student a teacher may delete: a seat or a child, in no class but this teacher's own. */
  studentToDelete(a: Account, classId: number, name: string): Account {
    this.needTeacher(classId, a);
    const s = this.store.accountByName(name);
    if (!s || this.memberRole(classId, s.id)?.role !== 'student') throw new StoreError(404, 'That student is not in this class.');
    if (this.inClass(classId, s) !== 'student') throw new StoreError(403, 'This student has not joined the class yet.');
    if (this.band(this.profile(s)) !== 'child') throw new StoreError(403, 'Teachers delete accounts of students under 13 and class seats. Older students delete their own.');
    const elsewhere = this.db
      .prepare(`SELECT 1 FROM class_members m JOIN classes c ON c.id = m.class_id WHERE m.account_id = ? AND c.archived = 0 AND NOT EXISTS (SELECT 1 FROM class_members t WHERE t.class_id = m.class_id AND t.account_id = ? AND t.role = 'teacher')`)
      .get(s.id, a.id);
    if (elsewhere) throw new StoreError(403, 'This student is in another teacher’s class too. Remove them from yours, or ask Tariro to delete the account.');
    return s;
  }
  /** Remove a student from the class; suspend or unsuspend a child or a seat (a teacher's duty for them). */
  memberAction(a: Account, classId: number, name: string, action: 'remove' | 'suspend' | 'unsuspend'): void {
    this.needTeacher(classId, a);
    const s = this.store.accountByName(name);
    const m = s && this.memberRole(classId, s.id);
    if (!s || !m || m.role !== 'student') throw new StoreError(404, 'That student is not in this class.');
    if (action === 'remove') this.db.prepare('DELETE FROM class_members WHERE class_id = ? AND account_id = ?').run(classId, s.id);
    else {
      if (this.band(this.profile(s)) !== 'child') throw new StoreError(403, 'Teachers suspend students under 13 and class seats. For older students, report them to the platform’s moderators.');
      this.store.db.prepare('UPDATE accounts SET suspended = ? WHERE id = ?').run(action === 'suspend' ? 1 : 0, s.id);
      if (action === 'suspend') this.store.db.prepare('DELETE FROM sessions WHERE account_id = ?').run(s.id);
    }
    this.store.log(a, `class-${action}`, `class:${classId}`, name);
  }
  /**
   * Class seats: logins the teacher makes, with no email and no date of birth (children's rules apply).
   * The login codes are shown once, here, for the teacher to hand out.
   */
  async makeSeats(a: Account, classId: number, count: number, names: string[] = []): Promise<Array<{ name: string; code: string; display: string }>> {
    this.needTeacher(classId, a);
    const n = Math.max(1, Math.min(60, Math.round(count)));
    const out: Array<{ name: string; code: string; display: string }> = [];
    for (let i = 0; i < n; i++) {
      let name: string;
      do name = `seat-${newCode(6).toLowerCase()}`;
      while (this.store.accountByName(name));
      const code = newCode(10);
      const acc = await this.store.createAccount(name, code);
      const display = (names[i] ?? '').trim().slice(0, 40) || `Student ${i + 1}`;
      this.db.prepare('INSERT INTO profiles (account_id, kind, dob, display, seat, created_by) VALUES (?, ?, NULL, ?, 1, ?)').run(acc.id, 'student', display, a.id);
      this.addMember(classId, acc.id, 'student', 'active');
      out.push({ name, code, display });
    }
    this.store.log(a, 'class-seats', `class:${classId}`, String(n));
    return out;
  }

  // ───────────────────────────── projects

  /** Read a .tsp and check it is a real project before keeping it (the same reader the app uses). */
  private checkProject(bytes: Uint8Array): { name: string; board: string | null } {
    if (!bytes.length || bytes.length > PROJECT_MAX_BYTES) throw new StoreError(413, 'That project is too big to keep online (20 MB at most).');
    try {
      const { project } = decodeProject(bytes);
      const board = (project as { board?: unknown }).board;
      return { name: project.name, board: typeof board === 'string' ? board.slice(0, 40) : null };
    } catch (e) {
      throw new StoreError(400, e instanceof Error ? e.message : 'That is not a Tariro Studio project.');
    }
  }
  saveProject(a: Account, bytes: Uint8Array, id?: number): { id: number; name: string; versions: number } {
    const { name, board } = this.checkProject(bytes);
    let pid = id;
    if (pid !== undefined) {
      const p = this.db.prepare('SELECT owner_id FROM projects WHERE id = ? AND deleted = 0').get(pid) as { owner_id: number } | undefined;
      if (!p) throw new StoreError(404, 'No such project.');
      if (p.owner_id !== a.id) {
        // Someone else's: say so only to those who may open it (others learn nothing about it).
        if (!this.canOpen(a, pid)) throw new StoreError(404, 'No such project.');
        throw new StoreError(403, 'This project is someone else’s. Copy it to make it yours.');
      }
      this.db.prepare('UPDATE projects SET name = ?, board = ?, updated = ? WHERE id = ?').run(name, board, this.iso(), pid);
    } else {
      const count = (this.db.prepare('SELECT COUNT(*) AS n FROM projects WHERE owner_id = ? AND deleted = 0').get(a.id) as { n: number }).n;
      if (count >= 500) throw new StoreError(409, 'You have 500 projects online. Delete some first.');
      pid = Number(this.db.prepare('INSERT INTO projects (owner_id, name, board, created, updated) VALUES (?, ?, ?, ?, ?)').run(a.id, name, board, this.iso(), this.iso()).lastInsertRowid);
    }
    this.db.prepare('INSERT INTO project_versions (project_id, data, bytes, saved) VALUES (?, ?, ?, ?)').run(pid, bytes, bytes.length, this.iso());
    // Keep the newest versions only.
    this.db.prepare(`DELETE FROM project_versions WHERE project_id = ? AND id NOT IN (SELECT id FROM project_versions WHERE project_id = ? ORDER BY id DESC LIMIT ${PROJECT_VERSIONS})`).run(pid, pid);
    const versions = (this.db.prepare('SELECT COUNT(*) AS n FROM project_versions WHERE project_id = ?').get(pid) as { n: number }).n;
    return { id: pid, name, versions };
  }
  myProjects(a: Account) {
    return this.db
      .prepare(`SELECT p.id, p.name, p.board, p.updated, (SELECT bytes FROM project_versions v WHERE v.project_id = p.id ORDER BY v.id DESC LIMIT 1) AS bytes FROM projects p WHERE owner_id = ? AND deleted = 0 ORDER BY updated DESC`)
      .all(a.id) as Array<{ id: number; name: string; board: string | null; updated: string; bytes: number }>;
  }
  /**
   * Who may open a project: its owner; a teacher of its owner; a member of a class it is shared to (not
   * hidden); anyone, when it is attached to a forum topic that is not hidden.
   */
  canOpen(a: Account | undefined, projectId: number): boolean {
    const p = this.db.prepare('SELECT owner_id FROM projects WHERE id = ? AND deleted = 0').get(projectId) as { owner_id: number } | undefined;
    if (!p) return false;
    if (a && (p.owner_id === a.id || this.teachesAccount(a, { id: p.owner_id }))) return true;
    if (this.db.prepare('SELECT 1 FROM forum_topics WHERE project_id = ? AND hidden = 0').get(projectId)) return true;
    if (!a) return false;
    return !!this.db
      .prepare(`SELECT 1 FROM class_gallery g JOIN class_members m ON m.class_id = g.class_id WHERE g.project_id = ? AND g.hidden = 0 AND m.account_id = ? AND m.status = 'active'`)
      .get(projectId, a.id);
  }
  openProject(a: Account | undefined, projectId: number, versionId?: number): { name: string; data: Uint8Array } {
    if (!this.canOpen(a, projectId)) throw new StoreError(404, 'No such project.');
    const p = this.db.prepare('SELECT owner_id FROM projects WHERE id = ?').get(projectId) as { owner_id: number };
    // Earlier versions: the owner and their teachers only.
    if (versionId !== undefined && !(a && (p.owner_id === a.id || this.teachesAccount(a, { id: p.owner_id })))) throw new StoreError(404, 'No such version.');
    const v = (versionId === undefined
      ? this.db.prepare('SELECT data FROM project_versions WHERE project_id = ? ORDER BY id DESC LIMIT 1').get(projectId)
      : this.db.prepare('SELECT data FROM project_versions WHERE project_id = ? AND id = ?').get(projectId, versionId)) as { data: Uint8Array } | undefined;
    if (!v) throw new StoreError(404, 'No such version.');
    const name = (this.db.prepare('SELECT name FROM projects WHERE id = ?').get(projectId) as { name: string }).name;
    return { name, data: new Uint8Array(v.data) };
  }
  versions(a: Account, projectId: number) {
    const p = this.db.prepare('SELECT owner_id FROM projects WHERE id = ? AND deleted = 0').get(projectId) as { owner_id: number } | undefined;
    if (!p || !(p.owner_id === a.id || this.teachesAccount(a, { id: p.owner_id }))) throw new StoreError(404, 'No such project.');
    return this.db.prepare('SELECT id, bytes, saved FROM project_versions WHERE project_id = ? ORDER BY id DESC').all(projectId) as Array<{ id: number; bytes: number; saved: string }>;
  }
  deleteProject(a: Account, projectId: number): void {
    const r = this.db.prepare('UPDATE projects SET deleted = 1 WHERE id = ? AND owner_id = ?').run(projectId, a.id);
    if (!r.changes) throw new StoreError(404, 'No such project.');
    this.db.prepare('DELETE FROM project_versions WHERE project_id = ?').run(projectId);
    this.db.prepare('DELETE FROM class_gallery WHERE project_id = ?').run(projectId);
  }
  /** Copy a project someone may open into one's own projects. */
  copyProject(a: Account, projectId: number): { id: number; name: string } {
    const { data } = this.openProject(a, projectId);
    const saved = this.saveProject(a, data);
    this.db.prepare('UPDATE projects SET copied_from = ? WHERE id = ?').run(projectId, saved.id);
    return { id: saved.id, name: saved.name };
  }
  shareToClass(a: Account, projectId: number, classId: number): void {
    const p = this.db.prepare('SELECT owner_id FROM projects WHERE id = ? AND deleted = 0').get(projectId) as { owner_id: number } | undefined;
    if (!p || p.owner_id !== a.id) throw new StoreError(404, 'No such project.');
    if (!this.inClass(classId, a)) throw new StoreError(403, 'Share to a class you are in.');
    this.db.prepare('INSERT OR IGNORE INTO class_gallery (class_id, project_id, shared) VALUES (?, ?, ?)').run(classId, projectId, this.iso());
  }
  gallery(a: Account, classId: number) {
    const role = this.inClass(classId, a);
    if (!role) throw new StoreError(404, 'No such class.');
    return this.db
      .prepare(
        `SELECT p.id, p.name, p.board, g.shared, g.hidden, a.name AS owner, pr.display FROM class_gallery g JOIN projects p ON p.id = g.project_id JOIN accounts a ON a.id = p.owner_id
         LEFT JOIN profiles pr ON pr.account_id = a.id WHERE g.class_id = ? AND p.deleted = 0 ${role === 'teacher' ? '' : 'AND g.hidden = 0'} ORDER BY g.shared DESC`,
      )
      .all(classId) as Array<{ id: number; name: string; board: string | null; shared: string; hidden: number; owner: string; display: string | null }>;
  }
  /** Moderation in a class: hide a shared project (only teachers see it then), or show it again. */
  hideInGallery(a: Account, classId: number, projectId: number, hidden: boolean): void {
    this.needTeacher(classId, a);
    this.db.prepare('UPDATE class_gallery SET hidden = ? WHERE class_id = ? AND project_id = ?').run(hidden ? 1 : 0, classId, projectId);
    this.store.log(a, hidden ? 'gallery-hide' : 'gallery-show', `class:${classId}`, `project:${projectId}`);
  }
  /** What a class's students did lately: projects saved, shared, forum posts (the teacher's moderation view). */
  activity(a: Account, classId: number) {
    this.needTeacher(classId, a);
    const ids = `SELECT account_id FROM class_members WHERE class_id = ${Number(classId)} AND role = 'student' AND status = 'active'`;
    const projects = this.db.prepare(`SELECT p.id, p.name, p.updated AS at, a.name AS who FROM projects p JOIN accounts a ON a.id = p.owner_id WHERE p.owner_id IN (${ids}) AND p.deleted = 0 ORDER BY p.updated DESC LIMIT 50`).all();
    const posts = this.db
      .prepare(`SELECT f.id, f.topic_id, substr(f.body, 1, 140) AS body, f.created AS at, a.name AS who, f.hidden FROM forum_posts f JOIN accounts a ON a.id = f.author_id WHERE f.author_id IN (${ids}) ORDER BY f.created DESC LIMIT 50`)
      .all();
    return { projects, posts };
  }

  // ───────────────────────────── forum

  categories(a: Account | undefined) {
    const educator = !!a && this.profile(a).kind === 'educator';
    return FORUM_CATEGORIES.filter((c) => !c.educatorsOnly || educator).map((c) => ({ id: c.id, name: c.name }));
  }
  private canWrite(a: Account): void {
    const p = this.profile(a);
    if (p.kind === 'member' || p.kind === 'school') throw new StoreError(403, 'Students and educators write in the forum.');
    if (this.band(p) === 'child') throw new StoreError(403, 'The forum is for 13 and over. Share your project with your class instead.');
  }
  private category(a: Account | undefined, id: string) {
    const c = FORUM_CATEGORIES.find((x) => x.id === id);
    if (!c || (c.educatorsOnly && !(a && this.profile(a).kind === 'educator'))) throw new StoreError(404, 'No such forum category.');
    return c;
  }
  topics(a: Account | undefined, category: string) {
    this.category(a, category);
    return this.db
      .prepare(
        `SELECT t.id, t.title, t.project_id AS projectId, t.created, t.last_post AS lastPost, a.name AS author, pr.display, (SELECT COUNT(*) FROM forum_posts p WHERE p.topic_id = t.id AND p.hidden = 0) AS posts
         FROM forum_topics t JOIN accounts a ON a.id = t.author_id LEFT JOIN profiles pr ON pr.account_id = a.id WHERE t.category = ? AND t.hidden = 0 ORDER BY t.last_post DESC LIMIT 100`,
      )
      .all(category);
  }
  newTopic(a: Account, category: string, title: string, body: string, projectId?: number): { id: number } {
    this.canWrite(a);
    this.category(a, category);
    const t = title.trim().slice(0, 120);
    const b = body.trim().slice(0, 10_000);
    if (!t || !b) throw new StoreError(400, 'Give the topic a title and say something.');
    if (projectId !== undefined) {
      const p = this.db.prepare('SELECT owner_id FROM projects WHERE id = ? AND deleted = 0').get(projectId) as { owner_id: number } | undefined;
      if (!p || p.owner_id !== a.id) throw new StoreError(400, 'Attach one of your own projects.');
    }
    const now = this.iso();
    const id = Number(this.db.prepare('INSERT INTO forum_topics (category, author_id, title, project_id, created, last_post) VALUES (?, ?, ?, ?, ?, ?)').run(category, a.id, t, projectId ?? null, now, now).lastInsertRowid);
    this.db.prepare('INSERT INTO forum_posts (topic_id, author_id, body, created) VALUES (?, ?, ?, ?)').run(id, a.id, b, now);
    return { id };
  }
  topic(a: Account | undefined, id: number) {
    const t = this.db
      .prepare('SELECT t.id, t.category, t.title, t.project_id AS projectId, t.created, a.name AS author, pr.display FROM forum_topics t JOIN accounts a ON a.id = t.author_id LEFT JOIN profiles pr ON pr.account_id = a.id WHERE t.id = ? AND t.hidden = 0')
      .get(id) as { category: string } | undefined;
    if (!t) throw new StoreError(404, 'No such topic.');
    this.category(a, t.category);
    const posts = this.db
      .prepare('SELECT p.id, p.body, p.created, p.edited, a.name AS author, pr.display FROM forum_posts p JOIN accounts a ON a.id = p.author_id LEFT JOIN profiles pr ON pr.account_id = a.id WHERE p.topic_id = ? AND p.hidden = 0 ORDER BY p.id')
      .all(id);
    return { ...t, posts };
  }
  reply(a: Account, topicId: number, body: string): { id: number } {
    this.canWrite(a);
    this.topic(a, topicId);
    const b = body.trim().slice(0, 10_000);
    if (!b) throw new StoreError(400, 'Say something.');
    const now = this.iso();
    const id = Number(this.db.prepare('INSERT INTO forum_posts (topic_id, author_id, body, created) VALUES (?, ?, ?, ?)').run(topicId, a.id, b, now).lastInsertRowid);
    this.db.prepare('UPDATE forum_topics SET last_post = ? WHERE id = ?').run(now, topicId);
    return { id };
  }
  editPost(a: Account, postId: number, body: string): void {
    const p = this.db.prepare('SELECT author_id, created FROM forum_posts WHERE id = ? AND hidden = 0').get(postId) as { author_id: number; created: string } | undefined;
    if (!p || p.author_id !== a.id) throw new StoreError(404, 'No such post of yours.');
    if (this.now().getTime() - Date.parse(p.created) > EDIT_WINDOW_MS) throw new StoreError(403, 'Posts can be edited for 30 minutes. Reply instead.');
    this.db.prepare('UPDATE forum_posts SET body = ?, edited = ? WHERE id = ?').run(body.trim().slice(0, 10_000), this.iso(), postId);
  }
  reportForum(a: Account, kind: 'topic' | 'post', id: number, reason: string): void {
    const r = reason.trim().slice(0, 1000);
    if (!r) throw new StoreError(400, 'Say what is wrong.');
    this.db.prepare('INSERT INTO forum_reports (kind, target_id, reporter_id, reason, created) VALUES (?, ?, ?, ?, ?)').run(kind, id, a.id, r, this.iso());
  }
  forumReports() {
    return this.db.prepare('SELECT r.id, r.kind, r.target_id AS targetId, r.reason, r.created, a.name AS reporter FROM forum_reports r JOIN accounts a ON a.id = r.reporter_id WHERE r.resolved = 0 ORDER BY r.created').all();
  }
  moderateForum(mod: Account, kind: 'topic' | 'post', id: number, hidden: boolean): void {
    if (mod.role !== 'moderator' && mod.role !== 'admin') throw new StoreError(403, 'Only the platform’s moderators can do that.');
    this.db.prepare(`UPDATE ${kind === 'topic' ? 'forum_topics' : 'forum_posts'} SET hidden = ? WHERE id = ?`).run(hidden ? 1 : 0, id);
    this.db.prepare('UPDATE forum_reports SET resolved = 1 WHERE kind = ? AND target_id = ?').run(kind, id);
    this.store.log(mod, hidden ? 'forum-hide' : 'forum-show', `${kind}:${id}`);
  }

  // ───────────────────────────── the code agent's use

  /**
   * May `a` ask the agent now? Their classes' settings decide: off in any of their classes, off; the
   * smallest daily limit among their classes applies (20 a day with no class; educators 100).
   */
  agentAllowance(a: Account): { allowed: boolean; why?: string; left: number; classId: number | null } {
    const p = this.profile(a);
    if (p.kind === 'member' || p.kind === 'school') return { allowed: false, why: 'The code agent is for students and educators.', left: 0, classId: null };
    const classes = this.db
      .prepare(`SELECT c.id, c.agent_enabled, c.agent_daily FROM class_members m JOIN classes c ON c.id = m.class_id WHERE m.account_id = ? AND m.role = 'student' AND m.status = 'active' AND c.archived = 0`)
      .all(a.id) as Array<{ id: number; agent_enabled: number; agent_daily: number }>;
    if (classes.some((c) => !c.agent_enabled)) return { allowed: false, why: 'Your teacher has turned the code agent off for your class.', left: 0, classId: classes.find((c) => !c.agent_enabled)!.id };
    const limit = p.kind === 'educator' ? 100 : classes.length ? Math.min(...classes.map((c) => c.agent_daily)) : 20;
    const since = new Date(this.now().getTime() - 24 * 3600 * 1000).toISOString();
    const used = (this.db.prepare('SELECT COUNT(*) AS n FROM agent_log WHERE account_id = ? AND at > ?').get(a.id, since) as { n: number }).n;
    const left = Math.max(0, limit - used);
    return left ? { allowed: true, left, classId: classes[0]?.id ?? null } : { allowed: false, why: `You have used today’s ${limit} questions. Try again tomorrow.`, left: 0, classId: classes[0]?.id ?? null };
  }
  logAgent(a: Account, classId: number | null, question: string, answer: string, usage: { input?: number; output?: number }): void {
    this.db.prepare('INSERT INTO agent_log (account_id, class_id, at, question, answer, input_tokens, output_tokens) VALUES (?, ?, ?, ?, ?, ?, ?)').run(a.id, classId, this.iso(), question.slice(0, 4000), answer.slice(0, 20_000), usage.input ?? null, usage.output ?? null);
    // Kept 30 days for the class's teacher, then gone.
    this.db.prepare('DELETE FROM agent_log WHERE at < ?').run(new Date(this.now().getTime() - 30 * 24 * 3600 * 1000).toISOString());
  }
  /** The agent's use by a class's students (their teacher's view). */
  agentLog(a: Account, classId: number) {
    this.needTeacher(classId, a);
    return this.db
      .prepare(
        `SELECT l.at, a.name AS student, pr.display, l.question, l.answer FROM agent_log l JOIN accounts a ON a.id = l.account_id LEFT JOIN profiles pr ON pr.account_id = a.id
         WHERE l.account_id IN (SELECT account_id FROM class_members WHERE class_id = ? AND role = 'student' AND status = 'active') ORDER BY l.at DESC LIMIT 200`,
      )
      .all(classId);
  }
}

/** A random token for a live session's media relay (not a secret: membership is checked by the server). */
export const liveId = (): string => randomBytes(8).toString('hex');
