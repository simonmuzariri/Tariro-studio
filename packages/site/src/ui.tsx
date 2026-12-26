import { useEffect, useState, type ReactNode } from 'react';
import { account, api, ApiError, type Deletion, EMAIL_RULE, NAME_RULE, navigate, onLinkClick, PASSWORD_MIN, SERVICES, useAccount, useCart, usePath, yearsSince, type Service } from './lib';

export function Link({ to, children, className, ...rest }: { to: string; children: ReactNode; className?: string } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  return (
    <a href={to} className={className} onClick={onLinkClick} {...rest}>
      {children}
    </a>
  );
}

/** A section label printed like a circuit board's silkscreen: the signature. */
/** A small label above a title. `code` is kept so callers don't change, but it is no longer shown. */
export function Pin({ children }: { code?: string; children: ReactNode }) {
  return <span className="pin">{children}</span>;
}

/** Line icons (1.5 stroke, 20px), drawn like the app's. */
const icon = (d: ReactNode) =>
  function Icon({ size = 20 }: { size?: number }) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {d}
      </svg>
    );
  };
export const Icons = {
  Menu: icon(<path d="M4 7h16M4 12h16M4 17h16" />),
  Arrow: icon(<path d="M5 12h14M13 6l6 6-6 6" />),
  Linux: icon(
    <>
      <path d="M12 3c-2.2 0-3.5 1.8-3.5 4.2 0 1.6-.6 2.7-1.6 4.1C5.6 13 4.7 15 5.3 17.2c.5 1.8 2.3 2.8 4.1 2.8h5.2c1.8 0 3.6-1 4.1-2.8.6-2.2-.3-4.2-1.6-5.9-1-1.4-1.6-2.5-1.6-4.1C15.5 4.8 14.2 3 12 3Z" />
      <path d="M10 8h.01M14 8h.01M10.5 11h3" />
    </>,
  ),
  Windows: icon(<path d="M4 5.5 11 4.5v7H4zM13 4.2 20 3v8.5h-7zM4 12.5h7v7l-7-1zM13 12.5h7V21l-7-1.2z" />),
  Phone: icon(
    <>
      <rect x="7" y="2.5" width="10" height="19" rx="2" />
      <path d="M11 18h2" />
    </>,
  ),
  Globe: icon(
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3Z" />
    </>,
  ),
  Close: icon(<path d="M6 6l12 12M18 6 6 18" />),
  Check: icon(<path d="M5 12.5l4.5 4.5L19 7.5" />),
};

export function Header() {
  const path = usePath();
  const { me } = useAccount();
  const items = Object.values(useCart()).reduce((a, b) => a + b, 0);
  const [open, setOpen] = useState(false);
  const nav: Array<[string, string]> = [
    ['/#features', 'Features'],
    ['/docs', 'Docs'],
    ['/shop', 'Shop'],
    ['/download', 'Download'],
  ];
  const on = (to: string) => (to.startsWith('/#') ? false : path === to || path.startsWith(`${to}/`));
  return (
    <header className="top">
      <div className="wrap">
        <Link to="/" className="logo" aria-label="Tariro Studio home">
          <img src="/logo.png" alt="Tariro Studio" width={86} height={26} />
        </Link>
        <nav className={`nav${open ? ' open' : ''}`} aria-label="Site" onClick={() => setOpen(false)}>
          {nav.map(([to, label]) => (
            <Link key={to} to={to} className={on(to) ? 'on' : ''} aria-current={on(to) ? 'page' : undefined}>
              {label}
            </Link>
          ))}
        </nav>
        <div className="top-end">
          <Link to="/cart" className="cart-link hide-narrow" data-testid="site-cart-link">
            Cart{items > 0 && <span className="count">{items}</span>}
          </Link>
          {me ? (
            <Link to="/account" className="cart-link hide-narrow" data-testid="site-me">
              {me.display}
            </Link>
          ) : (
            <Link to="/signin" className="cart-link hide-narrow" data-testid="site-signin-link">
              Sign in
            </Link>
          )}
          <a className="btn primary small" href="/app/" data-testid="site-open-app">
            Open Tariro Studio
          </a>
          <button type="button" className="btn small menu-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label="Menu" data-testid="site-menu">
            <Icons.Menu />
          </button>
        </div>
      </div>
      {open && (
        <div className="wrap" style={{ display: 'flex', gap: 16, paddingBottom: 12 }}>
          <Link to="/cart" className="cart-link" onClick={() => setOpen(false)}>
            Cart{items > 0 && <span className="count">{items}</span>}
          </Link>
          <Link to={me ? '/account' : '/signin'} className="cart-link" onClick={() => setOpen(false)}>
            {me ? me.display : 'Sign in'}
          </Link>
        </div>
      )}
    </header>
  );
}

