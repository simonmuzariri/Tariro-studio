import { useEffect, useState } from 'react';
import { account, ApiError, appReturn, navigate, openApp, useAccount, useSearch, useTitle } from '../lib';
import { AccountForm, FinishForm, Icons, Link, ResetForm } from '../ui';

/** What the address asks for: a sign-in with Google, Facebook or GitHub coming back, finishing a new account, or a reset link. */
function useAccountStep() {
  const q = new URLSearchParams(useSearch());
  return { signin: q.get('signin'), finish: q.get('finish'), reset: q.get('reset') };
}

/** Shown on the keycaps until someone types their own. */
const EXAMPLE_CODE = 'K7MPX4RHT';

/** The workbench beside the form: the robot arm, the blocks that move it, and a class code as it is typed. */
function Bench({ code }: { code: string }) {
  const typed = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 9);
  return (
    <aside className="auth-art">
      <img src="/shots/close-bench.webp" alt="A robot arm wired to a board on Tariro Studio’s 3D workbench" width={1600} height={1000} fetchPriority="high" />
      <div className="art-card art-class" aria-hidden="true">
        <b>{typed ? 'Your class code' : 'Join a class with its code'}</b>
        <span className="keycaps">
          {Array.from({ length: 9 }, (_, i) => (
            <kbd key={i} className={typed && !typed[i] ? 'empty' : undefined}>
              {typed ? typed[i] : EXAMPLE_CODE[i]}
            </kbd>
          ))}
        </span>
      </div>
      <div className="art-card art-blocks" aria-hidden="true">
        <span className="blk hat">when board starts up</span>
        <span className="blk servo">
          set servo on pin <i>9</i> to <i>90</i> degrees
        </span>
        <span className="blk wait">
          wait <i>1</i> seconds
        </span>
      </div>
    </aside>
  );
}

export function Account() {
  useTitle('Sign up or sign in');
  const { me } = useAccount();
  // Sent here from Tariro Studio, which needs a sign-in: go back to it once there is one.
  const [returnTo] = useState(appReturn);
  const classCode = new URLSearchParams(returnTo?.split('?')[1] ?? '').get('class') ?? '';
  const [code, setCode] = useState(classCode);
  const step = useAccountStep();
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!step.signin) return;
    // The one-time code from the sign-in service: swap it for the session, then tidy the address.
    void account.exchange(step.signin).then(
      () => navigate('/account'),
      (e: unknown) => setFailed(e instanceof ApiError ? e.message : 'That sign-in did not finish. Try again.'),
    );
  }, [step.signin]);
  const opening = !!me && !!returnTo && !failed;
  useEffect(() => {
    if (opening) void openApp(returnTo).catch((e: unknown) => setFailed(e instanceof ApiError ? e.message : 'Tariro Studio did not open. Try again.'));
  }, [opening, returnTo]);
  const initial = returnTo ? (classCode ? 'up' : 'in') : location.pathname === '/signin' ? 'in' : 'up';
  return (
    <main className="auth">
      <div className="auth-card">
        <Link to="/" className="auth-logo" aria-label="Tariro Studio home">
          <img src="/logo.png" alt="Tariro Studio" width={86} height={26} />
        </Link>
        <Link to="/" className="auth-close" aria-label="Back to the site" data-testid="site-account-close">
          <Icons.Close />
        </Link>
        <section className="auth-side">
          <div className="auth-body">
            {failed && (
              <p className="note bad" role="alert" data-testid="site-signin-failed">
                {failed}
              </p>
            )}
            {step.finish ? (
              <FinishForm finish={step.finish} />
            ) : step.reset ? (
              <ResetForm token={step.reset} />
            ) : step.signin && !failed ? (
              <h1 className="auth-wait">Signing you in…</h1>
            ) : opening ? (
              <h1 className="auth-wait">Opening Tariro Studio…</h1>
            ) : (
              <AccountForm initial={initial} onClassCode={setCode} {...(returnTo ? { returnTo, classCode } : {})} />
            )}
          </div>
          <p className="auth-foot">
            <Link to="/docs/classes">How accounts work</Link>
            <Link to="/privacy">Privacy</Link>
            <Link to="/terms">Terms</Link>
          </p>
        </section>
        <Bench code={code} />
      </div>
    </main>
  );
}
