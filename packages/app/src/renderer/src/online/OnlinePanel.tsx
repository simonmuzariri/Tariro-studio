import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { decodeProject, encodeProject, type Project } from '@tariro-studio/core';
import { ArrowLeft, Bot, CloudOff, CloudUser, Copy, FolderOpen, GraduationCap, Plus, RotateCw, Save, Trash2, X } from '../ui/icons';
import { api, linkClassCode, online, onlineIds, SERVICES, useOnline, when, type ClassSummary, type Me, type ProjectSummary, type Service } from './api';
import { lesson } from './lesson';
import { Avatar, Keycaps } from './people';
import './online.css';

interface Props {
  project: Project;
  /** Open a project in the app (asks first if there is unsaved work). */
  onOpen: (project: Project) => void;
  onClose: () => void;
}
type View = { tab: 'projects' | 'classes' | 'forum' | 'school' | 'moderation' } | { tab: 'class'; id: number } | { tab: 'topic'; id: number } | { tab: 'category'; id: string };

/** A line saying what happened, or what went wrong. */
function useNote() {
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const run = useCallback(async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn();
      if (done) setNote({ text: done });
      return true;
    } catch (e) {
      setNote({ text: e instanceof Error ? e.message : String(e), bad: true });
      return false;
    }
  }, []);
  return { note, setNote, run };
}
function Note({ note }: { note: { text: string; bad?: boolean } | null }) {
  return note ? (
    <p className={`pc-note${note.bad ? ' bad' : ''}`} role="status" data-testid="ol-note">
      {note.text}
    </p>
  ) : null;
}

export function OnlinePanel({ project, onOpen, onClose }: Props) {
  const { me, mode, server, reachable } = useOnline();
  const [changing, setChanging] = useState(false);
  const needServer = mode === 'app' && (changing || !server || reachable === false);
  const [view, setView] = useState<View>({ tab: linkClassCode ? 'classes' : 'projects' });
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  const tabs: Array<[View['tab'], string]> = me
    ? [
        ['projects', 'My projects'],
        ['classes', 'Classes'],
        ['forum', 'Forum'],
        ...(me.school?.status === 'owner' ? [['school', 'School'] as [View['tab'], string]] : []),
        ...(me.role !== 'member' ? [['moderation', 'Moderation'] as [View['tab'], string]] : []),
      ]
    : [];
  const top = view.tab === 'class' ? 'classes' : view.tab === 'topic' || view.tab === 'category' ? 'forum' : view.tab;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="modal ol-panel" role="dialog" aria-label="Tariro Online" data-testid="online-panel">
        <header className="ol-head">
          <h2>
            <CloudUser className="icon" aria-hidden="true" /> Tariro Online
          </h2>
          {me && (
            <nav className="ol-tabs" aria-label="Tariro Online">
              {tabs.map(([t, label]) => (
                <button key={t} type="button" className={`ol-tab${top === t ? ' on' : ''}`} onClick={() => setView({ tab: t } as View)} data-testid={`ol-tab-${t}`}>
                  {label}
                </button>
              ))}
            </nav>
          )}
          {me && (
            <span className="ol-me" data-testid="ol-me">
              <Avatar name={me.name} display={me.display} size={28} />
              <span className="ol-me-name">
                {me.display}
                <small>{me.seat ? 'Class seat' : me.kind[0]!.toUpperCase() + me.kind.slice(1)}</small>
              </span>
              <button type="button" className="btn small ghost" onClick={() => void online.signOut()} data-testid="ol-signout">
                Sign out
              </button>
            </span>
          )}
          <button type="button" className="btn ghost icon-only" onClick={onClose} aria-label="Close" data-testid="ol-close">
            <X className="icon" />
          </button>
        </header>
        <div className="ol-body">
          {needServer ? (
            <ServerStep onStart={() => setChanging(true)} onDone={() => setChanging(false)} />
          ) : mode === 'app' && reachable === undefined ? (
            <p className="ol-empty" data-testid="ol-connecting">
              Connecting to {server}…
            </p>
          ) : !me ? (
            <>
              <Auth />
              {mode === 'app' && (
                <p className="ol-server-line" data-testid="ol-server-line">
                  Server: {server.replace(/^https?:\/\//, '')}{' '}
                  <button type="button" className="link-btn" onClick={() => setChanging(true)} data-testid="ol-change-server">
                    Change
                  </button>
                </p>
              )}
            </>
          ) : view.tab === 'projects' ? (
            <Projects me={me} project={project} onOpen={onOpen} />
          ) : view.tab === 'classes' ? (
            <Classes me={me} onClass={(id) => setView({ tab: 'class', id })} />
          ) : view.tab === 'class' ? (
            <ClassPage me={me} id={view.id} onBack={() => setView({ tab: 'classes' })} onOpen={onOpen} onClose={onClose} />
          ) : view.tab === 'forum' ? (
            <Forum me={me} onCategory={(id) => setView({ tab: 'category', id })} />
          ) : view.tab === 'category' ? (
            <Category me={me} id={view.id} onBack={() => setView({ tab: 'forum' })} onTopic={(id) => setView({ tab: 'topic', id })} />
          ) : view.tab === 'topic' ? (
            <Topic me={me} id={view.id} onBack={() => setView({ tab: 'forum' })} onOpen={onOpen} />
          ) : view.tab === 'school' ? (
            <School />
          ) : (
            <Moderation />
          )}
        </div>
      </section>
    </div>
  );
}

// ───────────────────────────── the server (desktop and phone apps)

/** Which Tariro server to use: asked once in the desktop and phone apps, kept on this device. */
function ServerStep({ onStart, onDone }: { onStart: () => void; onDone: () => void }) {
  const { server, reachable } = useOnline();
  const [address, setAddress] = useState(server.replace(/^https:\/\//, ''));
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const { note, setNote, run } = useNote();
  // Opened with a saved server that does not answer (before the learner tries an address here).
  useEffect(() => {
    if (!tried && server && reachable === false) setNote({ text: `${server} cannot be reached. Check that this device is on the network, or change the address.`, bad: true });
  }, [tried, server, reachable, setNote]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    setBusy(true);
    // Stay on this form while the address is checked, so what went wrong is shown here.
    onStart();
    void run(() => online.setServer(address)).then((ok) => {
      setBusy(false);
      if (ok) onDone();
    });
  };
  return (
    <form className="ol-auth" onSubmit={submit} data-testid="ol-server">
      <h3>Connect to Tariro Online</h3>
      <p className="ol-muted">Sign in to keep your projects online, join your class and its live lessons, and use the forum. Your teacher or school gives you the server’s address. Tariro Studio works without it.</p>
      <label className="ol-field">
        <span>Server address</span>
        <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="tariro.example.org or http://192.168.1.20:8787" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} required maxLength={200} data-testid="ol-server-address" />
      </label>
      <Note note={note} />
      <div className="ol-row">
        <button type="submit" className="btn primary" disabled={busy} data-testid="ol-server-connect">
          {busy ? 'Connecting…' : 'Connect'}
        </button>
        {server && reachable === false && (
          <button type="button" className="btn" onClick={() => void online.check()} data-testid="ol-server-retry">
            Try again
          </button>
        )}
      </div>
    </form>
  );
}

// ───────────────────────────── signing in and up

/** The sign-in services' own marks, as their sign-in button guidelines ask. */
const GoogleMark = () => (
  <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
);
const GitHubMark = () => (
  <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
    <path
      fill="currentColor"
      d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"
    />
  </svg>
);

const FacebookMark = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <circle cx="12" cy="12" r="12" fill="#0866FF" />
    <path fill="#fff" d="M16.67 15.47 17.2 12h-3.33V9.75c0-.95.47-1.87 1.96-1.87h1.51V4.92s-1.37-.23-2.69-.23c-2.74 0-4.53 1.66-4.53 4.67V12H7.08v3.47h3.04v8.39a12.1 12.1 0 0 0 3.75 0v-8.39h2.8Z" />
  </svg>
);
const MARKS: Record<Service, () => ReactNode> = { google: GoogleMark, facebook: FacebookMark, github: GitHubMark };

/** "Continue with Google / Facebook / GitHub", for those the server has set up (13 and over). */
function ProviderButtons() {
  const { providers, waiting } = useOnline();
  const { note, run } = useNote();
  const on = (Object.keys(SERVICES) as Service[]).filter((p) => providers[p]);
  if (!on.length) return null;
  if (waiting)
    return (
      <div className="ol-providers" data-testid="ol-waiting">
        <p className="ol-muted">Finish signing in with {SERVICES[waiting]} in your browser. Tariro Studio carries on by itself when you are done.</p>
        <button type="button" className="btn" onClick={() => online.cancelWaiting()} data-testid="ol-waiting-cancel">
          Cancel
        </button>
      </div>
    );
  return (
    <div className="ol-providers">
      {on.map((p) => {
        const Mark = MARKS[p];
        return (
          <button key={p} type="button" className="btn ol-provider" onClick={() => void run(() => online.signInWith(p))} data-testid={`ol-${p}`}>
            <Mark />
            Continue with {SERVICES[p]}
          </button>
        );
      })}
      <Note note={note} />
      <small className="ol-muted">For 13 and over. Under 13: a username and your teacher’s class code.</small>
      <div className="ol-or" aria-hidden="true">
        <span>or with your email</span>
      </div>
    </div>
  );
}

/** A forgotten password: a link by email, when the server can send one. */
function Forgot({ onBack }: { onBack: () => void }) {
  const { providers } = useOnline();
  const [email, setEmail] = useState('');
  const { note, run } = useNote();
  return (
    <form
      className="ol-auth"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => online.forgot(email.trim()), 'If an account uses that email, a link to choose a new password is on its way. It works for an hour.');
      }}
      data-testid="ol-forgot-form"
    >
      <h3>Forgotten your password?</h3>
      {providers.reset ? (
        <p className="ol-muted">Enter the email of your account. We send you a link to choose a new password.</p>
      ) : (
        <p className="ol-muted">This server cannot send emails. Ask your teacher or the person who runs it to reset your password.</p>
      )}
      {providers.reset && (
        <label className="ol-field">
          Email
          <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="email" required maxLength={254} data-testid="ol-forgot-email" />
        </label>
      )}
      <Note note={note} />
      <div className="ol-row">
        {providers.reset && (
          <button type="submit" className="btn primary" data-testid="ol-forgot-submit">
            Send the link
          </button>
        )}
        <button type="button" className="btn" onClick={onBack} data-testid="ol-forgot-back">
          Back to sign in
        </button>
      </div>
    </form>
  );
}

