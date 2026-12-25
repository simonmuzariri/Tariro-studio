import { useEffect, useState } from 'react';
import { account, ApiError, appReturn, navigate, openApp, useAccount, useTitle } from '../lib';
import { AccountForm, FinishForm, Link, Pin, ResetForm } from '../ui';

/** What the address asks for: a sign-in with Google, Facebook or GitHub coming back, finishing a new account, or a reset link. */
function useAccountStep() {
  const q = new URLSearchParams(location.search);
  return { signin: q.get('signin'), finish: q.get('finish'), reset: q.get('reset') };
}

export function Account() {
  useTitle('Sign up or sign in');
  const { me } = useAccount();
  // Sent here from Tariro Studio, which needs a sign-in: go back to it once there is one.
  const [returnTo] = useState(appReturn);
  const classCode = new URLSearchParams(returnTo?.split('?')[1] ?? '').get('class') ?? '';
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
  return (
    <main className="wrap" style={{ paddingBottom: 80 }}>
      <div className="account" style={{ paddingTop: 48 }}>
        <div>
          <Pin code="RST">Account</Pin>
          <h1 className="account-title">{returnTo ? 'Sign in to open Tariro Studio' : 'Your Tariro account'}</h1>
          <p style={{ marginTop: 12, color: 'var(--text-2)' }}>{returnTo ? 'Tariro Studio online needs an account. ' : ''}One account for this site and for Tariro Studio: projects online, your classes and live lessons, and the forum.</p>
          {/* Sent here from the app: the form matters most, and on a phone it comes after this text. */}
          {!returnTo && (
            <ul style={{ marginTop: 16, color: 'var(--text-2)', paddingLeft: 20 }}>
              <li>Sign in with your email, Google, Facebook or GitHub (13 and over), or with a username.</li>
              <li>Students under 13 join through their teacher’s class code, with no email.</li>
              <li>Educators are 18 or over.</li>
              <li>Schools are approved by Tariro before they can act as a school.</li>
            </ul>
          )}
          <p style={{ marginTop: 16 }}>
            <Link to="/docs/classes">How accounts and classes work</Link>
          </p>
        </div>
        <div className="panel">
          {failed && (
            <p className="note bad" role="alert" data-testid="site-signin-failed">
              {failed}
            </p>
          )}
          {step.finish ? <FinishForm finish={step.finish} /> : step.reset ? <ResetForm token={step.reset} /> : step.signin && !failed ? <p className="muted">Signing you in…</p> : opening ? <p className="muted">Opening Tariro Studio…</p> : <AccountForm {...(returnTo ? { returnTo, classCode, initial: classCode ? 'up' : 'in' } : {})} />}
        </div>
      </div>
    </main>
  );
}
