import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { LESSONS } from '@tariro-studio/core';
import { Copy, Plus } from '../ui/icons';
import { useLearning } from '../learn/learning';
import { api, linkClassCode, when, type Me } from './api';
import { BoardThumb } from './BoardThumb';
import { Avatar, Keycaps } from './people';
import { Note, useNote } from './SignIn';

/** What the server answers for each kind of account (packages/server/src/home.ts). */
interface HomeDay {
  day: string;
  projects: number;
}
interface HomeProject {
  id: number;
  name: string;
  board: string | null;
  at: string;
  owner?: string;
  display?: string;
  classId?: number;
  className?: string;
}
interface HomeClass {
  id: number;
  name: string;
  role: 'teacher' | 'student';
  status: 'active' | 'invited';
  teacher: string;
  students: number;
  live: boolean;
  active?: number;
  invited?: number;
  shared?: number;
  lastWork?: string | null;
  code?: string;
}
export interface HomeData {
  days: HomeDay[];
  projects: number;
  recent: HomeProject[];
  classes: HomeClass[];
  shared?: HomeProject[];
  teaching?: { students: number; active: number; savedThisWeek: number; savedLastWeek: number; notStarted: Array<{ name: string; display: string; className: string; classId: number }>; work: HomeProject[] };
  school?: { code: string; educators: number; pending: Array<{ name: string; display: string }>; students: number; active: number; savedThisWeek: number; savedLastWeek: number };
}

export interface HomeActions {
  me: Me;
  /** Open someone's online project in the app. */
  openProject(id: number): void;
  onClass(id: number): void;
  onTab(tab: 'projects' | 'classes' | 'school'): void;
  /** Join (a learner) or start (a teacher) the live lesson of a class. */
  onLive(id: number, name: string, role: 'teacher' | 'student'): void;
  onLesson(id: string): void;
  onNew(): void;
}

/**
 * The first page of Tariro Online, for whoever is looking: a learner picks up where they stopped, a
 * teacher sees who has been working, a school sees its classes. Every number is the server's.
 */
export function HomePage(actions: HomeActions) {
  const { me } = actions;
  const [data, setData] = useState<HomeData | null>(null);
  const { note, run } = useNote();
  const load = useCallback(() => void run(async () => setData(await api<HomeData>('GET', `/api/home?tz=${-new Date().getTimezoneOffset()}`))), [run]);
  useEffect(() => load(), [load]);
  // A lesson going live, or a student saving, shows up while the page is open.
  useEffect(() => {
    const t = setInterval(() => void api<HomeData>('GET', `/api/home?tz=${-new Date().getTimezoneOffset()}`).then(setData, () => undefined), 20_000);
    return () => clearInterval(t);
  }, []);
  const props = { ...actions, load, run };
  return (
    <div className="ol-page oh" data-testid="ol-home" data-kind={me.kind}>
      <Note note={note} />
      {data ? me.kind === 'educator' ? <TeacherHome {...props} data={data} /> : me.kind === 'school' ? <SchoolHome {...props} data={data} /> : <LearnerHome {...props} data={data} /> : !note && <p className="ol-empty">Loading…</p>}
    </div>
  );
}

type Part = HomeActions & { data: HomeData; load: () => void; run: ReturnType<typeof useNote>['run'] };

// ───────────────────────────── the learner