/** Whole years since a date (to show the under-13 rule as the date is entered; the server decides). */
function yearsSince(iso: string): number {
  const d = new Date(iso);
  const now = new Date();
  let y = now.getFullYear() - d.getFullYear();
  if (now.getMonth() < d.getMonth() || (now.getMonth() === d.getMonth() && now.getDate() < d.getDate())) y--;
  return y;
}

export function Auth() {
  const [mode, setMode] = useState<'in' | 'up'>(linkClassCode ? 'up' : 'in');
  const [kind, setKind] = useState<'student' | 'educator' | 'school'>('student');
  const [f, setF] = useState({ name: '', password: '', dob: '', display: '', classCode: linkClassCode, schoolName: '', email: '' });
  const [forgot, setForgot] = useState(false);
  const { note, run } = useNote();
  const field = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  const age = f.dob ? yearsSince(f.dob) : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(() =>
      mode === 'in'
        ? online.signIn(f.name.trim(), f.password)
        : online.signUp({
            kind,
            name: f.name.trim(),
            password: f.password,
            ...(kind !== 'school' ? { dob: f.dob } : { schoolName: f.schoolName }),
            ...(f.display ? { display: f.display } : {}),
            ...(f.classCode ? { classCode: f.classCode } : {}),
            ...(f.email.trim() && !(age !== null && age < 13 && kind === 'student') ? { email: f.email.trim() } : {}),
          }),
    );
  };
  if (forgot) return <Forgot onBack={() => setForgot(false)} />;
  return (
    <form className="ol-auth" onSubmit={submit} data-testid="ol-auth">
      <div className="ol-seg" role="tablist">
        <button type="button" role="tab" aria-selected={mode === 'in'} className={mode === 'in' ? 'on' : ''} onClick={() => setMode('in')} data-testid="ol-mode-in">
          Sign in
        </button>
        <button type="button" role="tab" aria-selected={mode === 'up'} className={mode === 'up' ? 'on' : ''} onClick={() => setMode('up')} data-testid="ol-mode-up">
          Sign up
        </button>
      </div>
      <ProviderButtons />
      {mode === 'up' && (
        <fieldset className="ol-kinds">
          <legend>I am</legend>
          {(
            [
              ['student', 'A student', 'Make projects, join classes, ask the code agent.'],
              ['educator', 'An educator', 'Run classes, teach live, see your students’ work.'],
              ['school', 'A school', 'Bring your educators together. Approved by Tariro first.'],
            ] as const
          ).map(([k, title, text]) => (
            <label key={k} className={`ol-kind${kind === k ? ' on' : ''}`}>
              <input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} data-testid={`ol-kind-${k}`} />
              <b>{title}</b>
              <small>{text}</small>
            </label>
          ))}
        </fieldset>
      )}
      {mode === 'in' ? (
        <label className="ol-field">
          Email or username
          <input {...field('name')} autoComplete="username" required maxLength={254} data-testid="ol-name" />
        </label>
      ) : (
        <label className="ol-field">
          Username
          <input {...field('name')} autoComplete="username" required minLength={3} maxLength={32} pattern="[A-Za-z0-9_\-]+" data-testid="ol-name" />
          <small>Letters, digits, - and _. Use a made-up name, not your real one.</small>
        </label>
      )}
      <label className="ol-field">
        Password {mode === 'in' && <small>(a class seat: the login code from your teacher)</small>}
        <input {...field('password')} type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} required minLength={mode === 'in' ? 1 : 10} data-testid="ol-password" />
      </label>
      {mode === 'in' && (
        <button type="button" className="link-btn ol-forgot" onClick={() => setForgot(true)} data-testid="ol-forgot">
          Forgotten your password?
        </button>
      )}
      {mode === 'up' && !(kind === 'student' && age !== null && age < 13) && (
        <label className="ol-field">
          Email <small>(optional, 13 and over: sign in with it, and reset a forgotten password)</small>
          <input {...field('email')} type="email" autoComplete="email" maxLength={254} data-testid="ol-email" />
        </label>
      )}
      {mode === 'up' && kind !== 'school' && (
        <label className="ol-field">
          Date of birth
          <input {...field('dob')} type="date" required max={new Date().toISOString().slice(0, 10)} data-testid="ol-dob" />
          <small>Used only to work out which rules apply to you. Never shown to anyone.</small>
        </label>
      )}
      {mode === 'up' && kind === 'student' && (
        <label className="ol-field">
          Class code {age !== null && age < 13 ? <b className="ol-need">needed: under 13s join through a class</b> : <small>(if your teacher gave you one)</small>}
          <input {...field('classCode')} maxLength={12} autoCapitalize="characters" required={age !== null && age < 13} data-testid="ol-classcode" />
        </label>
      )}
      {mode === 'up' && kind === 'school' && (
        <label className="ol-field">
          School name
          <input {...field('schoolName')} required maxLength={120} data-testid="ol-schoolname" />
        </label>
      )}
      {mode === 'up' && kind !== 'school' && (
        <label className="ol-field">
          Display name <small>(what your class sees; optional)</small>
          <input {...field('display')} maxLength={40} data-testid="ol-display" />
        </label>
      )}
      <Note note={note} />
      <button type="submit" className="btn primary" data-testid="ol-submit">
        {mode === 'in' ? 'Sign in' : 'Create account'}
      </button>
    </form>
  );
}