export function Footer() {
  return (
    <footer className="foot">
      <div className="wrap">
        <span>Tariro Studio by Omorfo Tech Labs</span>
        <nav aria-label="Footer">
          <Link to="/docs">Docs</Link>
          <Link to="/docs/getting-started">Getting started</Link>
          <Link to="/docs/troubleshooting">Troubleshooting</Link>
          <Link to="/shop">Shop</Link>
          <Link to="/download">Download</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/terms">Terms</Link>
          <a href="/app/">Open Tariro Studio</a>
        </nav>
      </div>
    </footer>
  );
}

// ───────────────────────────── sign up and sign in

type Errors = Partial<Record<'name' | 'password' | 'dob' | 'classCode' | 'schoolName' | 'display' | 'email', string>>;

/** The sign-in services' own marks, as their sign-in button guidelines ask. */
const GoogleMark = () => (
  <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
);
const GitHubMark = () => (
  <svg viewBox="0 0 16 16" width="20" height="20" aria-hidden="true">
    <path
      fill="currentColor"
      d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"
    />
  </svg>
);

const FacebookMark = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
    <circle cx="12" cy="12" r="12" fill="#0866FF" />
    <path fill="#fff" d="M16.67 15.47 17.2 12h-3.33V9.75c0-.95.47-1.87 1.96-1.87h1.51V4.92s-1.37-.23-2.69-.23c-2.74 0-4.53 1.66-4.53 4.67V12H7.08v3.47h3.04v8.39a12.1 12.1 0 0 0 3.75 0v-8.39h2.8Z" />
  </svg>
);
const MARKS: Record<Service, () => ReactNode> = { google: GoogleMark, facebook: FacebookMark, github: GitHubMark };

/** Google, Facebook and GitHub for those this server has set up: side by side, or one above the other where they lead. For 13 and over. */
function ProviderButtons({ returnTo = '/account', stack }: { returnTo?: string; stack?: boolean }) {
  const { providers } = useAccount();
  const on = (Object.keys(SERVICES) as Service[]).filter((p) => providers[p]);
  if (!on.length) return null;
  const names = on.map((p) => SERVICES[p]).join(', ').replace(/, ([^,]*)$/, ' and $1');
  return (
    <div className="providers" data-testid="site-providers">
      <div className={`provider-row${stack ? ' stack' : ''}`}>
        {on.map((p) => {
          const Mark = MARKS[p];
          return (
            <a key={p} className="btn provider" href={`/api/auth/${p}/start?return=${encodeURIComponent(returnTo)}`} aria-label={`Continue with ${SERVICES[p]}`} data-testid={`site-${p}`}>
              <Mark />
              {stack ? `Continue with ${SERVICES[p]}` : SERVICES[p]}
            </a>
          );
        })}
      </div>
      {!stack && <p className="muted small">{names} {on.length > 1 ? 'are' : 'is'} for 13 and over</p>}
    </div>
  );
}

const KINDS = [
  ['student', 'Student', 'Make projects, join classes and ask the code agent'],
  ['educator', 'Educator', 'Run classes and live lessons, and see your students’ work'],
  ['school', 'School', 'Bring your educators together, once Tariro has approved the school'],
] as const;
type AccountKind = (typeof KINDS)[number][0];

/** Student, educator or school, with a line on what the chosen one is for. */
function KindPicker({ kind, onPick, testid }: { kind: AccountKind; onPick: (k: AccountKind) => void; testid: string }) {
  return (
    <fieldset className="kinds">
      <legend className="sr-only">I am a</legend>
      <div className="kind-row">
        {KINDS.map(([k, title]) => (
          <label key={k} className="kind">
            <input type="radio" name="kind" checked={kind === k} onChange={() => onPick(k)} data-testid={`${testid}-${k}`} />
            {title}
          </label>
        ))}
      </div>
      <p className="muted small">{KINDS.find(([k]) => k === kind)![2]}</p>
    </fieldset>
  );
}