function LearnerHome({ me, data, run, load, openProject, onClass, onTab, onLive, onLesson, onNew }: Part) {
  const [last, ...others] = data.recent;
  const live = data.classes.find((c) => c.live && c.status === 'active');
  const { progress } = useLearning();
  const done = LESSONS.filter((l) => progress.lessons[l.id]?.completedAt).length;
  // The lesson they are in the middle of, else the first one not done.
  const next = LESSONS.find((l) => progress.lessons[l.id] && !progress.lessons[l.id]!.completedAt) ?? LESSONS.find((l) => !progress.lessons[l.id]?.completedAt);
  const started = !!next && !!progress.lessons[next.id];
  const daysActive = data.days.filter((d) => d.projects > 0).length;
  return (
    <>
      <PageHead title="Your work" sub={last ? `${count(data.projects, 'project')} saved online` : 'Everything you save online is here, on any computer you sign in on'}>
        <button type="button" className="btn" onClick={onNew} data-testid="ol-home-new">
          <Plus className="icon sm" aria-hidden="true" /> New project
        </button>
      </PageHead>

      {live && (
        <section className="oh-live" aria-label="Live lesson" data-testid="ol-home-live">
          <span>
            <b>{live.name} is live now</b>
            <small>{live.teacher} is teaching</small>
          </span>
          <button type="button" className="btn primary" onClick={() => onLive(live.id, live.name, live.role)}>
            Join the lesson
          </button>
        </section>
      )}

      <div className="oh-grid lead">
        <section className="oh-card oh-continue" aria-label="Continue">
          {last ? (
            <>
              <BoardThumb board={last.board} />
              <div className="oh-continue-text">
                <small>Continue</small>
                <h4>{last.name}</h4>
                <p>Saved {when(last.at)}</p>
                <button type="button" className="btn primary" onClick={() => openProject(last.id)} data-testid="ol-home-continue">
                  Open project
                </button>
              </div>
            </>
          ) : (
            <>
              <BoardThumb board="malkon-one" />
              <div className="oh-continue-text">
                <h4>Make your first project</h4>
                <p>Start with a lesson, or open an example from the File menu. Save it online and it waits for you here.</p>
                <button type="button" className="btn primary" onClick={onNew}>
                  Start a project
                </button>
              </div>
            </>
          )}
        </section>

        <section className="oh-card" aria-label="Lessons">
          <CardHead title="Lessons" aside={`${done} of ${LESSONS.length} done`} />
          <div className="oh-meter" role="img" aria-label={`${done} of ${LESSONS.length} lessons done`}>
            {LESSONS.map((l) => (
              <i key={l.id} className={progress.lessons[l.id]?.completedAt ? 'on' : ''} />
            ))}
          </div>
          {next ? (
            <div className="oh-next">
              <small>{started ? 'You are in the middle of' : 'Next'}</small>
              <b>{next.title}</b>
              <p>{next.summary}</p>
              <button type="button" className="btn small" onClick={() => onLesson(next.id)} data-testid="ol-home-lesson">
                {started ? 'Carry on' : 'Start lesson'} <span className="oh-min">{next.minutes} min</span>
              </button>
            </div>
          ) : (
            <p className="oh-quiet">You have finished every lesson. Make something of your own next.</p>
          )}
        </section>
      </div>

      <section className="oh-card" aria-label="The last two weeks">
        <CardHead title="The last two weeks" aside={daysActive ? `You saved work on ${count(daysActive, 'day')}` : 'A light comes on for each day you save work'} />
        <LedRow days={data.days} />
      </section>

      <div className="oh-grid even">
        <section className="oh-card" aria-label="Recent projects">
          <CardHead title="Recent projects">
            <button type="button" className="link-btn" onClick={() => onTab('projects')}>
              All projects
            </button>
          </CardHead>
          {others.length ? <WorkList list={others} onOpen={openProject} /> : <p className="oh-quiet">{last ? 'Your other projects will be listed here.' : 'Nothing saved yet.'}</p>}
        </section>
        <section className="oh-card" aria-label="Your classes">
          <CardHead title="Your classes">
            {data.classes.length > 0 && (
              <button type="button" className="link-btn" onClick={() => onTab('classes')}>
                All classes
              </button>
            )}
          </CardHead>
          {data.classes.length > 0 && (
            <ul className="oh-list">
              {data.classes.map((c) => (
                <li key={c.id} data-testid="ol-home-class">
                  <ClassTile name={c.name} />
                  <span className="oh-main">
                    <b>{c.name}</b>
                    <small>{c.status === 'invited' ? `${c.teacher} invited you` : c.teacher}</small>
                  </span>
                  {c.status === 'invited' ? (
                    <button type="button" className="btn small primary" onClick={() => void run(() => api('POST', `/api/classes/${c.id}/accept`)).then(load)}>
                      Accept
                    </button>
                  ) : (
                    <button type="button" className="btn small" onClick={() => onClass(c.id)}>
                      Open
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {!data.classes.length && (me.kind === 'student' ? <JoinClass run={run} onJoined={onClass} /> : <p className="oh-quiet">Classes are for students and educators.</p>)}
        </section>
      </div>

      {!!data.shared?.length && (
        <section aria-label="New from your classmates">
          <h4 className="oh-title">New from your classmates</h4>
          <ul className="oh-shelf">
            {data.shared.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => openProject(p.id)}>
                  <BoardThumb board={p.board} />
                  <span>
                    <b>{p.name}</b>
                    <small>
                      {p.display}, {p.className}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function JoinClass({ run, onJoined }: { run: Part['run']; onJoined: (id: number) => void }) {
  const [code, setCode] = useState(linkClassCode);
  return (
    <form
      className="oh-join"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => onJoined((await api<{ id: number }>('POST', '/api/classes/join', { code })).id));
      }}
    >
      <p className="oh-quiet">Has your teacher given you a class code? Enter it to see the class’s projects and join live lessons.</p>
      <div className="ol-inline-form">
        <input className="ol-input ol-code-input" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Class code" aria-label="Class code from your teacher" maxLength={12} required />
        <button type="submit" className="btn">
          Join class
        </button>
      </div>
    </form>
  );
}

// ───────────────────────────── the teacher

function TeacherHome({ me, data, run, openProject, onClass, onLive, onTab }: Part) {
  const t = data.teaching ?? { students: 0, active: 0, savedThisWeek: 0, savedLastWeek: 0, notStarted: [], work: [] };
  const [name, setName] = useState('');
  const classes = data.classes.filter((c) => c.status === 'active');
  const waiting = classes.reduce((n, c) => n + (c.invited ?? 0), 0);
  const create = (
    <form
      className="ol-inline-form"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => onClass((await api<{ id: number }>('POST', '/api/classes', { name })).id));
      }}
    >
      <input className="ol-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="New class, e.g. Form 2 Robotics" aria-label="Name of the new class" maxLength={80} required data-testid="ol-home-class-name" />
      <button type="submit" className={classes.length ? 'btn' : 'btn primary'} data-testid="ol-home-class-create">
        <Plus className="icon sm" aria-hidden="true" /> Create class
      </button>
    </form>
  );
  if (!classes.length)
    return (
      <>
        <PageHead title="Your classes" sub={me.school?.status === 'active' ? me.school.name : 'Create a class, and everything your students make shows up here'} />
        <section className="oh-card oh-first">
          <h4>Start with one class</h4>
          <p>Name it, then give your students its code. They type it when they sign up, or under Classes. You see what they save, and you can teach them live.</p>
          {create}
          <ol className="oh-steps">
            <li>
              <b>Name the class</b>
              <span>One for each group you teach</span>
            </li>
            <li>
              <b>Share its code</b>
              <span>Read it out, or send the link</span>
            </li>
            <li>
              <b>See their work here</b>
              <span>Open any student’s project with one click</span>
            </li>
          </ol>
        </section>
      </>
    );
  return (
    <>
      <PageHead title="This week in your classes" {...(me.school?.status === 'active' ? { sub: me.school.name } : {})}>
        {create}
      </PageHead>
      <Figures
        items={[
          { label: 'Students', value: t.students, note: `in ${count(classes.length, 'class', 'classes')}` },
          { label: 'Working this week', value: t.active, note: t.students ? `of ${count(t.students, 'student')}` : 'no students yet' },
          { label: 'Projects saved this week', value: t.savedThisWeek, note: change(t.savedThisWeek, t.savedLastWeek) },
        ]}
      />
      <div className="oh-grid lead">
        <section className="oh-card" aria-label="Projects saved each day">
          <CardHead title="Projects your students saved" aside="Each day, last two weeks" />
          <DayChart days={data.days} />
        </section>
        <section className="oh-card" aria-label="Latest work">
          <CardHead title="Latest work" />
          {t.work.length ? <WorkList list={t.work} onOpen={openProject} people /> : <p className="oh-quiet">When a student saves a project online, it is here. Open it to see what they made.</p>}
        </section>
      </div>

      <section className="oh-card flush" aria-label="Classes">
        <CardHead title="Classes">
          <button type="button" className="link-btn" onClick={() => onTab('classes')}>
            All classes
          </button>
        </CardHead>
        <ClassTable
          classes={classes}
          action={(c) => (
            <>
              <button type="button" className="btn small" onClick={() => onClass(c.id)} data-testid="ol-home-class-open">
                Open
              </button>
              <button type="button" className="btn small" onClick={() => onLive(c.id, c.name, 'teacher')}>
                {c.live ? 'Back to live' : 'Go live'}
              </button>
            </>
          )}
          code
        />
      </section>

      {(t.notStarted.length > 0 || waiting > 0) && (
        <section className="oh-card" aria-label="Who may need help">
          <CardHead title="Who may need help" />
          {waiting > 0 && <p className="oh-quiet">{count(waiting, 'invited student has', 'invited students have')} not accepted yet. They accept under Classes.</p>}
          {t.notStarted.length > 0 && (
            <>
              <p className="oh-quiet">{count(t.notStarted.length, 'student has', 'students have')} not saved a project online yet:</p>
              <ul className="oh-people">
                {t.notStarted.slice(0, 12).map((s) => (
                  <li key={s.name}>
                    <button type="button" onClick={() => onClass(s.classId)} aria-label={`${s.display}, ${s.className}: open the class`}>
                      <Avatar name={s.name} display={s.display} size={24} />
                      {s.display}
                      <small>{s.className}</small>
                    </button>
                  </li>
                ))}
                {t.notStarted.length > 12 && <li className="oh-quiet">and {t.notStarted.length - 12} more</li>}
              </ul>
            </>
          )}
        </section>
      )}
    </>
  );
}

// ───────────────────────────── the school

function SchoolHome({ me, data, run, load, onTab }: Part) {
  const s = data.school;
  if (!s)
    return (
      <>
        <PageHead title={me.school?.name ?? 'Your school'} sub="Waiting for approval" />
        <section className="oh-card oh-first" data-testid="ol-home-waiting">
          <h4>Omorfo Tech Labs is checking your school</h4>
          <p>We approve every school by hand, so that nobody can pose as one. Your school’s code and this page open once that is done. You can use Tariro Studio in the meantime.</p>
          <ol className="oh-steps">
            <li>
              <b>We approve the school</b>
              <span>Nothing for you to do</span>
            </li>
            <li>
              <b>Give teachers the school code</b>
              <span>They sign up as educators and enter it</span>
            </li>
            <li>
              <b>See your classes here</b>
              <span>Every class, and how much is going on in it</span>
            </li>
          </ol>
        </section>
      </>
    );
  const decide = (name: string, approve: boolean) => void run(() => api('POST', `/api/school/members/${name}`, { approve })).then(load);
  return (
    <>
      <PageHead title={me.school!.name} sub="Your teachers and their classes, this week" />
      {s.pending.length > 0 && (
        <section className="oh-card oh-ask" aria-label="Teachers asking to join" data-testid="ol-home-pending">
          <CardHead title={`${count(s.pending.length, 'teacher asks', 'teachers ask')} to join`} />
          <ul className="oh-list">
            {s.pending.map((p) => (
              <li key={p.name}>
                <Avatar name={p.name} display={p.display} />
                <span className="oh-main">
                  <b>{p.display}</b>
                  <small>{p.name}</small>
                </span>
                <button type="button" className="btn small primary" onClick={() => decide(p.name, true)}>
                  Approve
                </button>
                <button type="button" className="btn small ghost" onClick={() => decide(p.name, false)}>
                  Decline
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Figures
        items={[
          { label: 'Teachers', value: s.educators, note: count(data.classes.length, 'class', 'classes') },
          { label: 'Students', value: s.students, note: s.students ? `${s.active} working this week` : 'none yet' },
          { label: 'Projects saved this week', value: s.savedThisWeek, note: change(s.savedThisWeek, s.savedLastWeek) },
        ]}
      />
      <div className="oh-grid lead">
        <section className="oh-card" aria-label="Projects saved each day">
          <CardHead title="Projects students saved" aside="Each day, last two weeks" />
          <DayChart days={data.days} />
        </section>
        <section className="ol-board oh-code" aria-label="School code">
          <div className="ol-board-main">
            <span className="ol-board-label">School code</span>
            <Keycaps code={s.code} small />
            <span className="ol-board-hint">Teachers enter it to ask to join. You approve each one</span>
            <button type="button" className="btn small ol-on-board" onClick={() => void navigator.clipboard?.writeText(s.code)}>
              <Copy className="icon sm" aria-hidden="true" /> Copy code
            </button>
          </div>
        </section>
      </div>
      <section className="oh-card flush" aria-label="Classes">
        <CardHead title="Classes">
          <button type="button" className="link-btn" onClick={() => onTab('school')}>
            Teachers and settings
          </button>
        </CardHead>
        {data.classes.length ? <ClassTable classes={data.classes} teacher /> : <p className="oh-quiet pad">No classes yet. Once a teacher has joined, the classes they create are listed here.</p>}
      </section>
    </>
  );
}

// ───────────────────────────── the pieces

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** This week beside the week before, in words. */
function change(now: number, before: number): string {
  if (!before) return now ? 'none the week before' : 'none last week either';
  if (now === before) return 'the same as last week';
  return `${Math.abs(now - before)} ${now > before ? 'more' : 'fewer'} than last week`;
}

function PageHead({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <header className="oh-head">
      <div>
        <h3>{title}</h3>
        {sub && <p>{sub}</p>}
      </div>
      {children}
    </header>
  );
}

function CardHead({ title, aside, children }: { title: string; aside?: string; children?: ReactNode }) {
  return (
    <header className="oh-card-head">
      <h4>{title}</h4>
      {aside && <small>{aside}</small>}
      {children}
    </header>
  );
}

function Figures({ items }: { items: Array<{ label: string; value: number; note: string }> }) {
  return (
    <dl className="oh-figures" data-testid="ol-home-figures">
      {items.map((i) => (
        <div key={i.label}>
          <dt>{i.label}</dt>
          <dd>{i.value}</dd>
          <dd className="note">{i.note}</dd>
        </div>
      ))}
    </dl>
  );
}

const dayName = (day: string, style: 'short' | 'long' = 'short') => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, style === 'long' ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short' });

/** A learner's two weeks as a row of LEDs on a circuit board: lit on the days they saved work. */
function LedRow({ days }: { days: HomeDay[] }) {
  return (
    <ol className="oh-leds" data-testid="ol-home-days">
      {days.map((d, i) => {
        const said = `${dayName(d.day, 'long')}: ${d.projects ? `${count(d.projects, 'project')} saved` : 'nothing saved'}`;
        return (
          <li key={d.day} className={`${d.projects ? 'on' : ''}${i === days.length - 1 ? ' today' : ''}`} title={said} aria-label={said}>
            <i aria-hidden="true" />
            <span aria-hidden="true">{i === days.length - 1 ? 'Today' : dayName(d.day)}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Projects saved each day: plain bars, today's in the accent, on a scale that starts at zero. */
function DayChart({ days }: { days: HomeDay[] }) {
  const most = Math.max(...days.map((d) => d.projects));
  // A round top with whole-number lines, never fewer than 4.
  const step = most <= 4 ? 1 : most <= 10 ? 2 : most <= 20 ? 5 : 10 ** Math.floor(Math.log10(most)) / (most / 10 ** Math.floor(Math.log10(most)) > 5 ? 0.5 : 2);
  const top = Math.max(4, Math.ceil(most / step) * step);
  const lines = Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step);
  return (
    <figure className="oh-chart" data-testid="ol-home-chart">
      <div className="oh-plot">
        {lines.map((v) => (
          <span key={v} className="line" style={{ bottom: `${(v / top) * 100}%` }}>
            <em>{v}</em>
          </span>
        ))}
        <ol>
          {days.map((d, i) => {
            const said = `${dayName(d.day, 'long')}: ${count(d.projects, 'project')}`;
            return (
              <li key={d.day} className={i === days.length - 1 ? 'today' : ''} aria-label={said} data-tip={said}>
                {d.projects > 0 && <i style={{ height: `${(d.projects / top) * 100}%` }} />}
              </li>
            );
          })}
        </ol>
      </div>
      <div className="oh-axis" aria-hidden="true">
        {days.map((d, i) => (
          <span key={d.day}>{i === days.length - 1 ? 'Today' : dayName(d.day)}</span>
        ))}
      </div>
      {!most && <figcaption>Nothing saved in the last two weeks.</figcaption>}
    </figure>
  );
}

function WorkList({ list, onOpen, people }: { list: HomeProject[]; onOpen: (id: number) => void; people?: boolean }) {
  return (
    <ul className="oh-list" data-testid="ol-home-work">
      {list.map((p) => (
        <li key={p.id}>
          <button type="button" className="oh-row" onClick={() => onOpen(p.id)} aria-label={`Open ${p.name}${people ? ` by ${p.display}` : ''}`}>
            {people ? <Avatar name={p.owner!} display={p.display!} /> : <BoardThumb board={p.board} small />}
            <span className="oh-main">
              <b>{p.name}</b>
              <small>{people ? `${p.display}, ${p.className}` : `Saved ${when(p.at)}`}</small>
            </span>
            {people && <time dateTime={p.at}>{when(p.at)}</time>}
          </button>
        </li>
      ))}
    </ul>
  );
}

function ClassTile({ name }: { name: string }) {
  return (
    <span className="ol-class-tile" aria-hidden="true">
      {name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0])
        .join('')
        .toUpperCase()}
    </span>
  );
}

function ClassTable({ classes, action, teacher, code }: { classes: HomeClass[]; action?: (c: HomeClass) => ReactNode; teacher?: boolean; code?: boolean }) {
  return (
    <div className="oh-table-wrap">
      <table className="oh-table" data-testid="ol-home-classes">
        <thead>
          <tr>
            <th scope="col">Class</th>
            <th scope="col" className="num">
              Students
            </th>
            <th scope="col">Working this week</th>
            <th scope="col">Last saved work</th>
            {code && <th scope="col">Code</th>}
            {action && (
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {classes.map((c) => (
            <tr key={c.id}>
              <th scope="row">
                <b>{c.name}</b>
                {teacher && <small>{c.teacher}</small>}
                {c.live && (
                  <span className="ol-live">
                    <i aria-hidden="true" /> Live now
                  </span>
                )}
              </th>
              <td className="num" data-label="Students">
                {c.students}
              </td>
              <td data-label="Working this week">
                {c.students ? (
                  <span className="oh-share">
                    <span className="track" aria-hidden="true">
                      <i style={{ width: `${((c.active ?? 0) / c.students) * 100}%` }} />
                    </span>
                    {c.active} of {c.students}
                  </span>
                ) : (
                  <span className="oh-quiet">No students yet</span>
                )}
              </td>
              <td data-label="Last saved work">{c.lastWork ? when(c.lastWork) : <span className="oh-quiet">Nothing yet</span>}</td>
              {code && (
                <td data-label="Code">
                  <code>{c.code}</code>
                </td>
              )}
              {action && <td className="act">{action(c)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
