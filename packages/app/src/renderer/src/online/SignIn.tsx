import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { X } from '../ui/icons';
import { linkClassCode, online, SERVICES, useOnline, type Service } from './api';
// Built into the page: once someone signs out, the server no longer sends the app's files.
import bench from '../assets/signin/bench.webp?inline';
import logo from '../assets/signin/logo.webp?inline';
import './online.css';
import './signin.css';

/** A line saying what happened, or what went wrong. */
export function useNote() {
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
export function Note({ note }: { note: { text: string; bad?: boolean } | null }) {
  return note ? (
    <p className={`pc-note${note.bad ? ' bad' : ''}`} role="status" data-testid="ol-note">
      {note.text}
    </p>
  ) : null;
}

const KINDS = [
  ['student', 'Student', 'Make projects, join classes and ask the code agent'],
  ['educator', 'Educator', 'Run classes and live lessons, and see your students’ work'],
  ['school', 'School', 'Bring your educators together, once Tariro has approved the school'],
] as const;
type Kind = (typeof KINDS)[number][0];

/** A form's title and the one line under it. */
function Title({ children, sub }: { children: ReactNode; sub?: string }) {
  return (
    <header className="si-head">
      <h1 id="ol-gate-title">{children}</h1>
      {sub && <p>{sub}</p>}
    </header>
  );
}

// ───────────────────────────── the server (desktop and phone apps)

/** Which Tariro server to use: asked once in the desktop and phone apps, kept on this device. */
export function ServerStep({ onStart, onDone }: { onStart: () => void; onDone: () => void }) {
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
      <Title sub="Your teacher or school gives you the server’s address. Tariro Studio works without it.">Connect to Tariro Online</Title>
      <label className="ol-field">
        <span>Server address</span>
        <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="tariro.example.org" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} required maxLength={200} data-testid="ol-server-address" />
        <small>On a school network it can look like http://192.168.1.20:8787</small>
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

/** Google, Facebook and GitHub for those the server has set up: side by side, or one above the other where they lead (13 and over). */
function ProviderButtons({ stack }: { stack?: boolean }) {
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
  const names = on.map((p) => SERVICES[p]).join(', ').replace(/, ([^,]*)$/, ' and $1');
  return (
    <div className="ol-providers">
      <div className={`si-provider-row${stack ? ' stack' : ''}`}>
        {on.map((p) => {
          const Mark = MARKS[p];
          return (
            <button key={p} type="button" className="btn ol-provider" onClick={() => void run(() => online.signInWith(p))} aria-label={`Continue with ${SERVICES[p]}`} data-testid={`ol-${p}`}>
              <Mark />
              {stack ? `Continue with ${SERVICES[p]}` : SERVICES[p]}
            </button>
          );
        })}
      </div>
      <Note note={note} />
      {!stack && (
        <small className="ol-muted">
          {names} {on.length > 1 ? 'are' : 'is'} for 13 and over
        </small>
      )}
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
      <Title sub={providers.reset ? 'We email you a link to choose a new one. No email on your account? Ask your teacher.' : 'This server cannot send emails. Ask your teacher or the person who runs it to reset your password.'}>Forgotten your password?</Title>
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

/** Sign in, or create an account. */
function Auth({ sub, onClassCode }: { sub?: string | undefined; onClassCode: (code: string) => void }) {
  const [mode, setMode] = useState<'in' | 'up'>(linkClassCode ? 'up' : 'in');
  const [kind, setKind] = useState<Kind>('student');
  const [f, setF] = useState({ name: '', password: '', dob: '', display: '', classCode: linkClassCode, schoolName: '', email: '' });
  const [forgot, setForgot] = useState(false);
  const [shown, setShown] = useState(false);
  const [young, setYoung] = useState(false);
  const { server, providers } = useOnline();
  const services = providers.passwordSignup === false;
  const { note, setNote, run } = useNote();
  const field = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }) });
  const child = kind === 'student' && f.dob !== '' && yearsSince(f.dob) < 13;
  const up = mode === 'up';
  const switchTo = (m: 'in' | 'up') => (setMode(m), setYoung(false), setNote(null), setShown(false));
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
            ...(f.email.trim() && !child ? { email: f.email.trim() } : {}),
          }),
    );
  };
  if (forgot) return <Forgot onBack={() => setForgot(false)} />;
  const agree = (
    <p className="si-agree" data-testid="ol-agree">
      By creating an account you agree to the{' '}
      <a href={`${server}/terms`} target="_blank" rel="noopener">
        terms
      </a>{' '}
      and{' '}
      <a href={`${server}/privacy`} target="_blank" rel="noopener">
        privacy policy
      </a>
      . Under 18? Ask a parent or guardian first.
    </p>
  );
  const other = (
    <p className="si-switch">
      {up ? 'Have an account?' : 'New to Tariro?'}{' '}
      <button type="button" className="link-btn" onClick={() => switchTo(up ? 'in' : 'up')} data-testid={up ? 'ol-mode-in' : 'ol-mode-up'}>
        {up ? 'Sign in' : 'Create an account'}
      </button>
    </p>
  );
  if (up && services && !young)
    return (
      <div className="ol-auth" data-testid="ol-signup-services">
        <Title sub="We get your email address from them, never your password">Create an account</Title>
        <ProviderButtons stack />
        {agree}
        <button type="button" className="btn si-young" onClick={() => (setYoung(true), setKind('student'))} data-testid="ol-young">
          Under 13? Join with a class code
        </button>
        {other}
      </div>
    );
  return (
    <form className={`ol-auth${up ? ' wide' : ''}`} onSubmit={submit} data-testid="ol-auth">
      <Title sub={sub ?? (up && services ? 'Your teacher gives you the class code. No email needed' : up ? 'For your projects, classes and live lessons' : 'Your projects and classes are where you left them')}>{up ? 'Create an account' : 'Sign in'}</Title>
      {!up && services && (
        <>
          <ProviderButtons stack />
          <p className="si-or">Or with a username</p>
        </>
      )}
      {up && !services && (
        <fieldset className="si-kinds">
          <legend className="si-sr">I am a</legend>
          <div className="si-kind-row">
            {KINDS.map(([k, title]) => (
              <label key={k} className="si-kind">
                <input type="radio" name="kind" checked={kind === k} onChange={() => setKind(k)} data-testid={`ol-kind-${k}`} />
                {title}
              </label>
            ))}
          </div>
          <small>{KINDS.find(([k]) => k === kind)![2]}</small>
        </fieldset>
      )}
      <div className="si-fields">
        {up ? (
          <label className="ol-field">
            Username
            <input {...field('name')} autoComplete="username" required minLength={3} maxLength={32} pattern="[A-Za-z0-9_\-]+" title="Letters, digits, - and _" data-testid="ol-name" />
            <small>Make one up, not your real name</small>
          </label>
        ) : (
          <label className="ol-field">
            Email or username
            <input {...field('name')} autoComplete="username" required maxLength={254} data-testid="ol-name" />
          </label>
        )}
        {up &&
          (kind === 'school' ? (
            <label className="ol-field">
              School name
              <input {...field('schoolName')} required maxLength={120} data-testid="ol-schoolname" />
            </label>
          ) : (
            <label className="ol-field">
              Display name (optional)
              <input {...field('display')} maxLength={40} data-testid="ol-display" />
              <small>What your class sees</small>
            </label>
          ))}
        <div className="si-password">
          <label className="ol-field">
            Password
            <input {...field('password')} type={shown ? 'text' : 'password'} autoComplete={up ? 'new-password' : 'current-password'} required minLength={up ? 10 : 1} data-testid="ol-password" />
            <small>{up ? 'At least 10 characters' : 'Class seat? Use the login code from your teacher'}</small>
          </label>
          <button type="button" className="link-btn si-show" onClick={() => setShown(!shown)} aria-pressed={shown} aria-label="Show password" data-testid="ol-show-password">
            {shown ? 'Hide' : 'Show'}
          </button>
        </div>
        {up && kind !== 'school' && (
          <label className="ol-field">
            Date of birth
            <input {...field('dob')} type="date" required max={new Date().toISOString().slice(0, 10)} data-testid="ol-dob" />
            <small>Only for the age rules</small>
          </label>
        )}
        {up && !services && !child && (
          <label className="ol-field">
            Email (optional)
            <input {...field('email')} type="email" autoComplete="email" maxLength={254} data-testid="ol-email" />
            <small>To sign in with, for 13 and over</small>
          </label>
        )}
        {up && kind === 'student' && (
          <label className="ol-field">
            {child || services ? 'Class code' : 'Class code (optional)'}
            <input
              value={f.classCode}
              onChange={(e) => (field('classCode').onChange(e), onClassCode(e.target.value))}
              maxLength={12}
              autoCapitalize="characters"
              className="si-code"
              required={child || services}
              data-testid="ol-classcode"
            />
            <small>{child || services ? 'Under 13, you join through your teacher’s class. No email needed' : 'If your teacher gave you one'}</small>
          </label>
        )}
      </div>
      {!up && (
        <button type="button" className="link-btn ol-forgot" onClick={() => setForgot(true)} data-testid="ol-forgot">
          Forgotten your password?
        </button>
      )}
      <Note note={note} />
      {up && agree}
      <button type="submit" className="btn primary" data-testid="ol-submit">
        {up ? 'Create account' : 'Sign in'}
      </button>
      {!services && <ProviderButtons />}
      {up && services && (
        <button type="button" className="link-btn si-back" onClick={() => (setYoung(false), setNote(null))} data-testid="ol-young-back">
          13 or over? Go back
        </button>
      )}
      {other}
    </form>
  );
}

