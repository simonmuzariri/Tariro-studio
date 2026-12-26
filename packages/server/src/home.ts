/**
 * What someone sees first in Tariro Online: a learner's own work and classes, a teacher's classes and
 * who has been working, a school's teachers and classes. One call, so it opens at once.
 *
 * Nobody sees more here than on the pages behind it: teachers see their own students' projects
 * (as in a class's Activity), and a school sees counts, never a student's name or work.
 */
import type { Online } from './online.js';
import type { Account } from './store.js';

const DAYS = 14;

export interface HomeDay {
  /** YYYY-MM-DD, on the clock of whoever is looking. */
  day: string;
  /** Different projects saved that day. */
  projects: number;
}
export interface HomeProject {
  id: number;
  name: string;
  board: string | null;
  at: string;
  /** Whose it is (not said of one's own). */
  owner?: string;
  display?: string;
  classId?: number;
  className?: string;
}
export interface HomeClass {
  id: number;
  name: string;
  role: 'teacher' | 'student';
  status: 'active' | 'invited';
  /** Its teacher, by the name they show. */
  teacher: string;
  students: number;
  /** For its teachers and its school: */
  active?: number;
  invited?: number;
  shared?: number;
  lastWork?: string | null;
  code?: string;
}
export interface HomeView {
  days: HomeDay[];
  /** One's own projects online. */
  projects: number;
  recent: HomeProject[];
  classes: HomeClass[];
  /** A learner: what classmates shared lately. */
  shared?: HomeProject[];
  /** A teacher: */
  teaching?: { students: number; active: number; savedThisWeek: number; savedLastWeek: number; notStarted: Array<{ name: string; display: string; className: string; classId: number }>; work: HomeProject[] };
  /** A school (once approved): */
  school?: { code: string; educators: number; pending: Array<{ name: string; display: string }>; students: number; active: number; savedThisWeek: number; savedLastWeek: number };
}

