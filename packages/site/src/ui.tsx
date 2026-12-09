import { useState, type ReactNode } from 'react';
import { account, ApiError, NAME_RULE, onLinkClick, PASSWORD_MIN, useAccount, useCart, usePath, yearsSince } from './lib';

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
            <Link to="/account" className="cart-link hide-narrow" data-testid="site-signin-link">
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
          <Link to="/account" className="cart-link" onClick={() => setOpen(false)}>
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
          <a href="/app/">Open Tariro Studio</a>
        </nav>
      </div>
    </footer>
  );
}

// ───────────────────────────── sign up and sign in

type Errors = Partial<Record<'name' | 'password' | 'confirm' | 'dob' | 'classCode' | 'schoolName' | 'display', string>>;

export function AccountForm({ initial = 'up' }: { initial?: 'in' | 'up' }) {
  const { online, checked, me } = useAccount();
  const [mode, setMode] = useState<'in' | 'up'>(initial);
  const [kind, setKind] = useState<'student' | 'educator' | 'school'>('student');
  const [f, setF] = useState({ name: '', password: '', confirm: '', dob: '', display: '', classCode: '', schoolName: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  if (me)
    return (
      <div className="form" data-testid="site-signed-in">
        <p className="note ok">
          Signed in as <b>{me.display}</b> ({me.name}), {me.seat ? 'a class seat' : `a${me.kind === 'educator' ? 'n' : ''} ${me.kind}`}.
        </p>
        <p className="muted">Tariro Studio opens with this account: your projects online, your classes and the forum are under your name in its title bar.</p>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <a className="btn primary" href="/app/" data-testid="site-open-app-signed-in">
            Open Tariro Studio
          </a>
          <button type="button" className="btn" onClick={() => void account.signOut()} data-testid="site-signout">
            Sign out
          </button>
        </div>
      </div>
    );
  if (checked && !online)
    return <p className="note">Accounts are not available here. This copy of the site is not connected to a Tariro server. Tariro Studio itself works without an account.</p>;
  const age = f.dob && /^\d{4}-\d{2}-\d{2}$/.test(f.dob) ? yearsSince(f.dob) : null;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setF({ ...f, [k]: e.target.value });
    if (errors[k as keyof Errors]) setErrors({ ...errors, [k]: undefined });
  };
  const validate = (): Errors => {
    const e: Errors = {};
    const name = f.name.trim();
    if (!name) e.name = 'Choose a username.';
    else if (mode === 'up' && !NAME_RULE.test(name)) e.name = 'Use 3 to 32 letters, digits, - or _. No spaces.';
    if (!f.password) e.password = 'Enter a password.';
    else if (mode === 'up' && f.password.length < PASSWORD_MIN) e.password = `Use at least ${PASSWORD_MIN} characters.`;
    else if (f.password.length > 200) e.password = 'Use 200 characters or fewer.';
    if (mode === 'in') return e;
    if (f.confirm !== f.password) e.confirm = 'The two passwords are different.';
    if (kind === 'school') {
      if (!f.schoolName.trim()) e.schoolName = 'Enter the school’s name.';
      return e;
    }
    if (!f.dob) e.dob = 'Enter your date of birth.';
    else if (age === null || Date.parse(f.dob) > Date.now()) e.dob = 'Check the date.';
    else if (age > 120) e.dob = 'Check the year.';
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
        });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'That did not work. Try again.';
      // The server's answer lands next to the field it is about.
      if (/name is taken/i.test(message)) setErrors({ name: 'That username is taken. Try another.' });
      else if (/class code|no class/i.test(message)) setErrors({ classCode: message });
      else setNote({ text: message, bad: true });
    } finally {
      setBusy(false);
    }
  };
  const field = (k: keyof Errors, label: ReactNode, input: ReactNode, hint?: ReactNode) => (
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
  const attrs = (k: keyof Errors) => ({ 'aria-invalid': errors[k] ? true : undefined, 'aria-describedby': errors[k] ? `err-${k}` : undefined });
  return (
    <form className="form" onSubmit={(e) => void submit(e)} noValidate data-testid="site-account-form">
      <div className="seg" role="tablist" aria-label="Sign up or sign in">
        <button type="button" role="tab" aria-selected={mode === 'up'} onClick={() => (setMode('up'), setErrors({}), setNote(null))} data-testid="site-mode-up">
          Sign up
        </button>
        <button type="button" role="tab" aria-selected={mode === 'in'} onClick={() => (setMode('in'), setErrors({}), setNote(null))} data-testid="site-mode-in">
          Sign in
        </button>
      </div>
      {mode === 'up' && (
        <fieldset className="kinds">
          <legend>I am</legend>
          {(
            [
              ['student', 'A student', 'Projects, classes and the code agent'],
              ['educator', 'An educator', 'Classes, live lessons, your students’ work'],
              ['school', 'A school', 'Your educators together; approved by Tariro first'],
            ] as const
          ).map(([k, title, text]) => (
            <label key={k} className="kind">
              <input type="radio" name="kind" checked={kind === k} onChange={() => (setKind(k), setErrors({}))} data-testid={`site-kind-${k}`} />
              <b>{title}</b>
              <small>{text}</small>
            </label>
          ))}
        </fieldset>
      )}
      {field('name', 'Username', <input value={f.name} onChange={set('name')} autoComplete="username" maxLength={32} {...attrs('name')} data-testid="site-name" />, mode === 'up' ? 'Make one up: not your real name.' : undefined)}
      {field(
        'password',
        mode === 'in' ? 'Password' : 'Password',
        <input type="password" value={f.password} onChange={set('password')} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} maxLength={200} {...attrs('password')} data-testid="site-password" />,
        mode === 'up' ? `At least ${PASSWORD_MIN} characters.` : 'A class seat: the login code from your teacher.',
      )}
      {mode === 'up' && field('confirm', 'Password again', <input type="password" value={f.confirm} onChange={set('confirm')} autoComplete="new-password" maxLength={200} {...attrs('confirm')} data-testid="site-confirm" />)}
      {mode === 'up' && kind !== 'school' && field('dob', 'Date of birth', <input type="date" value={f.dob} onChange={set('dob')} max={new Date().toISOString().slice(0, 10)} {...attrs('dob')} data-testid="site-dob" />, 'Only used to apply the right rules. Never shown to anyone.')}
      {mode === 'up' && kind === 'student' &&
        field(
          'classCode',
          age !== null && age < 13 ? 'Class code (needed under 13)' : 'Class code (optional)',
          <input value={f.classCode} onChange={set('classCode')} maxLength={12} autoCapitalize="characters" {...attrs('classCode')} data-testid="site-classcode" />,
          age !== null && age < 13 ? 'Students under 13 join through their teacher’s class.' : 'If your teacher gave you one, you join their class straight away.',
        )}
      {mode === 'up' && kind === 'school' && field('schoolName', 'School name', <input value={f.schoolName} onChange={set('schoolName')} maxLength={120} {...attrs('schoolName')} data-testid="site-schoolname" />, 'Tariro checks schools before they can act as one.')}
      {mode === 'up' && kind !== 'school' && field('display', 'Display name (optional)', <input value={f.display} onChange={set('display')} maxLength={40} data-testid="site-display" />, 'What your class sees. Leave it empty to use your username.')}
      {note && (
        <p className={`note${note.bad ? ' bad' : ''}`} role="alert" data-testid="site-account-note">
          {note.text}
        </p>
      )}
      <button type="submit" className="btn primary" disabled={busy || !checked} data-testid="site-account-submit">
        {busy ? 'One moment…' : mode === 'in' ? 'Sign in' : 'Create account'}
      </button>
      {mode === 'up' && <p className="muted" style={{ fontSize: 14 }}>No email is asked for. Lost passwords are reset by your teacher or the person who runs this server.</p>}
    </form>
  );
}