/** What someone agrees to by making an account. New tabs, so a half-filled form is not lost. */
const Agree = () => (
  <p className="muted small" data-testid="site-agree">
    By creating an account you agree to the{' '}
    <a href="/terms" target="_blank">
      terms
    </a>{' '}
    and{' '}
    <a href="/privacy" target="_blank">
      privacy policy
    </a>
    . Under 18? Ask a parent or guardian first.
  </p>
);

/** A form's title and the one line under it. */
function Title({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <header className="auth-head">
      <h1>{children}</h1>
      {sub && <p>{sub}</p>}
    </header>
  );
}

/** A form field with its label, its error under it, or a hint. */
function useFields<K extends string>() {
  const [errors, setErrors] = useState<Partial<Record<K, string>>>({});
  const field = (k: K, label: ReactNode, input: ReactNode, hint?: ReactNode) => (
    <label className="field">
      {label}
      {input}
      {errors[k] ? (
        <span className="err" id={`err-${k}`} role="alert">
          {errors[k]}
        </span>
      ) : (
        hint && <small>{hint}</small>
      )}
    </label>
  );
  const attrs = (k: K) => ({ 'aria-invalid': errors[k] ? true : undefined, 'aria-describedby': errors[k] ? `err-${k}` : undefined });
  return { errors, setErrors, field, attrs };
}

function Note({ note }: { note: { text: string; bad?: boolean } | null }) {
  return note ? (
    <p className={`note${note.bad ? ' bad' : ' ok'}`} role={note.bad ? 'alert' : 'status'} data-testid="site-account-note">
      {note.text}
    </p>
  ) : null;
}