// ───────────────────────────── my projects

function Projects({ me, project, onOpen }: { me: Me; project: Project; onOpen: (p: Project) => void }) {
  const [list, setList] = useState<ProjectSummary[] | null>(null);
  const [classes, setClasses] = useState<ClassSummary[]>([]);
  const { note, run } = useNote();
  const load = useCallback(() => void run(async () => setList(await api<ProjectSummary[]>('GET', '/api/projects'))), [run]);
  useEffect(() => {
    load();
    void api<ClassSummary[]>('GET', '/api/classes').then((c) => setClasses(c.filter((x) => x.status === 'active')), () => undefined);
  }, [load]);
  const savedAs = onlineIds.get(project.id);
  const save = () =>
    void run(async () => {
      const bytes = encodeProject(project);
      const r = savedAs !== undefined && list?.some((p) => p.id === savedAs) ? await api<{ id: number; versions: number }>('PUT', `/api/projects/${savedAs}`, bytes) : await api<{ id: number; versions: number }>('POST', '/api/projects', bytes);
      onlineIds.set(project.id, r.id);
      load();
    }, `Saved “${project.name}” online.`);
  const open = (p: ProjectSummary) =>
    void run(async () => {
      const bytes = await api<Uint8Array>('GET', `/api/projects/${p.id}`, undefined, { bytes: true });
      const { project: opened } = decodeProject(bytes);
      onlineIds.set(opened.id, p.id);
      onOpen(opened);
    });
  return (
    <div className="ol-page" data-testid="ol-projects">
      <header className="ol-section-head">
        <div>
          <h3>My projects</h3>
          <p className="ol-muted">Open them on any computer. Each save keeps a version{me.kind === 'student' ? ', and your teachers can see them' : ''}</p>
        </div>
      </header>
      <div className="ol-current">
        <span className="ol-current-text">
          <small>Open now</small>
          <b>{project.name}</b>
          <small>{savedAs !== undefined ? 'Saved online before: saving adds a new version' : 'Not saved online yet'}</small>
        </span>
        <button type="button" className="btn primary" onClick={save} data-testid="ol-save-online">
          <Save className="icon sm" aria-hidden="true" /> {savedAs !== undefined ? 'Save a new version' : 'Save online'}
        </button>
      </div>
      <Note note={note} />
      {list && !list.length && (
        <div className="ol-empty-card">
          <FolderOpen className="icon" aria-hidden="true" />
          <p>Nothing saved online yet. Save the project you have open, and it is here on any computer you sign in on.</p>
        </div>
      )}
      <ul className="history-list ol-list" data-testid="ol-project-list">
        {list?.map((p) => (
          <li key={p.id} data-testid="ol-project">
            <BoardThumb board={p.board ?? null} small />
            <span className="ol-list-main">
              <b>{p.name}</b>
              <small>
                Saved {when(p.updated)} · <span className="ol-num">{Math.max(1, Math.round(p.bytes / 1024))} KB</span>
              </small>
            </span>
            <span className="projects-actions">
              <button type="button" className="btn small" onClick={() => open(p)} data-testid="ol-project-open">
                <FolderOpen className="icon sm" aria-hidden="true" /> Open
              </button>
              {classes.length > 0 && (
                <select
                  className="ol-select"
                  value=""
                  aria-label={`Share ${p.name} to a class`}
                  onChange={(e) => {
                    const c = classes.find((x) => x.id === Number(e.target.value));
                    if (c) void run(() => api('POST', `/api/projects/${p.id}/share`, { classId: c.id }), `Shared to ${c.name}.`);
                  }}
                  data-testid="ol-project-share"
                >
                  <option value="">Share to…</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                className="btn small ghost icon-only"
                aria-label={`Delete ${p.name} online`}
                onClick={() => confirm(`Delete “${p.name}” and its versions online? Your copy on this computer stays.`) && void run(() => api('DELETE', `/api/projects/${p.id}`)).then(load)}
              >
                <Trash2 className="icon sm" />
              </button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ───────────────────────────── classes

// ───────────────────────────── classes

/** The link that opens Tariro Studio with the class code filled in: on the Tariro server, never this app's own address. */
function joinLink(code: string): string {
  const { mode, server } = online.get();
  return mode === 'app' ? `${server}/app/?class=${code}` : `${location.origin}${location.pathname}?class=${code}`;
}

/** A small drawing of the board a project is for, in the board's own colours. */
const BOARD_LOOK: Record<string, { label: string; pcb: string; header: string }> = {
  tariro: { label: 'MALKON SMRS', pcb: '#1b4f86', header: '#2b6cb0' },
  'malkon-one': { label: 'MALKON 1', pcb: '#1f2226', header: '#d6342c' },
  'malkon-esp32s3': { label: 'MALKON ESP32', pcb: '#1f2226', header: '#2b6cb0' },
  'arduino-uno': { label: 'UNO', pcb: '#00777c', header: '#16181b' },
  'arduino-nano': { label: 'NANO', pcb: '#00777c', header: '#16181b' },
  'arduino-mega': { label: 'MEGA 2560', pcb: '#00777c', header: '#16181b' },
  'esp32-s3-devkitc-1': { label: 'ESP32-S3', pcb: '#1f2226', header: '#16181b' },
  pico: { label: 'PICO', pcb: '#1d6b3a', header: '#16181b' },
};
function BoardThumb({ board, small }: { board: string | null; small?: boolean }) {
  const look = (board && (BOARD_LOOK[board] ?? Object.entries(BOARD_LOOK).find(([k]) => board.startsWith(k))?.[1])) || null;
  if (!look)
    return (
      <div className={`ol-thumb none${small ? ' small' : ''}`} aria-hidden="true">
        <FolderOpen className="icon" />
      </div>
    );
  return (
    <div className={`ol-thumb${small ? ' small' : ''}`} aria-hidden="true">
      <svg viewBox="0 0 160 100" preserveAspectRatio="xMidYMid meet">
        <rect x="14" y="12" width="132" height="76" rx="6" fill={look.pcb} />
        <rect x="14" y="12" width="132" height="76" rx="6" fill="none" stroke="rgb(255 255 255 / 0.18)" />
        <rect x="34" y="16" width="96" height="7" rx="1.5" fill={look.header} />
        <rect x="46" y="77" width="84" height="7" rx="1.5" fill={look.header} />
        {Array.from({ length: 12 }, (_, i) => (
          <circle key={`t${i}`} cx={38 + i * 8} cy="19.5" r="1.3" fill="#d6b25e" />
        ))}
        {Array.from({ length: 10 }, (_, i) => (
          <circle key={`b${i}`} cx={50 + i * 8.2} cy="80.5" r="1.3" fill="#d6b25e" />
        ))}
        <rect x="68" y="36" width="44" height="24" rx="2" fill="#16181b" />
        <rect x="22" y="34" width="18" height="14" rx="2" fill="#c9cdd3" />
        <circle cx="24" cy="80" r="4" fill="rgb(0 0 0 / 0.35)" stroke="#d6b25e" strokeWidth="1.2" />
        <circle cx="136" cy="22" r="4" fill="rgb(0 0 0 / 0.35)" stroke="#d6b25e" strokeWidth="1.2" />
        <text x="90" y="70" textAnchor="middle" fill="rgb(255 255 255 / 0.85)" fontFamily="JetBrains Mono, ui-monospace, monospace" fontSize="7" letterSpacing="0.5">
          {look.label}
        </text>
      </svg>
    </div>
  );
}

function Classes({ me, onClass }: { me: Me; onClass: (id: number) => void }) {
  const [list, setList] = useState<ClassSummary[] | null>(null);
  const [code, setCode] = useState(linkClassCode);
  const [name, setName] = useState('');
  const { note, run } = useNote();
  const load = useCallback(() => void run(async () => setList(await api<ClassSummary[]>('GET', '/api/classes'))), [run]);
  useEffect(() => load(), [load]);
  // A class going live shows up without reloading.
  useEffect(() => {
    const t = setInterval(() => void api<ClassSummary[]>('GET', '/api/classes').then(setList, () => undefined), 10_000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="ol-page" data-testid="ol-classes">
      <header className="ol-section-head">
        <div>
          <h3>Classes</h3>
          <p className="ol-muted">{me.kind === 'educator' ? 'Your classes: students, shared projects and live lessons' : 'The classes you are in, and what your class has shared'}</p>
        </div>
        {me.kind === 'educator' && (
          <form
            className="ol-inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const c = await api<{ id: number }>('POST', '/api/classes', { name });
                setName('');
                onClass(c.id);
              });
            }}
          >
            <input className="ol-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="New class, e.g. Form 2 Robotics" maxLength={80} required data-testid="ol-new-class-name" />
            <button type="submit" className="btn primary" data-testid="ol-new-class">
              <Plus className="icon sm" aria-hidden="true" /> Create class
            </button>
          </form>
        )}
        {me.kind === 'student' && (
          <form
            className="ol-inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const c = await api<{ id: number; name: string }>('POST', '/api/classes/join', { code });
                setCode('');
                load();
                onClass(c.id);
              });
            }}
          >
            <input className="ol-input ol-code-input" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Class code" aria-label="Class code from your teacher" maxLength={12} required data-testid="ol-join-code" />
            <button type="submit" className="btn primary" data-testid="ol-join">
              Join class
            </button>
          </form>
        )}
      </header>
      <Note note={note} />
      {list && !list.length && (
        <div className="ol-empty-card">
          <GraduationCap className="icon" aria-hidden="true" />
          <p>{me.kind === 'educator' ? 'No classes yet. Name your first one above: students join it with its code.' : 'You are not in a class yet. Enter the code your teacher gave you.'}</p>
        </div>
      )}
      <ul className="ol-class-grid" data-testid="ol-class-list">
        {list?.map((c) => (
          <li key={c.id} className={`ol-class-card${c.live ? ' live' : ''}${c.status === 'invited' ? ' invited' : ''}`} data-testid="ol-class">
            <div className="ol-class-top">
              <span className="ol-class-tile" aria-hidden="true">
                {c.name
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((w) => w[0])
                  .join('')
                  .toUpperCase()}
              </span>
              <b className="ol-class-name">{c.name}</b>
              {c.live && (
                <span className="ol-live" title="A live lesson is on">
                  <i aria-hidden="true" /> Live now
                </span>
              )}
            </div>
            <p className="ol-class-meta">
              {c.role === 'teacher' ? (
                <>
                  <span className="ol-num">{c.students}</span> student{c.students === 1 ? '' : 's'}
                </>
              ) : (
                <>Teacher: {c.owner}</>
              )}
              {c.status === 'invited' && <> · you are invited</>}
            </p>
            <div className="ol-class-actions">
              {c.status === 'invited' ? (
                <>
                  <button type="button" className="btn small primary" onClick={() => void run(() => api('POST', `/api/classes/${c.id}/accept`)).then(load)} data-testid="ol-accept">
                    Accept
                  </button>
                  <button type="button" className="btn small ghost" onClick={() => void run(() => api('POST', `/api/classes/${c.id}/decline`)).then(load)}>
                    Decline
                  </button>
                </>
              ) : (
                <button type="button" className="btn small" onClick={() => onClass(c.id)} data-testid="ol-class-open">
                  Open class
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface ClassView {
  id: number;
  name: string;
  role: 'teacher' | 'student';
  teachers: Array<{ name: string; display: string }>;
  agentEnabled: boolean;
  agentDaily: number;
  code?: string;
  students?: Array<{ name: string; display: string; type: 'seat' | 'child' | 'account'; status: string; suspended: boolean }>;
  live: { live: boolean; by: string | null; watching: number };
}
interface GalleryItem {
  id: number;
  name: string;
  board?: string | null;
  shared: string;
  hidden: number;
  owner: string;
  display: string | null;
}

function ClassPage({ me, id, onBack, onOpen, onClose }: { me: Me; id: number; onBack: () => void; onOpen: (p: Project) => void; onClose: () => void }) {
  const [c, setC] = useState<ClassView | null>(null);
  const [sub, setSub] = useState<'roster' | 'gallery' | 'activity' | 'agent'>('roster');
  const [gallery, setGallery] = useState<GalleryItem[] | null>(null);
  const [extra, setExtra] = useState<unknown>(null);
  const [invite, setInvite] = useState('');
  const [co, setCo] = useState('');
  const [seats, setSeats] = useState<Array<{ name: string; code: string; display: string }> | null>(null);
  const [seatNames, setSeatNames] = useState('');
  const [copied, setCopied] = useState(false);
  const { note, run } = useNote();
  const load = useCallback(
    () =>
      void run(async () => {
        const view = await api<ClassView>('GET', `/api/classes/${id}`);
        setC(view);
        // Students see the class's gallery.
        if (view.role === 'student') setSub('gallery');
      }),
    [run, id],
  );
  const loadGallery = useCallback(() => void api<GalleryItem[]>('GET', `/api/classes/${id}/gallery`).then(setGallery, () => undefined), [id]);
  useEffect(() => load(), [load]);
  // The gallery's size is in the header, so it loads with the class.
  useEffect(() => loadGallery(), [loadGallery]);
  useEffect(() => {
    if (sub === 'gallery') loadGallery();
    if (sub === 'activity') void run(async () => setExtra(await api('GET', `/api/classes/${id}/activity`)));
    if (sub === 'agent') void run(async () => setExtra(await api('GET', `/api/classes/${id}/agent-log`)));
  }, [sub, id, run, loadGallery]);
  if (!c)
    return (
      <div className="ol-page">
        <Note note={note} />
      </div>
    );
  const teacher = c.role === 'teacher';
  const act = (name: string, action: string, done: string) => void run(() => api('POST', `/api/classes/${id}/students/${name}`, { action }), done).then(load);
  const openShared = (g: GalleryItem, copy: boolean) =>
    void run(async () => {
      if (copy) {
        const r = await api<{ id: number }>('POST', `/api/projects/${g.id}/copy`);
        const { project } = decodeProject(await api<Uint8Array>('GET', `/api/projects/${r.id}`, undefined, { bytes: true }));
        onlineIds.set(project.id, r.id);
        return onOpen(project);
      }
      onOpen(decodeProject(await api<Uint8Array>('GET', `/api/projects/${g.id}`, undefined, { bytes: true })).project);
    });
  const students = c.students?.filter((s) => s.status !== 'invited').length ?? 0;
  const shared = gallery?.filter((g) => teacher || !g.hidden).length ?? 0;
  const live = c.live.live;
  const link = c.code ? joinLink(c.code) : '';
  return (
    <div className="ol-page ol-class-page" data-testid="ol-class-page">
      <div className="ol-class-head">
        <button type="button" className="link-btn ol-back" onClick={onBack}>
          <ArrowLeft className="icon sm" aria-hidden="true" /> Classes
        </button>
        <div className="ol-class-title">
          <h3 className="ol-title" data-testid="ol-class-name">
            {c.name}
          </h3>
          {teacher ? (
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                lesson.teach(id, c.name);
                onClose();
              }}
              data-testid="ol-go-live"
            >
              <GraduationCap className="icon sm" aria-hidden="true" /> {live && c.live.by === me.name ? 'Back to the live class' : 'Go live'}
            </button>
          ) : (
            live && (
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  lesson.watch(id, c.name);
                  onClose();
                }}
                data-testid="ol-join-live"
              >
                Join the live class
              </button>
            )
          )}
        </div>
      </div>

      {/* The class on its own circuit board: the code to read out, and how the class is doing. */}
      <section className="ol-board" aria-label="About this class">
        <div className="ol-board-main">
          {teacher && c.code ? (
            <>
              <span className="ol-board-label">Class code</span>
              <Keycaps code={c.code} testid="ol-class-code" />
              <div className="ol-board-link">
                <code title={link}>{link.replace(/^https?:\/\//, '')}</code>
                <button
                  type="button"
                  className="btn small ol-on-board"
                  onClick={() => void navigator.clipboard?.writeText(link).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1600)))}
                  data-testid="ol-copy-link"
                >
                  <Copy className="icon sm" aria-hidden="true" /> {copied ? 'Copied' : 'Copy link'}
                </button>
                <button type="button" className="btn small ol-on-board ghost" onClick={() => confirm('Make a new code? The old one stops working.') && void run(() => api('POST', `/api/classes/${id}/code`)).then(load)} data-testid="ol-new-code">
                  <RotateCw className="icon sm" aria-hidden="true" /> New code
                </button>
              </div>
              <span className="ol-board-hint">Students type the code under Classes, or open the link</span>
            </>
          ) : (
            <>
              <span className="ol-board-label">Teacher{c.teachers.length > 1 ? 's' : ''}</span>
              <span className="ol-board-teachers">
                {c.teachers.map((t) => (
                  <span key={t.name} className="ol-board-teacher">
                    <Avatar name={t.name} display={t.display} size={28} /> {t.display}
                  </span>
                ))}
              </span>
            </>
          )}
        </div>
        <dl className="ol-board-stats">
          {teacher && (
            <div>
              <dt>Students</dt>
              <dd className="ol-num">{students}</dd>
            </div>
          )}
          <div>
            <dt>Projects shared</dt>
            <dd className="ol-num">{shared}</dd>
          </div>
          <div>
            <dt>Lesson</dt>
            <dd className={live ? 'ol-board-live' : 'ol-board-idle'}>
              {live ? (
                <>
                  <i aria-hidden="true" /> Live{c.live.watching ? `, ${c.live.watching} watching` : ''}
                </>
              ) : (
                'Not live'
              )}
            </dd>
          </div>
        </dl>
      </section>

      <Note note={note} />
      {teacher ? (
        <nav className="ol-seg" aria-label="This class">
          {(['roster', 'gallery', 'activity', 'agent'] as const).map((s) => (
            <button key={s} type="button" className={sub === s ? 'on' : ''} aria-pressed={sub === s} onClick={() => setSub(s)} data-testid={`ol-sub-${s}`}>
              {{ roster: 'Students', gallery: 'Gallery', activity: 'Activity', agent: 'Code agent' }[s]}
              {s === 'roster' && <span className="ol-count">{students}</span>}
              {s === 'gallery' && <span className="ol-count">{shared}</span>}
            </button>
          ))}
        </nav>
      ) : (
        <h4 className="ol-subhead" data-testid="ol-sub-gallery">
          Shared in this class
        </h4>
      )}

      {teacher && sub === 'roster' && (
        <>
          <div className="ol-add-students">
            <form
              className="ol-add-card"
              onSubmit={(e) => {
                e.preventDefault();
                void run(() => api('POST', `/api/classes/${id}/invites`, { name: invite.trim() }), `Invited ${invite.trim()}. They accept under Classes.`).then(() => (setInvite(''), load()));
              }}
            >
              <b>Invite a student</b>
              <small>For students who already have a Tariro account</small>
              <div className="ol-inline-form">
                <input className="ol-input" value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="Their username" required data-testid="ol-invite-name" />
                <button type="submit" className="btn" data-testid="ol-invite">
                  Invite
                </button>
              </div>
            </form>
            <form
              className="ol-add-card"
              onSubmit={(e) => {
                e.preventDefault();
                const names = seatNames.split(/\n|,/).map((s) => s.trim()).filter(Boolean);
                void run(async () => setSeats(await api('POST', `/api/classes/${id}/seats`, { count: names.length || 1, names }))).then(() => (setSeatNames(''), load()));
              }}
            >
              <b>Make class seats</b>
              <small>For students without an account, under 13 or without email</small>
              <div className="ol-inline-form">
                <input className="ol-input" value={seatNames} onChange={(e) => setSeatNames(e.target.value)} placeholder="Tendai, Rufaro, Nyasha" aria-label="Names for the seats, separated by commas" data-testid="ol-seat-names" />
                <button type="submit" className="btn" data-testid="ol-make-seats">
                  Make seats
                </button>
              </div>
            </form>
          </div>
          {seats && (
            <div className="ol-seats" data-testid="ol-seats">
              <p>
                <b>Hand these out now: the login codes are not shown again.</b> Each student signs in with the username, and the code as the password.
              </p>
              <table>
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Username</th>
                    <th>Login code</th>
                  </tr>
                </thead>
                <tbody>
                  {seats.map((s) => (
                    <tr key={s.name}>
                      <td>{s.display}</td>
                      <td>
                        <code>{s.name}</code>
                      </td>
                      <td>
                        <code data-testid="ol-seat-code">{s.code}</code>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button type="button" className="btn small" onClick={() => void navigator.clipboard?.writeText(seats.map((s) => `${s.display}\t${s.name}\t${s.code}`).join('\n'))}>
                <Copy className="icon sm" aria-hidden="true" /> Copy all
              </button>
            </div>
          )}
          <ul className="ol-roster" data-testid="ol-roster">
            {c.students?.map((s) => (
              <li key={s.name} className={s.suspended ? 'suspended' : ''} data-testid="ol-student">
                <Avatar name={s.name} display={s.display} />
                <span className="ol-person">
                  <b>{s.display}</b>
                  <code>{s.name}</code>
                </span>
                <span className="ol-tags">
                  <span className="ol-tag">{s.type === 'seat' ? 'Class seat' : s.type === 'child' ? 'Under 13' : 'Account'}</span>
                  {s.status === 'invited' && <span className="ol-tag wait">Invited</span>}
                  {s.suspended && <span className="ol-tag bad">Suspended</span>}
                </span>
                <span className="ol-row-actions">
                  {s.type !== 'account' && (
                    <>
                      <button
                        type="button"
                        className="btn small ghost"
                        onClick={() => {
                          const d = prompt(`Display name for ${s.name}`, s.display);
                          if (d) void run(() => api('POST', `/api/accounts/${s.name}/display`, { display: d })).then(load);
                        }}
                      >
                        Rename
                      </button>
                      <button type="button" className="btn small ghost" onClick={() => act(s.name, s.suspended ? 'unsuspend' : 'suspend', s.suspended ? `${s.display} can sign in again.` : `${s.display} is suspended.`)} data-testid="ol-suspend">
                        {s.suspended ? 'Unsuspend' : 'Suspend'}
                      </button>
                    </>
                  )}
                  <button type="button" className="btn small ghost ol-remove" onClick={() => confirm(`Remove ${s.display} from ${c.name}?`) && act(s.name, 'remove', `${s.display} is no longer in this class.`)}>
                    Remove
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {!c.students?.length && <p className="ol-empty">No students yet: give them the class code, invite them, or make seats.</p>}
          <section className="ol-teachers">
            <h4 className="ol-subhead">Teachers</h4>
            <div className="ol-teacher-row">
              {c.teachers.map((t) => (
                <span key={t.name} className="ol-chip">
                  <Avatar name={t.name} display={t.display} size={24} /> {t.display}
                </span>
              ))}
              <form
                className="ol-inline-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(() => api('POST', `/api/classes/${id}/teachers`, { name: co.trim() }), `${co.trim()} teaches this class too.`).then(() => (setCo(''), load()));
                }}
              >
                <input className="ol-input" value={co} onChange={(e) => setCo(e.target.value)} placeholder="Educator’s username" aria-label="Add a co-teacher by username" required />
                <button type="submit" className="btn small">
                  Add co-teacher
                </button>
              </form>
            </div>
          </section>
        </>
      )}
      {sub === 'gallery' || !teacher ? (
        <>
          {gallery && gallery.length === 0 && (
            <div className="ol-empty-card">
              <FolderOpen className="icon" aria-hidden="true" />
              <p>Nothing shared yet. Share a project from My projects and it appears here for the class.</p>
            </div>
          )}
          <ul className="ol-gallery" data-testid="ol-gallery">
            {gallery?.map((g) => (
              <li key={g.id} className={g.hidden ? 'ol-hidden' : ''} data-testid="ol-gallery-item">
                <BoardThumb board={g.board ?? null} />
                <div className="ol-gallery-body">
                  <b className="ol-gallery-name">{g.name}</b>
                  <span className="ol-gallery-by">
                    <Avatar name={g.owner} display={g.display ?? g.owner} size={20} />
                    {g.display ?? g.owner} · {when(g.shared)}
                  </span>
                  {g.hidden ? <span className="ol-tag wait">Hidden from students</span> : null}
                </div>
                <div className="ol-gallery-actions">
                  <button type="button" className="btn small primary" onClick={() => openShared(g, false)} data-testid="ol-gallery-open">
                    Open
                  </button>
                  {g.owner !== me.name && (
                    <button type="button" className="btn small" onClick={() => openShared(g, true)} data-testid="ol-gallery-copy">
                      <Copy className="icon sm" aria-hidden="true" /> Copy to mine
                    </button>
                  )}
                  {teacher && (
                    <button type="button" className="btn small ghost" onClick={() => void run(() => api('POST', `/api/classes/${id}/gallery/${g.id}`, { hidden: !g.hidden })).then(loadGallery)}>
                      {g.hidden ? 'Show' : 'Hide'}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {teacher && sub === 'activity' && <Activity data={extra as { projects: Array<{ id: number; name: string; at: string; who: string }>; posts: Array<{ id: number; body: string; at: string; who: string }> } | null} />}
      {teacher && sub === 'agent' && (
        <div className="ol-page">
          <div className="ol-add-card ol-agent-settings">
            <label className="ol-check">
              <input type="checkbox" checked={c.agentEnabled} onChange={(e) => void run(() => api('POST', `/api/classes/${id}/settings`, { agentEnabled: e.target.checked })).then(load)} data-testid="ol-agent-enabled" />
              The code agent is on for this class
            </label>
            <label className="ol-check">
              Questions a day for each student
              <input type="number" className="ol-input narrow" min={0} max={200} defaultValue={c.agentDaily} onBlur={(e) => void run(() => api('POST', `/api/classes/${id}/settings`, { agentDaily: Number(e.target.value) })).then(load)} data-testid="ol-agent-daily" />
            </label>
          </div>
          <p className="ol-muted">What your students asked in the last 30 days, kept for you to review, then deleted</p>
          <ul className="ol-log-list" data-testid="ol-agent-log">
            {((extra as Array<{ at: string; student: string; display: string | null; question: string; answer: string }> | null) ?? []).map((l, i) => (
              <li key={i} className="ol-log">
                <Avatar name={l.student} display={l.display ?? l.student} size={28} />
                <span>
                  <b>{l.display ?? l.student}</b> <small>{when(l.at)}</small>
                  <span className="ol-q">{l.question}</span>
                  <small>{(JSON.parse(l.answer) as { text: string }).text.slice(0, 300)}</small>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Activity({ data }: { data: { projects: Array<{ id: number; name: string; at: string; who: string }>; posts: Array<{ id: number; body: string; at: string; who: string }> } | null }) {
  if (!data) return null;
  return (
    <div className="ol-cols" data-testid="ol-activity">
      <section>
        <h4>Projects saved</h4>
        <ul className="history-list">
          {data.projects.map((p) => (
            <li key={p.id}>
              <span>
                <b>{p.name}</b>
                <small>
                  {p.who} · {when(p.at)}
                </small>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h4>Forum posts</h4>
        <ul className="history-list">
          {data.posts.map((p) => (
            <li key={p.id}>
              <span>
                {p.body}
                <small>
                  {p.who} · {when(p.at)}
                </small>
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// ───────────────────────────── forum

interface TopicSummary {
  id: number;
  title: string;
  projectId: number | null;
  author: string;
  display: string | null;
  lastPost: string;
  posts: number;
}
const FORUM_NAMES: Record<string, string> = { show: 'Show your project', help: 'Help', ideas: 'Ideas', teachers: 'Teachers’ room' };
function Forum({ me, onCategory }: { me: Me; onCategory: (id: string) => void }) {
  const [cats, setCats] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    void api<Array<{ id: string; name: string }>>('GET', '/api/forum').then(setCats, () => undefined);
  }, []);
  return (
    <div className="ol-page" data-testid="ol-forum">
      <header className="ol-section-head">
        <div>
          <h3>Forum</h3>
          <p className="ol-muted">Share what you are making and help each other. {me.band === 'child' ? 'You can read and copy projects here; writing is for 13 and over' : 'Be kind: posts are moderated'}</p>
        </div>
      </header>
      <ul className="ol-cats">
        {cats.map((c) => {
          const about: Record<string, string> = {
            show: 'Projects people made, to open and copy',
            help: 'Stuck? Ask, and say what you tried',
            ideas: 'What to build next, and how',
            teachers: 'For educators: lessons, classes and kits',
          };
          return (
            <li key={c.id}>
              <button type="button" className="ol-cat" onClick={() => onCategory(c.id)} data-testid={`ol-cat-${c.id}`}>
                <b>{c.name}</b>
                <small>{about[c.id] ?? ''}</small>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
function Category({ me, id, onBack, onTopic }: { me: Me; id: string; onBack: () => void; onTopic: (id: number) => void }) {
  const [topics, setTopics] = useState<TopicSummary[]>([]);
  const [mine, setMine] = useState<ProjectSummary[]>([]);
  const [form, setForm] = useState({ title: '', body: '', projectId: '' });
  const { note, run } = useNote();
  const canWrite = me.band !== 'child' && (me.kind === 'student' || me.kind === 'educator');
  useEffect(() => {
    void run(async () => setTopics(await api<TopicSummary[]>('GET', `/api/forum/c/${id}`)));
    if (canWrite) void api<ProjectSummary[]>('GET', '/api/projects').then(setMine, () => undefined);
  }, [id, run, canWrite]);
  return (
    <div className="ol-page" data-testid="ol-category">
      <button type="button" className="link-btn ol-back" onClick={onBack}>
        <ArrowLeft className="icon sm" aria-hidden="true" /> Forum
      </button>
      <h3 className="ol-title ol-page-title">{FORUM_NAMES[id] ?? 'Forum'}</h3>
      <Note note={note} />
      <ul className="history-list ol-list">
        {topics.map((t) => (
          <li key={t.id} data-testid="ol-topic">
            <Avatar name={t.author} display={t.display ?? t.author} />
            <span className="ol-list-main">
              <b>{t.title}</b>
              <small>
                {t.display ?? t.author} · <span className="ol-num">{t.posts}</span> post{t.posts === 1 ? '' : 's'} · {when(t.lastPost)}
              </small>
            </span>
            {t.projectId ? <span className="ol-tag">Project</span> : null}
            <button type="button" className="btn small" onClick={() => onTopic(t.id)} data-testid="ol-topic-open">
              Read
            </button>
          </li>
        ))}
        {!topics.length && <p className="ol-empty">No topics yet.</p>}
      </ul>
      {canWrite && (
        <form
          className="ol-compose"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const r = await api<{ id: number }>('POST', `/api/forum/c/${id}`, { title: form.title, body: form.body, ...(form.projectId ? { projectId: Number(form.projectId) } : {}) });
              onTopic(r.id);
            });
          }}
        >
          <h4 className="ol-subhead">New topic</h4>
          <input className="ol-input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Title" maxLength={120} required data-testid="ol-topic-title" />
          <textarea className="ol-input" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} placeholder="Say what you made, or what you need help with" rows={4} required data-testid="ol-topic-body" />
          <div className="ol-row">
            <select className="ol-select" value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })} aria-label="Attach a project" data-testid="ol-topic-project">
              <option value="">No project attached</option>
              {mine.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button type="submit" className="btn primary" data-testid="ol-topic-post">
              Post
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
function Topic({ me, id, onBack, onOpen }: { me: Me; id: number; onBack: () => void; onOpen: (p: Project) => void }) {
  const [t, setT] = useState<{ title: string; projectId: number | null; author: string; posts: Array<{ id: number; body: string; created: string; edited: string | null; author: string; display: string | null }> } | null>(null);
  const [reply, setReply] = useState('');
  const { note, run } = useNote();
  const load = useCallback(() => void run(async () => setT(await api('GET', `/api/forum/t/${id}`))), [id, run]);
  useEffect(() => load(), [load]);
  const canWrite = me.band !== 'child' && (me.kind === 'student' || me.kind === 'educator');
  if (!t) return <Note note={note} />;
  const report = (kind: 'topic' | 'post', target: number) => {
    const reason = prompt('What is wrong with it? A moderator will look.');
    if (reason) void run(() => api('POST', '/api/forum/reports', { kind, id: target, reason }), 'Thank you. A moderator will look at it.');
  };
  return (
    <div className="ol-page" data-testid="ol-topic-page">
      <button type="button" className="link-btn ol-back" onClick={onBack}>
        <ArrowLeft className="icon sm" aria-hidden="true" /> Forum
      </button>
      <div className="ol-row ol-topic-head">
        <h3 className="ol-title">{t.title}</h3>
        <span className="ol-spacer" />
        {t.projectId && (
          <>
            <button type="button" className="btn small" onClick={() => void run(async () => onOpen(decodeProject(await api<Uint8Array>('GET', `/api/projects/${t.projectId}`, undefined, { bytes: true })).project))} data-testid="ol-topic-project-open">
              Open the project
            </button>
            {t.author !== me.name && (
              <button
                type="button"
                className="btn small"
                onClick={() =>
                  void run(async () => {
                    const r = await api<{ id: number }>('POST', `/api/projects/${t.projectId}/copy`);
                    const { project } = decodeProject(await api<Uint8Array>('GET', `/api/projects/${r.id}`, undefined, { bytes: true }));
                    onlineIds.set(project.id, r.id);
                    onOpen(project);
                  })
                }
                data-testid="ol-topic-project-copy"
              >
                <Copy className="icon sm" aria-hidden="true" /> Copy to mine
              </button>
            )}
          </>
        )}
        <button type="button" className="btn small ghost" onClick={() => report('topic', id)}>
          Report
        </button>
      </div>
      <Note note={note} />
      <ol className="ol-posts">
        {t.posts.map((p) => (
          <li key={p.id} data-testid="ol-post">
            <header>
              <Avatar name={p.author} display={p.display ?? p.author} size={28} />
              <b>{p.display ?? p.author}</b> <small>{when(p.created)}{p.edited ? ' · edited' : ''}</small>
              {p.author !== me.name && (
                <button type="button" className="btn small ghost" onClick={() => report('post', p.id)}>
                  Report
                </button>
              )}
            </header>
            <p>{p.body}</p>
          </li>
        ))}
      </ol>
      {canWrite ? (
        <form
          className="ol-compose"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => api('POST', `/api/forum/t/${id}`, { body: reply })).then((ok) => ok && (setReply(''), load()));
          }}
        >
          <textarea className="ol-input" value={reply} onChange={(e) => setReply(e.target.value)} rows={3} placeholder="Reply" required data-testid="ol-reply-body" />
          <button type="submit" className="btn primary" data-testid="ol-reply">
            Reply
          </button>
        </form>
      ) : (
        <p className="ol-empty">Replies are for 13 and over.</p>
      )}
    </div>
  );
}

// ───────────────────────────── school and moderation

function School() {
  const [s, setS] = useState<{ name: string; code: string; members: Array<{ name: string; display: string; status: string }>; classes: Array<{ id: number; name: string; owner: string }> } | null>(null);
  const { note, run } = useNote();
  const load = useCallback(() => void run(async () => setS(await api('GET', '/api/school'))), [run]);
  useEffect(() => load(), [load]);
  return (
    <div className="ol-page" data-testid="ol-school">
      <Note note={note} />
      {s && (
        <>
          <header className="ol-section-head">
            <div>
              <h3>{s.name}</h3>
              <p className="ol-muted">Your educators join the school with its code; you approve them here</p>
            </div>
          </header>
          <div className="ol-code-panel">
            <span className="ol-board-label">School code</span>
            <Keycaps code={s.code} small />
          </div>
          <h4 className="ol-subhead">Educators</h4>
          <ul className="history-list ol-list">
            {s.members.map((m) => (
              <li key={m.name}>
                <Avatar name={m.name} display={m.display} />
                <span className="ol-list-main">
                  <b>{m.display}</b>
                  <small>{m.name}</small>
                </span>
                {m.status === 'pending' && <span className="ol-tag wait">Asked to join</span>}
                <span className="projects-actions">
                  {m.status === 'pending' && (
                    <button type="button" className="btn small primary" onClick={() => void run(() => api('POST', `/api/school/members/${m.name}`, { approve: true })).then(load)}>
                      Approve
                    </button>
                  )}
                  <button type="button" className="btn small ghost" onClick={() => void run(() => api('POST', `/api/school/members/${m.name}`, { approve: false })).then(load)}>
                    Remove
                  </button>
                </span>
              </li>
            ))}
          </ul>
          <h4 className="ol-subhead">Classes</h4>
          <ul className="history-list ol-list">
            {s.classes.map((c) => (
              <li key={c.id}>
                <span className="ol-class-tile" aria-hidden="true">
                  {c.name
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((w) => w[0])
                    .join('')
                    .toUpperCase()}
                </span>
                <span className="ol-list-main">
                  <b>{c.name}</b>
                  <small>{c.owner}</small>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function Moderation() {
  const [schools, setSchools] = useState<Array<{ name: string; account: string; created: string }>>([]);
  const [reports, setReports] = useState<Array<{ id: number; kind: 'topic' | 'post'; targetId: number; reason: string; created: string; reporter: string }>>([]);
  const { note, run } = useNote();
  const load = useCallback(
    () =>
      void run(async () => {
        setSchools(await api('GET', '/api/admin/schools'));
        setReports(await api('GET', '/api/forum/reports'));
      }),
    [run],
  );
  useEffect(() => load(), [load]);
  return (
    <div className="ol-page" data-testid="ol-moderation">
      <header className="ol-section-head">
        <div>
          <h3>Moderation</h3>
          <p className="ol-muted">Schools waiting for approval, and what people reported in the forum</p>
        </div>
      </header>
      <Note note={note} />
      <h4 className="ol-subhead">
        Schools waiting <span className="ol-count">{schools.length}</span>
      </h4>
      <ul className="history-list ol-list">
        {schools.map((s) => (
          <li key={s.account}>
            <span className="ol-list-main">
              <b>{s.name}</b>
              <small>
                {s.account} · {when(s.created)}
              </small>
            </span>
            <button type="button" className="btn small primary" onClick={() => void run(() => api('POST', `/api/admin/schools/${s.account}`, { approved: true }), `${s.name} is approved.`).then(load)}>
              Approve
            </button>
          </li>
        ))}
        {!schools.length && <p className="ol-empty">None.</p>}
      </ul>
      <h4 className="ol-subhead">
        Forum reports <span className="ol-count">{reports.length}</span>
      </h4>
      <ul className="history-list ol-list">
        {reports.map((r) => (
          <li key={r.id}>
            <span className="ol-list-main">
              <b>
                {r.kind === 'topic' ? 'Topic' : 'Post'} {r.targetId}
              </b>
              <small>
                {r.reason} · from {r.reporter} · {when(r.created)}
              </small>
            </span>
            <button type="button" className="btn small primary" onClick={() => void run(() => api('POST', '/api/forum/moderation', { kind: r.kind, id: r.targetId, hidden: true }), 'Hidden.').then(load)}>
              Hide it
            </button>
          </li>
        ))}
        {!reports.length && <p className="ol-empty">No open reports.</p>}
      </ul>
    </div>
  );
}

/** Is the device on a network? (The browser's own idea: a cable or Wi-Fi, not that the server answers.) */
function useNetwork(): boolean {
  const [up, setUp] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    const on = () => setUp(true);
    const off = () => setUp(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return up;
}

/** The title bar's button: Sign in, or who is signed in. */
export function OnlineButton({ onOpen, onAgent, agentOpen }: { onOpen: () => void; onAgent: () => void; agentOpen: boolean }): ReactNode {
  const { available, me, mode } = useOnline();
  const network = useNetwork();
  useEffect(() => {
    void online.detect();
  }, []);
  // Back on the network: check the server again, so a session signed in earlier comes back.
  useEffect(() => {
    if (network && mode === 'app') void online.check();
  }, [network, mode]);
  if (!available) return null;
  if (mode === 'app' && !network)
    return (
      <button type="button" className="title-btn ol-title-btn wide ol-offline" disabled aria-label="Tariro Online: no network" data-tip="Connect to a network to sign in to Tariro Online" data-testid="ol-open">
        <CloudOff className="icon" />
        <span className="ol-title-label">Offline</span>
      </button>
    );
  return (
    <>
      {me && (
        <button type="button" className={`title-btn ol-title-btn${agentOpen ? ' on' : ''}`} onClick={onAgent} aria-label="Code agent" data-tip="Code agent: help with this project" data-testid="ol-agent-toggle">
          <Bot className="icon" />
        </button>
      )}
      <button type="button" className="title-btn ol-title-btn wide" onClick={onOpen} aria-label={me ? `Tariro Online: ${me.display}` : 'Sign in to Tariro Online'} data-tip={me ? 'Tariro Online: your projects, classes and forum' : 'Sign in to Tariro Online'} data-testid="ol-open">
        <CloudUser className="icon" />
        <span className="ol-title-label">{me ? me.display : 'Sign in'}</span>
      </button>
    </>
  );
}
