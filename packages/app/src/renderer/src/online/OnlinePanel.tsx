import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { decodeProject, encodeProject, type Project } from '@tariro-studio/core';
import { ArrowLeft, Bot, CloudOff, CloudUser, Copy, FolderOpen, GraduationCap, Plus, RotateCw, Save, Trash2, X } from '../ui/icons';
import { api, linkClassCode, online, onlineIds, useOnline, when, type ClassSummary, type Me, type ProjectSummary } from './api';
import { lesson } from './lesson';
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
          <h2>Tariro Online</h2>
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
              {me.display} <small>{me.seat ? 'class seat' : me.kind}</small>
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

/** Google's and GitHub's own marks, as their sign-in button guidelines ask. */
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

/** "Continue with Google / GitHub", when the server has them set up (13 and over). */
function ProviderButtons() {
  const { providers, waiting } = useOnline();
  const { note, run } = useNote();
  if (!providers.google && !providers.github) return null;
  if (waiting)
    return (
      <div className="ol-providers" data-testid="ol-waiting">
        <p className="ol-muted">Finish signing in with {waiting === 'google' ? 'Google' : 'GitHub'} in your browser. Tariro Studio carries on by itself when you are done.</p>
        <button type="button" className="btn" onClick={() => online.cancelWaiting()} data-testid="ol-waiting-cancel">
          Cancel
        </button>
      </div>
    );
  return (
    <div className="ol-providers">
      {providers.google && (
        <button type="button" className="btn ol-provider" onClick={() => void run(() => online.signInWith('google'))} data-testid="ol-google">
          <GoogleMark />
          Continue with Google
        </button>
      )}
      {providers.github && (
        <button type="button" className="btn ol-provider" onClick={() => void run(() => online.signInWith('github'))} data-testid="ol-github">
          <GitHubMark />
          Continue with GitHub
        </button>
      )}
      <Note note={note} />
      <small className="ol-muted">For 13 and over. Under 13: a username and your teacher’s class code.</small>
      <div className="ol-or" aria-hidden="true">
        <span>or</span>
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

function Auth() {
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
          Username or email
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
      <div className="ol-row">
        <p className="ol-lead">
          Projects you keep online open on any computer. Each save keeps a version{me.kind === 'student' ? '; your teachers can see them' : ''}.
        </p>
        <button type="button" className="btn primary" onClick={save} data-testid="ol-save-online">
          <Save className="icon sm" aria-hidden="true" /> {savedAs !== undefined ? 'Save a new version' : 'Save this project online'}
        </button>
      </div>
      <Note note={note} />
      {list && !list.length && <p className="ol-empty">Nothing saved online yet.</p>}
      <ul className="history-list" data-testid="ol-project-list">
        {list?.map((p) => (
          <li key={p.id} data-testid="ol-project">
            <span>
              <b>{p.name}</b>
              <small>
                saved {when(p.updated)} · {Math.max(1, Math.round(p.bytes / 1024))} KB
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
      {me.kind === 'educator' && (
        <form
          className="ol-row"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const c = await api<{ id: number }>('POST', '/api/classes', { name });
              setName('');
              onClass(c.id);
            });
          }}
        >
          <input className="ol-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="New class name, e.g. Form 2 Robotics" maxLength={80} required data-testid="ol-new-class-name" />
          <button type="submit" className="btn primary" data-testid="ol-new-class">
            <Plus className="icon sm" aria-hidden="true" /> Create class
          </button>
        </form>
      )}
      {me.kind === 'student' && (
        <form
          className="ol-row"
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
          <input className="ol-input" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Class code from your teacher" maxLength={12} required data-testid="ol-join-code" />
          <button type="submit" className="btn primary" data-testid="ol-join">
            Join class
          </button>
        </form>
      )}
      <Note note={note} />
      {list && !list.length && <p className="ol-empty">{me.kind === 'educator' ? 'Create your first class above.' : 'You are not in a class yet.'}</p>}
      <ul className="history-list" data-testid="ol-class-list">
        {list?.map((c) => (
          <li key={c.id} data-testid="ol-class">
            <span>
              <b>
                {c.name} {c.live && <span className="ol-live-badge">Live now</span>}
              </b>
              <small>
                {c.role === 'teacher' ? `${c.students} student${c.students === 1 ? '' : 's'}` : `teacher: ${c.owner}`}
                {c.status === 'invited' ? ' · you are invited' : ''}
              </small>
            </span>
            <span className="projects-actions">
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
                  Open
                </button>
              )}
            </span>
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
  shared: string;
  hidden: number;
  owner: string;
  display: string | null;
}

function ClassPage({ me, id, onBack, onOpen, onClose }: { me: Me; id: number; onBack: () => void; onOpen: (p: Project) => void; onClose: () => void }) {
  const [c, setC] = useState<ClassView | null>(null);
  const [sub, setSub] = useState<'roster' | 'gallery' | 'activity' | 'agent'>('roster');
  const [gallery, setGallery] = useState<GalleryItem[]>([]);
  const [extra, setExtra] = useState<unknown>(null);
  const [invite, setInvite] = useState('');
  const [co, setCo] = useState('');
  const [seats, setSeats] = useState<Array<{ name: string; code: string; display: string }> | null>(null);
  const [seatNames, setSeatNames] = useState('');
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
  useEffect(() => load(), [load]);
  useEffect(() => {
    if (sub === 'gallery') void run(async () => setGallery(await api<GalleryItem[]>('GET', `/api/classes/${id}/gallery`)));
    if (sub === 'activity') void run(async () => setExtra(await api('GET', `/api/classes/${id}/activity`)));
    if (sub === 'agent') void run(async () => setExtra(await api('GET', `/api/classes/${id}/agent-log`)));
  }, [sub, id, run]);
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
  return (
    <div className="ol-page" data-testid="ol-class-page">
      <div className="ol-row">
        <button type="button" className="btn small ghost" onClick={onBack}>
          <ArrowLeft className="icon sm" aria-hidden="true" /> Classes
        </button>
        <h3 className="ol-title" data-testid="ol-class-name">
          {c.name}
        </h3>
        <span className="ol-spacer" />
        {teacher ? (
          <button
            type="button"
            className="btn accent"
            onClick={() => {
              lesson.teach(id, c.name);
              onClose();
            }}
            data-testid="ol-go-live"
          >
            <GraduationCap className="icon sm" aria-hidden="true" /> {c.live.live && c.live.by === me.name ? 'Back to the live class' : 'Go live'}
          </button>
        ) : (
          c.live.live && (
            <button
              type="button"
              className="btn accent"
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
      {!teacher && <p className="ol-lead">Teacher{c.teachers.length > 1 ? 's' : ''}: {c.teachers.map((t) => t.display).join(', ')}</p>}
      {teacher && (
        <div className="ol-code-card">
          <span>
            Class code <b data-testid="ol-class-code">{c.code}</b>
          </span>
          <small>Students enter it under Classes (or when they sign up). Link: {`${location.origin}${location.pathname}?class=${c.code}`}</small>
          <button type="button" className="btn small ghost" onClick={() => confirm('Make a new code? The old one stops working.') && void run(() => api('POST', `/api/classes/${id}/code`)).then(load)} data-testid="ol-new-code">
            <RotateCw className="icon sm" aria-hidden="true" /> New code
          </button>
        </div>
      )}
      <Note note={note} />
      <nav className="ol-subtabs">
        {(teacher ? (['roster', 'gallery', 'activity', 'agent'] as const) : (['gallery'] as const)).map((s) => (
          <button key={s} type="button" className={`ol-tab${sub === s || (!teacher && s === 'gallery') ? ' on' : ''}`} onClick={() => setSub(s)} data-testid={`ol-sub-${s}`}>
            {{ roster: 'Students', gallery: 'Gallery', activity: 'Activity', agent: 'Code agent' }[s]}
          </button>
        ))}
      </nav>
      {teacher && sub === 'roster' && (
        <>
          <div className="ol-row wrap">
            <form
              className="ol-row"
              onSubmit={(e) => {
                e.preventDefault();
                void run(() => api('POST', `/api/classes/${id}/invites`, { name: invite.trim() }), `Invited ${invite.trim()}. They accept under Classes.`).then(() => (setInvite(''), load()));
              }}
            >
              <input className="ol-input" value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="Student’s username" required data-testid="ol-invite-name" />
              <button type="submit" className="btn" data-testid="ol-invite">
                Invite
              </button>
            </form>
            <form
              className="ol-row"
              onSubmit={(e) => {
                e.preventDefault();
                const names = seatNames.split(/\n|,/).map((s) => s.trim()).filter(Boolean);
                void run(async () => setSeats(await api('POST', `/api/classes/${id}/seats`, { count: names.length || 1, names }))).then(load);
              }}
            >
              <input className="ol-input" value={seatNames} onChange={(e) => setSeatNames(e.target.value)} placeholder="Seats: names, separated by commas" data-testid="ol-seat-names" />
              <button type="submit" className="btn" data-testid="ol-make-seats">
                Make seats
              </button>
            </form>
          </div>
          {seats && (
            <div className="ol-seats" data-testid="ol-seats">
              <p>
                <b>Hand these out now: the login codes are not shown again.</b> Each student signs in with the username and its code as the password.
              </p>
              <table>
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
          <ul className="history-list" data-testid="ol-roster">
            {c.students?.map((s) => (
              <li key={s.name} data-testid="ol-student">
                <span>
                  <b>{s.display}</b>
                  <small>
                    {s.name} · {s.type === 'seat' ? 'class seat' : s.type === 'child' ? 'under 13' : 'account'}
                    {s.status === 'invited' ? ' · invited' : ''}
                    {s.suspended ? ' · suspended' : ''}
                  </small>
                </span>
                <span className="projects-actions">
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
                  <button type="button" className="btn small ghost" onClick={() => confirm(`Remove ${s.display} from ${c.name}?`) && act(s.name, 'remove', `${s.display} is no longer in this class.`)}>
                    Remove
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {!c.students?.length && <p className="ol-empty">No students yet: give them the class code, invite them, or make seats.</p>}
          <form
            className="ol-row"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => api('POST', `/api/classes/${id}/teachers`, { name: co.trim() }), `${co.trim()} teaches this class too.`).then(() => setCo(''));
            }}
          >
            <span className="ol-lead">Co-teachers: {c.teachers.map((t) => t.display).join(', ')}</span>
            <input className="ol-input" value={co} onChange={(e) => setCo(e.target.value)} placeholder="Educator’s username" required />
            <button type="submit" className="btn small">
              Add co-teacher
            </button>
          </form>
        </>
      )}
      {sub === 'gallery' || !teacher ? (
        <ul className="history-list" data-testid="ol-gallery">
          {gallery.length === 0 && <p className="ol-empty">Nothing shared yet. Share a project from My projects.</p>}
          {gallery.map((g) => (
            <li key={g.id} className={g.hidden ? 'ol-hidden' : ''} data-testid="ol-gallery-item">
              <span>
                <b>{g.name}</b>
                <small>
                  by {g.display ?? g.owner} · {when(g.shared)}
                  {g.hidden ? ' · hidden from students' : ''}
                </small>
              </span>
              <span className="projects-actions">
                <button type="button" className="btn small" onClick={() => openShared(g, false)} data-testid="ol-gallery-open">
                  Open
                </button>
                {g.owner !== me.name && (
                  <button type="button" className="btn small" onClick={() => openShared(g, true)} data-testid="ol-gallery-copy">
                    <Copy className="icon sm" aria-hidden="true" /> Copy to mine
                  </button>
                )}
                {teacher && (
                  <button type="button" className="btn small ghost" onClick={() => void run(() => api('POST', `/api/classes/${id}/gallery/${g.id}`, { hidden: !g.hidden })).then(() => setSub('gallery')).then(() => api<GalleryItem[]>('GET', `/api/classes/${id}/gallery`).then(setGallery))}>
                    {g.hidden ? 'Show' : 'Hide'}
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {teacher && sub === 'activity' && <Activity data={extra as { projects: Array<{ id: number; name: string; at: string; who: string }>; posts: Array<{ id: number; body: string; at: string; who: string }> } | null} />}
      {teacher && sub === 'agent' && (
        <div className="ol-page">
          <div className="ol-row">
            <label className="ol-check">
              <input type="checkbox" checked={c.agentEnabled} onChange={(e) => void run(() => api('POST', `/api/classes/${id}/settings`, { agentEnabled: e.target.checked })).then(load)} data-testid="ol-agent-enabled" />
              The code agent is on for this class
            </label>
            <label className="ol-check">
              Questions a day for each student
              <input type="number" className="ol-input narrow" min={0} max={200} defaultValue={c.agentDaily} onBlur={(e) => void run(() => api('POST', `/api/classes/${id}/settings`, { agentDaily: Number(e.target.value) })).then(load)} data-testid="ol-agent-daily" />
            </label>
          </div>
          <p className="ol-lead">What your students asked in the last 30 days (kept for you to review, then deleted).</p>
          <ul className="history-list" data-testid="ol-agent-log">
            {((extra as Array<{ at: string; student: string; display: string | null; question: string; answer: string }> | null) ?? []).map((l, i) => (
              <li key={i} className="ol-log">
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
function Forum({ me, onCategory }: { me: Me; onCategory: (id: string) => void }) {
  const [cats, setCats] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    void api<Array<{ id: string; name: string }>>('GET', '/api/forum').then(setCats, () => undefined);
  }, []);
  return (
    <div className="ol-page" data-testid="ol-forum">
      <p className="ol-lead">Share what you are making and help each other. {me.band === 'child' ? 'You can read and copy projects here; writing is for 13 and over.' : 'Be kind: posts are moderated.'}</p>
      <ul className="history-list">
        {cats.map((c) => (
          <li key={c.id}>
            <b>{c.name}</b>
            <button type="button" className="btn small" onClick={() => onCategory(c.id)} data-testid={`ol-cat-${c.id}`}>
              Open
            </button>
          </li>
        ))}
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
      <button type="button" className="btn small ghost" onClick={onBack}>
        <ArrowLeft className="icon sm" aria-hidden="true" /> Forum
      </button>
      <Note note={note} />
      <ul className="history-list">
        {topics.map((t) => (
          <li key={t.id} data-testid="ol-topic">
            <span>
              <b>{t.title}</b>
              <small>
                {t.display ?? t.author} · {t.posts} post{t.posts === 1 ? '' : 's'} · {when(t.lastPost)}
                {t.projectId ? ' · has a project' : ''}
              </small>
            </span>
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
          <h4>New topic</h4>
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
      <div className="ol-row">
        <button type="button" className="btn small ghost" onClick={onBack}>
          <ArrowLeft className="icon sm" aria-hidden="true" /> Forum
        </button>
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
          <div className="ol-code-card">
            <span>
              {s.name}: school code <b>{s.code}</b>
            </span>
            <small>Your educators enter it under Classes to join the school; you approve them here.</small>
          </div>
          <h4>Educators</h4>
          <ul className="history-list">
            {s.members.map((m) => (
              <li key={m.name}>
                <span>
                  <b>{m.display}</b>
                  <small>
                    {m.name} · {m.status === 'pending' ? 'asked to join' : 'member'}
                  </small>
                </span>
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
          <h4>Classes</h4>
          <ul className="history-list">
            {s.classes.map((c) => (
              <li key={c.id}>
                <b>{c.name}</b>
                <small>{c.owner}</small>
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
      <Note note={note} />
      <h4>Schools waiting for approval</h4>
      <ul className="history-list">
        {schools.map((s) => (
          <li key={s.account}>
            <span>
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
      <h4>Forum reports</h4>
      <ul className="history-list">
        {reports.map((r) => (
          <li key={r.id}>
            <span>
              <b>
                {r.kind} {r.targetId}
              </b>
              <small>
                {r.reason} · from {r.reporter} · {when(r.created)}
              </small>
            </span>
            <button type="button" className="btn small danger" onClick={() => void run(() => api('POST', '/api/forum/moderation', { kind: r.kind, id: r.targetId, hidden: true }), 'Hidden.').then(load)}>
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