/** Forgotten password: an email with a link (when this server can send one). */
function ForgotForm({ onBack }: { onBack: () => void }) {
  const [email, setEmail] = useState('');
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!EMAIL_RULE.test(email.trim().toLowerCase())) return setNote({ text: 'Enter the email address of your account.', bad: true });
    setBusy(true);
    try {
      await api('POST', '/api/password/forgot', { email: email.trim() });
      setNote({ text: 'If an account uses that email, a link to choose a new password is on its way. It works for an hour.' });
    } catch (err) {
      setNote({ text: err instanceof ApiError ? err.message : 'That did not work. Try again.', bad: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="form" onSubmit={(e) => void submit(e)} noValidate data-testid="site-forgot-form">
      <Title sub="We email you a link to choose a new one. No email on your account? Ask your teacher.">Forgotten your password?</Title>
      <label className="field">
        Email
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={254} data-testid="site-forgot-email" />
      </label>
      <Note note={note} />
      <button type="submit" className="btn primary" disabled={busy} data-testid="site-forgot-submit">
        {busy ? 'One moment…' : 'Send the link'}
      </button>
      <button type="button" className="link-btn" onClick={onBack} data-testid="site-forgot-back">
        Back to sign in
      </button>
    </form>
  );
}

/** Deleting an account: what goes, then the password. */
function DeleteForm({ onBack, onDeleted }: { onBack: () => void; onDeleted: () => void }) {
  const [what, setWhat] = useState<Deletion | null>(null);
  const [password, setPassword] = useState('');
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const fail = (e: unknown) => setNote({ text: e instanceof ApiError ? e.message : 'That did not work. Try again.', bad: true });
  useEffect(() => void api<Deletion>('GET', '/api/account/deletion').then(setWhat, fail), []);
  const stale = what?.proof === 'recent-sign-in' && !what.recent;
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (what?.proof === 'password' && !password) return setNote({ text: 'Enter your password.', bad: true });
    setBusy(true);
    try {
      await account.remove(password);
      onDeleted();
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  };
  return (
    <form className="form" onSubmit={(e) => void submit(e)} noValidate data-testid="site-delete-form">
      <Title sub={what && !what.blocked ? 'This cannot be undone. Save copies of your projects first.' : undefined}>Delete your account</Title>
      {what?.blocked && <p className="note">{what.blocked}</p>}
      {what && !what.blocked && (
        <>
          <div className="gone" data-testid="site-delete-lines">
            <b>This will be deleted</b>
            <ul>
              {what.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
            {what.kept.length > 0 && (
              <>
                <b>This stays, without your name</b>
                <ul>
                  {what.kept.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
          {what.proof === 'password' && (
            <label className="field">
              Your password
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" maxLength={200} data-testid="site-delete-password" />
            </label>
          )}
          {stale && <p className="note">To show it is you, sign out and sign in again. Then come back here within 15 minutes.</p>}
        </>
      )}
      <Note note={note} />
      {what && !what.blocked && !stale && (
        <button type="submit" className="btn primary" disabled={busy} data-testid="site-delete-submit">
          {busy ? 'One moment…' : 'Delete my account'}
        </button>
      )}
      <button type="button" className="link-btn" onClick={onBack} data-testid="site-delete-back">
        {what?.blocked ? 'Back' : 'Keep my account'}
      </button>
    </form>
  );
}

export function AccountForm({ initial = 'up', returnTo, classCode = '', onClassCode }: { initial?: 'in' | 'up'; returnTo?: string; classCode?: string; onClassCode?: (code: string) => void }) {
  const { online, checked, me, providers } = useAccount();
  const [mode, setMode] = useState<'in' | 'up' | 'forgot'>(initial);
  const [deleting, setDeleting] = useState(false);
  const [young, setYoung] = useState(false);
  const [kind, setKind] = useState<AccountKind>('student');
  const [f, setF] = useState({ name: '', password: '', dob: '', display: '', classCode, schoolName: '', email: '' });
  const { errors, setErrors, field, attrs } = useFields<keyof Errors>();
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState(false);
  if (me && deleting)
    return <DeleteForm onBack={() => setDeleting(false)} onDeleted={() => (setDeleting(false), setMode('in'), setNote({ text: 'Your account is deleted.' }))} />;
  if (me)
    return (
      <div className="form" data-testid="site-signed-in">
        <Title>Your account</Title>
        <p className="note ok">
          Signed in as <b>{me.display}</b> ({me.name}), {me.seat ? 'a class seat' : `a${me.kind === 'educator' ? 'n' : ''} ${me.kind}`}.
        </p>
        <p className="muted">Your projects online, your classes and the forum are together on one page. In Tariro Studio it opens from your name in the title bar.</p>
        <div className="form-actions">
          <a className="btn primary" href="/app/?dashboard=1" data-testid="site-open-dashboard">
            {me.kind === 'educator' ? 'Go to your classes' : me.kind === 'school' ? 'Go to your school' : 'Go to your work'}
          </a>
          <a className="btn" href="/app/" data-testid="site-open-app-signed-in">
            Open Tariro Studio
          </a>
          <button type="button" className="btn" onClick={() => void account.signOut()} data-testid="site-signout">
            Sign out
          </button>
        </div>
        <button type="button" className="link-btn quiet" onClick={() => setDeleting(true)} data-testid="site-delete">
          Delete my account
        </button>
      </div>
    );
  if (checked && !online)
    return (
      <div className="form">
        <Title>Accounts are not available here</Title>
        <p className="note">This copy of the site is not connected to a Tariro server. The installed Tariro Studio works without an account.</p>
      </div>
    );
  if (!checked)
    return (
      <div className="form">
        <Title>{mode === 'up' ? 'Create an account' : 'Sign in'}</Title>
      </div>
    );
  if (mode === 'forgot') return <ForgotForm onBack={() => (setMode('in'), setNote(null))} />;
  const age = f.dob && /^\d{4}-\d{2}-\d{2}$/.test(f.dob) ? yearsSince(f.dob) : null;
  const child = kind === 'student' && age !== null && age < 13;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setF({ ...f, [k]: e.target.value });
    if (k === 'classCode') onClassCode?.(e.target.value);
    if (errors[k as keyof Errors]) setErrors({ ...errors, [k]: undefined });
  };
  const validate = (): Errors => {
    const e: Errors = {};
    const name = f.name.trim();
    if (!name) e.name = mode === 'in' ? 'Enter your email or username.' : 'Choose a username.';
    else if (mode === 'up' && !NAME_RULE.test(name)) e.name = 'Use 3 to 32 letters, digits, - or _. No spaces.';
    if (!f.password) e.password = 'Enter a password.';
    else if (mode === 'up' && f.password.length < PASSWORD_MIN) e.password = `Use at least ${PASSWORD_MIN} characters.`;
    else if (f.password.length > 200) e.password = 'Use 200 characters or fewer.';
    if (mode === 'in') return e;
    if (f.email.trim() && !child && !EMAIL_RULE.test(f.email.trim().toLowerCase())) e.email = 'Check the email address.';
    if (kind === 'school') {
      if (!f.schoolName.trim()) e.schoolName = 'Enter the school’s name.';
      return e;
    }
    if (!f.dob) e.dob = 'Enter your date of birth.';
    else if (age === null || Date.parse(f.dob) > Date.now()) e.dob = 'Check the date.';
    else if (age > 120) e.dob = 'Check the year.';
    else if (providers.passwordSignup === false && age >= 13) e.dob = 'From 13, go back and sign up with Google, Facebook or GitHub.';
    else if (kind === 'educator' && age < 18) e.dob = 'Educators are 18 or over. Sign up as a student instead.';
    else if (kind === 'student' && age < 13 && !f.classCode.trim()) e.classCode = 'Under 13? Ask your teacher for the class code.';
    if (f.classCode.trim() && !/^[A-Za-z0-9]{6,12}$/.test(f.classCode.trim())) e.classCode = 'A class code is 9 letters and digits.';
    return e;
  };
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const e = validate();
    setErrors(e);
    setNote(null);
    if (Object.values(e).some(Boolean)) return;
    setBusy(true);
    try {
      if (mode === 'in') await account.signIn(f.name.trim(), f.password);
      else
        await account.signUp({
          kind,
          name: f.name.trim(),
          password: f.password,
          ...(kind === 'school' ? { schoolName: f.schoolName.trim() } : { dob: f.dob }),
          ...(f.display.trim() ? { display: f.display.trim() } : {}),
          ...(f.classCode.trim() ? { classCode: f.classCode.trim().toUpperCase() } : {}),
          ...(f.email.trim() && !child ? { email: f.email.trim() } : {}),
        });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'That did not work. Try again.';
      // The server's answer lands next to the field it is about.
      if (/name is taken/i.test(message)) setErrors({ name: 'That username is taken. Try another.' });
      else if (/class code|no class/i.test(message)) setErrors({ classCode: message });
      else if (/email/i.test(message) && mode === 'up') setErrors({ email: message });
      else setNote({ text: message, bad: true });
    } finally {
      setBusy(false);
    }
  };
  const switchTo = (m: 'in' | 'up') => (setMode(m), setYoung(false), setErrors({}), setNote(null), setShown(false));
  const up = mode === 'up';
  const services = providers.passwordSignup === false;
  const other = (
    <p className="auth-switch">
      {up ? 'Have an account?' : 'New to Tariro?'}{' '}
      <button type="button" className="link-btn" onClick={() => switchTo(up ? 'in' : 'up')} data-testid={up ? 'site-mode-in' : 'site-mode-up'}>
        {up ? 'Sign in' : 'Create an account'}
      </button>
    </p>
  );
  if (up && services && !young)
    return (
      <div className="form" data-testid="site-signup-services">
        <Title sub="We get your email address from them, never your password">Create an account</Title>
        <ProviderButtons stack {...(returnTo ? { returnTo } : {})} />
        <Agree />
        <button type="button" className="btn young" onClick={() => (setYoung(true), setKind('student'))} data-testid="site-young">
          Under 13? Join with a class code
        </button>
        {other}
      </div>
    );
  return (
    <form className={`form${up ? ' wide' : ''}`} onSubmit={(e) => void submit(e)} noValidate data-testid="site-account-form">
      <Title sub={returnTo ? 'Tariro Studio online opens once you are signed in' : up && services ? 'Your teacher gives you the class code. No email needed' : up ? 'For your projects, classes and live lessons' : 'Your projects and classes are where you left them'}>{up ? 'Create an account' : 'Sign in'}</Title>
      {!up && services && (
        <>
          <ProviderButtons stack {...(returnTo ? { returnTo } : {})} />
          <p className="auth-or">Or with a username</p>
        </>
      )}
      {up && !services && <KindPicker kind={kind} onPick={(k) => (setKind(k), setErrors({}))} testid="site-kind" />}
      <div className="fields">
        {field(
          'name',
          up ? 'Username' : 'Email or username',
          <input value={f.name} onChange={set('name')} autoComplete="username" maxLength={up ? 32 : 254} {...attrs('name')} data-testid="site-name" />,
          up ? 'Make one up, not your real name' : undefined,
        )}
        {up && kind !== 'school' && field('display', 'Display name (optional)', <input value={f.display} onChange={set('display')} maxLength={40} data-testid="site-display" />, 'What your class sees')}
        {up && kind === 'school' && field('schoolName', 'School name', <input value={f.schoolName} onChange={set('schoolName')} maxLength={120} {...attrs('schoolName')} data-testid="site-schoolname" />)}
        <div className="with-show">
          {field(
            'password',
            'Password',
            <input type={shown ? 'text' : 'password'} value={f.password} onChange={set('password')} autoComplete={up ? 'new-password' : 'current-password'} maxLength={200} {...attrs('password')} data-testid="site-password" />,
            up ? `At least ${PASSWORD_MIN} characters` : 'Class seat? Use the login code from your teacher',
          )}
          <button type="button" className="link-btn show" onClick={() => setShown(!shown)} aria-pressed={shown} aria-label="Show password" data-testid="site-show-password">
            {shown ? 'Hide' : 'Show'}
          </button>
        </div>
        {up && kind !== 'school' && field('dob', 'Date of birth', <input type="date" value={f.dob} onChange={set('dob')} max={new Date().toISOString().slice(0, 10)} {...attrs('dob')} data-testid="site-dob" />, 'Only for the age rules')}
        {up && !services && !child && field('email', 'Email (optional)', <input type="email" value={f.email} onChange={set('email')} autoComplete="email" maxLength={254} {...attrs('email')} data-testid="site-email" />, providers.reset ? 'To sign in, and reset a lost password' : 'To sign in with, for 13 and over')}
        {up &&
          kind === 'student' &&
          field(
            'classCode',
            child || services ? 'Class code' : 'Class code (optional)',
            <input value={f.classCode} onChange={set('classCode')} maxLength={12} autoCapitalize="characters" className="code-input" {...attrs('classCode')} data-testid="site-classcode" />,
            child || services ? 'Under 13, you join through your teacher’s class. No email needed' : 'If your teacher gave you one',
          )}
      </div>
      {!up && (
        <button type="button" className="link-btn forgot" onClick={() => (setMode('forgot'), setNote(null))} data-testid="site-forgot">
          Forgotten your password?
        </button>
      )}
      <Note note={note} />
      {up && <Agree />}
      <button type="submit" className="btn primary" disabled={busy || !checked} data-testid="site-account-submit">
        {busy ? 'One moment…' : up ? 'Create account' : 'Sign in'}
      </button>
      {!services && <ProviderButtons {...(returnTo ? { returnTo } : {})} />}
      {up && services && (
        <button type="button" className="link-btn" onClick={() => (setYoung(false), setErrors({}), setNote(null))} data-testid="site-young-back">
          13 or over? Go back
        </button>
      )}
      {other}
    </form>
  );
}

/** After a sign-in service: the few things Tariro needs to finish the account (13 and over). */
export function FinishForm({ finish }: { finish: string }) {
  const [info, setInfo] = useState<{ provider: Service; email: string | null; name: string; app: boolean } | null>(null);
  const [gone, setGone] = useState<string | null>(null);
  const [kind, setKind] = useState<AccountKind>('student');
  const [f, setF] = useState({ name: '', dob: '', display: '', schoolName: '' });
  const { setErrors, field, attrs } = useFields<'name' | 'dob' | 'schoolName' | 'display'>();
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [done, setDone] = useState<'app' | 'site' | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ provider: Service; email: string | null; name: string; app: boolean }>('GET', `/api/auth/finish/${encodeURIComponent(finish)}`).then(
      (i) => (setInfo(i), setF((v) => ({ ...v, name: i.name }))),
      (e: Error) => setGone(e.message),
    );
  }, [finish]);
  if (gone) return <p className="note bad" data-testid="site-finish-gone">{gone}</p>;
  if (!info) return <p className="muted">One moment…</p>;
  if (done === 'app')
    return (
      <div className="form" data-testid="site-finish-app">
        <p className="note ok">Your account is ready. Go back to Tariro Studio: it carries on with your account. You can close this tab.</p>
      </div>
    );
  const who = SERVICES[info.provider];
  const age = f.dob && /^\d{4}-\d{2}-\d{2}$/.test(f.dob) ? yearsSince(f.dob) : null;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const e: Partial<Record<'name' | 'dob' | 'schoolName', string>> = {};
    if (!NAME_RULE.test(f.name.trim())) e.name = 'Use 3 to 32 letters, digits, - or _. No spaces.';
    if (kind === 'school' && !f.schoolName.trim()) e.schoolName = 'Enter the school’s name.';
    if (kind !== 'school') {
      if (!f.dob || age === null || Date.parse(f.dob) > Date.now() || age > 120) e.dob = 'Enter your date of birth.';
      else if (age < 13) e.dob = `${who} sign-in is for 13 and over. Ask your teacher for a class code and sign up with a username instead.`;
      else if (kind === 'educator' && age < 18) e.dob = 'Educators are 18 or over. Choose student instead.';
    }
    setErrors(e);
    setNote(null);
    if (Object.values(e).some(Boolean)) return;
    setBusy(true);
    try {
      const r = await api<{ token: string; app: boolean; return: string }>('POST', '/api/auth/finish', {
        finish,
        kind,
        name: f.name.trim(),
        ...(kind === 'school' ? { schoolName: f.schoolName.trim() } : { dob: f.dob }),
        ...(f.display.trim() ? { display: f.display.trim() } : {}),
      });
      await account.keepToken(r.token);
      if (r.app) setDone('app');
      else if (r.return.startsWith('/app/')) location.assign(r.return);
      else navigate('/account');
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'That did not work. Try again.';
      if (/name is taken/i.test(message)) setErrors({ name: 'That username is taken. Try another.' });
      else setNote({ text: message, bad: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="form" onSubmit={(e) => void submit(e)} noValidate data-testid="site-finish-form">
      <Title sub={`${who} says you are ${info.email ?? 'signed in'}. Next time, its button signs you straight in.`}>Finish your account</Title>
      <KindPicker kind={kind} onPick={setKind} testid="site-finish-kind" />
      {field('name', 'Username', <input value={f.name} onChange={set('name')} maxLength={32} {...attrs('name')} data-testid="site-finish-name" />, 'What others see on the forum. Not your real name.')}
      {kind !== 'school' && field('dob', 'Date of birth', <input type="date" value={f.dob} onChange={set('dob')} max={new Date().toISOString().slice(0, 10)} {...attrs('dob')} data-testid="site-finish-dob" />, 'Only used to apply the right rules. Never shown to anyone.')}
      {kind === 'school' && field('schoolName', 'School name', <input value={f.schoolName} onChange={set('schoolName')} maxLength={120} {...attrs('schoolName')} data-testid="site-finish-schoolname" />)}
      {kind !== 'school' && field('display', 'Display name (optional)', <input value={f.display} onChange={set('display')} maxLength={40} data-testid="site-finish-display" />)}
      <Note note={note} />
      <Agree />
      <button type="submit" className="btn primary" disabled={busy} data-testid="site-finish-submit">
        {busy ? 'One moment…' : 'Create account'}
      </button>
    </form>
  );
}

/** The link from a reset email: choose a new password (then signed in). */
export function ResetForm({ token }: { token: string }) {
  const [f, setF] = useState({ password: '', confirm: '' });
  const { setErrors, field, attrs } = useFields<'password' | 'confirm'>();
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const e: Partial<Record<'password' | 'confirm', string>> = {};
    if (f.password.length < PASSWORD_MIN) e.password = `Use at least ${PASSWORD_MIN} characters.`;
    else if (f.confirm !== f.password) e.confirm = 'The two passwords are different.';
    setErrors(e);
    if (Object.values(e).some(Boolean)) return;
    setBusy(true);
    try {
      const r = await api<{ token: string }>('POST', '/api/password/reset', { token, password: f.password });
      await account.keepToken(r.token);
      navigate('/account');
    } catch (err) {
      setNote({ text: err instanceof ApiError ? err.message : 'That did not work. Try again.', bad: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="form" onSubmit={(e) => void submit(e)} noValidate data-testid="site-reset-form">
      <Title>Choose a new password</Title>
      {field('password', 'New password', <input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" maxLength={200} {...attrs('password')} data-testid="site-reset-password" />, `At least ${PASSWORD_MIN} characters.`)}
      {field('confirm', 'New password again', <input type="password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} autoComplete="new-password" maxLength={200} {...attrs('confirm')} data-testid="site-reset-confirm" />)}
      <Note note={note} />
      <button type="submit" className="btn primary" disabled={busy} data-testid="site-reset-submit">
        {busy ? 'One moment…' : 'Save and sign in'}
      </button>
    </form>
  );
}