/** Shown on the keycaps until someone types their own. */
const EXAMPLE_CODE = 'K7MPX4RHT';

/**
 * The sign-in card, the same as the website's: the form on the left, and the workbench on the right with
 * the blocks that move the arm and a class code as it is typed. `children` takes the form's place for
 * the steps before it (the server's address, connecting).
 */
export function SignInCard({ sub, foot, onClose, children }: { sub?: string | undefined; foot?: ReactNode; onClose?: () => void; children?: ReactNode }) {
  const [code, setCode] = useState(linkClassCode);
  const typed = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, EXAMPLE_CODE.length);
  return (
    <section className="si-card" {...(onClose ? { role: 'dialog', 'aria-label': 'Tariro Online', 'data-testid': 'online-panel' } : {})}>
      <div className="si-side">
        <span className="si-logo">
          <img src={logo} alt="Tariro Studio" width={86} height={26} />
        </span>
        <div className="si-body">{children ?? <Auth sub={sub} onClassCode={setCode} />}</div>
        {foot}
      </div>
      <div className="si-art">
        <img src={bench} alt="A robot arm wired to a board on the 3D workbench" />
        <div className="si-float si-class" aria-hidden="true">
          <b>{typed ? 'Your class code' : 'Join a class with its code'}</b>
          <span className="si-keys">
            {Array.from(EXAMPLE_CODE, (ch, i) => (
              <kbd key={i} className={typed && !typed[i] ? 'empty' : undefined}>
                {typed ? typed[i] : ch}
              </kbd>
            ))}
          </span>
        </div>
        <div className="si-float si-blocks" aria-hidden="true">
          <span className="si-blk hat">when board starts up</span>
          <span className="si-blk servo">
            set servo on pin <i>9</i> to <i>90</i> degrees
          </span>
          <span className="si-blk wait">
            wait <i>1</i> seconds
          </span>
        </div>
      </div>
      {onClose && (
        <button type="button" className="si-close" onClick={onClose} aria-label="Close" data-testid="ol-close">
          <X className="icon" />
        </button>
      )}
    </section>
  );
}