export function homeView(online: Online, a: Account, tz = 0): HomeView {
  const db = online.store.db;
  const minutes = Number.isFinite(tz) ? Math.max(-840, Math.min(840, Math.round(tz))) : 0;
  const now = online.now().getTime();
  const shift = `${minutes >= 0 ? '+' : ''}${minutes} minutes`;
  const ago = (days: number) => new Date(now - days * 86_400_000).toISOString();
  const count = (sql: string, ...args: Array<number | string>) => (db.prepare(sql).get(...args) as { n: number }).n;
  /** Projects saved on each of the last days, by the accounts `who` selects. */
  const daysOf = (who: string, ...args: number[]): HomeDay[] => {
    const rows = db
      .prepare(
        `SELECT date(v.saved, ?) AS day, COUNT(DISTINCT v.project_id) AS projects FROM project_versions v JOIN projects p ON p.id = v.project_id
         WHERE p.deleted = 0 AND v.saved >= ? AND p.owner_id IN (${who}) GROUP BY day`,
      )
      .all(shift, ago(DAYS + 1), ...args) as unknown as HomeDay[];
    const by = new Map(rows.map((r) => [r.day, r.projects]));
    return Array.from({ length: DAYS }, (_, i) => {
      const day = new Date(now + minutes * 60_000 - (DAYS - 1 - i) * 86_400_000).toISOString().slice(0, 10);
      return { day, projects: by.get(day) ?? 0 };
    });
  };
  /** Different projects saved between two times, by the accounts `who` selects. */
  const saved = (who: string, from: string, to: string, ...args: number[]) =>
    count(`SELECT COUNT(DISTINCT v.project_id) AS n FROM project_versions v JOIN projects p ON p.id = v.project_id WHERE p.deleted = 0 AND v.saved >= ? AND v.saved < ? AND p.owner_id IN (${who})`, from, to, ...args);
  const activeOf = (who: string, ...args: number[]) =>
    count(`SELECT COUNT(DISTINCT p.owner_id) AS n FROM projects p WHERE p.deleted = 0 AND p.updated >= ? AND p.owner_id IN (${who})`, ago(7), ...args);
  const later = ago(-1);

  const members = `SELECT account_id FROM class_members WHERE class_id = ? AND role = 'student' AND status = 'active'`;
  const facts = (id: number) => ({
    active: activeOf(members, id),
    invited: count(`SELECT COUNT(*) AS n FROM class_members WHERE class_id = ? AND role = 'student' AND status = 'invited'`, id),
    shared: count('SELECT COUNT(*) AS n FROM class_gallery g JOIN projects p ON p.id = g.project_id WHERE g.class_id = ? AND p.deleted = 0', id),
    lastWork: (db.prepare(`SELECT MAX(p.updated) AS at FROM projects p WHERE p.deleted = 0 AND p.owner_id IN (${members})`).get(id) as { at: string | null }).at,
  });

  const profile = online.profile(a);
  const own = online.schoolOf(a);
  const view: HomeView = {
    days: daysOf('?', a.id),
    projects: count('SELECT COUNT(*) AS n FROM projects WHERE owner_id = ? AND deleted = 0', a.id),
    recent: db.prepare('SELECT id, name, board, updated AS at FROM projects WHERE owner_id = ? AND deleted = 0 ORDER BY updated DESC LIMIT 4').all(a.id) as unknown as HomeProject[],
    classes: (
      db
        .prepare(
          `SELECT c.id, c.name, c.code, m.role, m.status, COALESCE(o.display, oa.name) AS teacher,
             (SELECT COUNT(*) FROM class_members s WHERE s.class_id = c.id AND s.role = 'student' AND s.status = 'active') AS students
           FROM class_members m JOIN classes c ON c.id = m.class_id JOIN accounts oa ON oa.id = c.owner_id LEFT JOIN profiles o ON o.account_id = c.owner_id
           WHERE m.account_id = ? AND c.archived = 0 ORDER BY c.name COLLATE NOCASE`,
        )
        .all(a.id) as unknown as Array<HomeClass & { code: string }>
    ).map(({ code, ...c }) => (c.role === 'teacher' ? { ...c, code, ...facts(c.id) } : c)),
  };

  if (profile.kind === 'educator') {
    const mine = `SELECT s.account_id FROM class_members s JOIN class_members t ON t.class_id = s.class_id JOIN classes c ON c.id = s.class_id
      WHERE t.account_id = ? AND t.role = 'teacher' AND t.status = 'active' AND s.role = 'student' AND s.status = 'active' AND c.archived = 0`;
    view.days = daysOf(mine, a.id);
    view.teaching = {
      students: count(`SELECT COUNT(DISTINCT account_id) AS n FROM (${mine})`, a.id),
      active: activeOf(mine, a.id),
      savedThisWeek: saved(mine, ago(7), later, a.id),
      savedLastWeek: saved(mine, ago(14), ago(7), a.id),
      notStarted: db
        .prepare(
          `SELECT x.name, COALESCE(p.display, x.name) AS display, c.name AS className, c.id AS classId FROM class_members s JOIN class_members t ON t.class_id = s.class_id
           JOIN classes c ON c.id = s.class_id JOIN accounts x ON x.id = s.account_id LEFT JOIN profiles p ON p.account_id = x.id
           WHERE t.account_id = ? AND t.role = 'teacher' AND t.status = 'active' AND s.role = 'student' AND s.status = 'active' AND c.archived = 0
             AND NOT EXISTS (SELECT 1 FROM projects q WHERE q.owner_id = x.id AND q.deleted = 0)
           GROUP BY x.id ORDER BY s.added LIMIT 50`,
        )
        .all(a.id) as unknown as NonNullable<HomeView['teaching']>['notStarted'],
      work: db
        .prepare(
          `SELECT p.id, p.name, p.board, p.updated AS at, x.name AS owner, COALESCE(pr.display, x.name) AS display, MIN(c.id) AS classId, c.name AS className
           FROM projects p JOIN accounts x ON x.id = p.owner_id LEFT JOIN profiles pr ON pr.account_id = x.id
           JOIN class_members s ON s.account_id = x.id AND s.role = 'student' AND s.status = 'active' JOIN classes c ON c.id = s.class_id AND c.archived = 0
           JOIN class_members t ON t.class_id = c.id AND t.account_id = ? AND t.role = 'teacher' AND t.status = 'active'
           WHERE p.deleted = 0 GROUP BY p.id ORDER BY p.updated DESC LIMIT 6`,
        )
        .all(a.id) as unknown as HomeProject[],
    };
  } else if (own?.status === 'owner' && own.approved) {
    const all = `SELECT s.account_id FROM class_members s JOIN classes c ON c.id = s.class_id WHERE c.school_id = ? AND c.archived = 0 AND s.role = 'student' AND s.status = 'active'`;
    const people = db
      .prepare(`SELECT x.name, COALESCE(p.display, x.name) AS display, m.status FROM school_members m JOIN accounts x ON x.id = m.account_id LEFT JOIN profiles p ON p.account_id = x.id WHERE m.school_id = ? ORDER BY m.created`)
      .all(own.id) as Array<{ name: string; display: string; status: string }>;
    view.days = daysOf(all, own.id);
    view.classes = (
      db
        .prepare(
          `SELECT c.id, c.name, COALESCE(o.display, oa.name) AS teacher, (SELECT COUNT(*) FROM class_members s WHERE s.class_id = c.id AND s.role = 'student' AND s.status = 'active') AS students
           FROM classes c JOIN accounts oa ON oa.id = c.owner_id LEFT JOIN profiles o ON o.account_id = c.owner_id WHERE c.school_id = ? AND c.archived = 0 ORDER BY c.name COLLATE NOCASE`,
        )
        .all(own.id) as unknown as Array<Omit<HomeClass, 'role' | 'status'>>
    ).map((c) => ({ ...c, role: 'teacher', status: 'active', ...facts(c.id) }));
    view.school = {
      code: (db.prepare('SELECT code FROM schools WHERE id = ?').get(own.id) as { code: string }).code,
      educators: people.filter((p) => p.status === 'active').length,
      pending: people.filter((p) => p.status === 'pending').map(({ name, display }) => ({ name, display })),
      students: count(`SELECT COUNT(DISTINCT account_id) AS n FROM (${all})`, own.id),
      active: activeOf(all, own.id),
      savedThisWeek: saved(all, ago(7), later, own.id),
      savedLastWeek: saved(all, ago(14), ago(7), own.id),
    };
  } else {
    view.shared = db
      .prepare(
        `SELECT p.id, p.name, p.board, MAX(g.shared) AS at, x.name AS owner, COALESCE(pr.display, x.name) AS display, c.id AS classId, c.name AS className
         FROM class_gallery g JOIN projects p ON p.id = g.project_id JOIN accounts x ON x.id = p.owner_id LEFT JOIN profiles pr ON pr.account_id = x.id
         JOIN classes c ON c.id = g.class_id AND c.archived = 0 JOIN class_members m ON m.class_id = c.id AND m.account_id = ? AND m.status = 'active'
         WHERE p.deleted = 0 AND g.hidden = 0 AND p.owner_id <> ? GROUP BY p.id ORDER BY at DESC LIMIT 6`,
      )
      .all(a.id, a.id) as unknown as HomeProject[];
  }
  return view;
}
