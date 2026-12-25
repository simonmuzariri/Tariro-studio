/**
 * Deleting an account and everything that is only its own: what the privacy policy promises
 * (packages/site/src/pages/Legal.tsx, "See, correct or delete your data").
 *
 * SQLite gives a deleted row's number to a later one, so nothing may keep pointing at a deleted account,
 * class, project, topic or post: what must stay (someone else's replies, a moderator's decision) is moved
 * to one nameless account that nobody can sign in to.
 */
import type { Online } from './online.js';
import { StoreError, type Account } from './store.js';

/** The owner of what stays. A space is not allowed in a username, so nobody can take this name. */
const NOBODY = 'deleted account';
/** An account without a password proves it is its owner by having signed in this recently. */
export const RECENT_SIGN_IN_MS = 15 * 60 * 1000;

export interface DeletionPreview {
  /** Why this person cannot delete the account themselves, if so. */
  blocked: string | null;
  /** How they prove it is theirs: the password, or a sign-in in the last 15 minutes (`recent`). */
  proof: 'password' | 'recent-sign-in';
  recent: boolean;
  /** What goes, and what stays with someone else, in plain words. */
  lines: string[];
  kept: string[];
}

interface Plan {
  handOver: Array<{ id: number; name: string; to: number; toName: string }>;
  close: Array<{ id: number; name: string; archived: number }>;
  seats: number[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (names: string[]) => names.map((n) => `“${n}”`).join(', ');

/** What happens to the classes someone owns: a co-teacher takes one over; without one, it closes and its seats go. */
function planFor(online: Online, id: number): Plan {
  const db = online.store.db;
  const plan: Plan = { handOver: [], close: [], seats: [] };
  const classes = db.prepare('SELECT id, name, archived FROM classes WHERE owner_id = ? ORDER BY name').all(id) as Array<{ id: number; name: string; archived: number }>;
  for (const c of classes) {
    const next = db
      .prepare(`SELECT a.id, a.name FROM class_members m JOIN accounts a ON a.id = m.account_id WHERE m.class_id = ? AND m.role = 'teacher' AND m.status = 'active' AND a.id <> ? AND a.suspended = 0 ORDER BY m.added LIMIT 1`)
      .get(c.id, id) as { id: number; name: string } | undefined;
    if (next) plan.handOver.push({ id: c.id, name: c.name, to: next.id, toName: next.name });
    else plan.close.push(c);
  }
  // A class seat is a login its teacher made: it goes with its last class.
  const closing = new Set(plan.close.map((c) => c.id));
  const seats = db
    .prepare('SELECT p.account_id AS id FROM profiles p WHERE p.seat = 1 AND (p.created_by = ? OR EXISTS (SELECT 1 FROM class_members m JOIN classes c ON c.id = m.class_id WHERE m.account_id = p.account_id AND c.owner_id = ?))')
    .all(id, id) as Array<{ id: number }>;
  for (const s of seats) {
    const inClasses = db.prepare('SELECT class_id FROM class_members WHERE account_id = ?').all(s.id) as Array<{ class_id: number }>;
    if (inClasses.every((c) => closing.has(c.class_id))) plan.seats.push(s.id);
  }
  return plan;
}

/** What deleting this account takes with it, and what other people keep. */
export function deletionLines(online: Online, a: Account): { lines: string[]; kept: string[] } {
  const count = (sql: string) => (online.store.db.prepare(sql).get(a.id) as { n: number }).n;
  const plan = planFor(online, a.id);
  const projects = count('SELECT COUNT(*) AS n FROM projects WHERE owner_id = ? AND deleted = 0');
  const boards = count('SELECT COUNT(*) AS n FROM pcb_projects WHERE owner_id = ?');
  const posts = count('SELECT COUNT(*) AS n FROM forum_posts WHERE author_id = ?');
  const parts = count('SELECT COUNT(*) AS n FROM parts WHERE owner_id = ?');
  const school = online.store.db.prepare('SELECT name FROM schools WHERE owner_id = ?').get(a.id) as { name: string } | undefined;
  const open = plan.close.filter((c) => !c.archived);
  const lines = [
    'Your username, sign-in details and personal details',
    ...(projects ? [`${plural(projects, 'project')} saved online, with every version`] : []),
    ...(boards ? [`${plural(boards, 'PCB project')} online, with ${boards === 1 ? 'its' : 'their'} history`] : []),
    ...(posts ? [`${plural(posts, 'forum post')}`] : []),
    ...(parts ? [`${plural(parts, 'part')} in the shared parts library`] : []),
    ...(open.length ? [`${open.length === 1 ? 'The class' : 'The classes'} ${list(open.map((c) => c.name))}. To keep a class, add a co-teacher to it first`] : []),
    ...(plan.seats.length ? [`${plural(plan.seats.length, 'class seat')} you made, with the projects those students saved`] : []),
    ...(school ? [`The school ${list([school.name])}. Its educators keep their own accounts and classes`] : []),
  ];
  const kept = [...(posts ? ['Replies other people wrote to you'] : []), ...plan.handOver.map((c) => `The class “${c.name}”, which ${c.toName} takes over`)];
  return { lines, kept };
}

/** Can this person delete their own account, and what would go? `token`: the session they ask with. */
export function previewDeletion(online: Online, a: Account, token: string | undefined): DeletionPreview {
  const p = online.profile(a);
  const blocked =
    p.seat || (p.kind === 'student' && online.band(p) === 'child')
      ? 'Ask your teacher, parent or guardian to delete your account for you.'
      : a.role !== 'member'
        ? 'This account looks after the platform. An admin has to make it a normal member before it can be deleted.'
        : null;
  const started = token ? online.store.sessionStarted(token) : undefined;
  return {
    blocked,
    proof: online.store.hasPassword(a) ? 'password' : 'recent-sign-in',
    recent: started !== undefined && Date.now() - started < RECENT_SIGN_IN_MS,
    ...(blocked ? { lines: [], kept: [] } : deletionLines(online, a)),
  };
}

/**
 * Delete an account, all of it or (if anything fails) none of it. The caller has checked who is asking;
 * `by` goes in the log, which keeps that a deletion happened but not whose account it was.
 */
export function deleteAccount(online: Online, a: Account, by: string): void {
  if (a.role !== 'member') throw new StoreError(403, 'A moderator’s or admin’s account cannot be deleted. Make it a member first.');
  if (a.name === NOBODY) throw new StoreError(404, 'No such account.');
  const db = online.store.db;
  db.exec('BEGIN IMMEDIATE');
  try {
    const plan = planFor(online, a.id);
    for (const c of plan.handOver) db.prepare('UPDATE classes SET owner_id = ? WHERE id = ?').run(c.to, c.id);
    for (const c of plan.close) {
      db.prepare('UPDATE agent_log SET class_id = NULL WHERE class_id = ?').run(c.id);
      db.prepare(`UPDATE audit SET target = 'class:deleted', detail = NULL WHERE target = ?`).run(`class:${c.id}`);
      db.prepare('DELETE FROM classes WHERE id = ?').run(c.id);
    }
    const nobody = nobodyId(online);
    for (const seat of plan.seats) erase(online, seat, nobody);
    erase(online, a.id, nobody);
    online.store.log(undefined, 'account-deleted', 'account:deleted', plan.seats.length ? `${by}; with ${plural(plan.seats.length, 'class seat')}` : by);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  // The write-ahead file still holds the old pages: fold it in and empty it.
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
}

function nobodyId(online: Online): number {
  const have = online.store.accountByName(NOBODY);
  if (have) return have.id;
  return Number(online.store.db.prepare(`INSERT INTO accounts (name, hash, role, suspended, created) VALUES (?, '!', 'member', 1, ?)`).run(NOBODY, new Date().toISOString()).lastInsertRowid);
}

/** One account's rows, table by table. Sessions, sign-ins, profile, memberships and the agent's log cascade. */
function erase(online: Online, id: number, nobody: number): void {
  const db = online.store.db;
  const run = (sql: string, ...values: Array<string | number>) => db.prepare(sql).run(...values);
  const { name } = db.prepare('SELECT name FROM accounts WHERE id = ?').get(id) as { name: string };

  // The forum: their posts go. A topic of theirs goes too, unless someone else wrote in it.
  run(`DELETE FROM forum_reports WHERE kind = 'post' AND target_id IN (SELECT id FROM forum_posts WHERE author_id = ?)`, id);
  run(`DELETE FROM forum_reports WHERE kind = 'topic' AND target_id IN (SELECT id FROM forum_topics WHERE author_id = ?)`, id);
  run('DELETE FROM forum_posts WHERE author_id = ?', id);
  run('DELETE FROM forum_topics WHERE author_id = ? AND NOT EXISTS (SELECT 1 FROM forum_posts p WHERE p.topic_id = forum_topics.id)', id);
  run(`UPDATE forum_topics SET author_id = ?, title = 'Deleted topic', project_id = NULL WHERE author_id = ?`, nobody, id);
  run('UPDATE forum_reports SET reporter_id = ? WHERE reporter_id = ?', nobody, id);

  // Projects, with their versions and gallery places.
  run('UPDATE projects SET copied_from = NULL WHERE copied_from IN (SELECT id FROM projects WHERE owner_id = ?)', id);
  run('DELETE FROM projects WHERE owner_id = ?', id);
  // PCB projects, with their files and history, and the folders they were in.
  run('DELETE FROM pcb_projects WHERE owner_id = ?', id);
  run('DELETE FROM pcb_folders WHERE owner_id = ?', id);

  // The parts library. A published part's id stays taken, so nobody else can publish an "update" to it.
  run('DELETE FROM reports WHERE part_id IN (SELECT id FROM parts WHERE owner_id = ?)', id);
  const published = db.prepare(`SELECT DISTINCT v.part_id AS id FROM versions v JOIN parts p ON p.id = v.part_id WHERE p.owner_id = ? AND v.status IN ('approved', 'removed')`).all(id) as Array<{ id: string }>;
  run('DELETE FROM versions WHERE part_id IN (SELECT id FROM parts WHERE owner_id = ?)', id);
  for (const p of published) run('UPDATE parts SET owner_id = ? WHERE id = ?', nobody, p.id);
  run('DELETE FROM parts WHERE owner_id = ?', id);
  run('UPDATE reports SET reporter_id = ? WHERE reporter_id = ?', nobody, id);
  run('UPDATE versions SET reviewer_id = ? WHERE reviewer_id = ?', nobody, id);

  // A school: its educators' accounts and classes carry on without it.
  run('UPDATE classes SET school_id = NULL WHERE school_id IN (SELECT id FROM schools WHERE owner_id = ?)', id);
  run('DELETE FROM schools WHERE owner_id = ?', id);
  run('UPDATE profiles SET created_by = NULL WHERE created_by = ?', id);

  // The log keeps what was done, not who this was.
  run('UPDATE audit SET actor_id = ? WHERE actor_id = ?', nobody, id);
  run(`UPDATE audit SET target = 'account:deleted' WHERE target = ? COLLATE NOCASE`, `account:${name}`);
  run(`UPDATE audit SET detail = NULL WHERE action LIKE 'class-%' AND detail = ? COLLATE NOCASE`, name);

  run('DELETE FROM accounts WHERE id = ?', id);
}
