import { useEffect, useState, type ReactNode } from 'react';
import { online, useOnline } from './api';
import { Auth } from './OnlinePanel';

/**
 * In a browser, Tariro Studio is only for people who are signed in to the Tariro server the page came
 * from. The server keeps the app's page and files from anyone else (server.ts); this covers what
 * happens once the page is open: signing out, a session that ends, or a server with no website of its
 * own. An open project stays as it is underneath, and is there again after signing in.
 *
 * The desktop and Android apps, and a page no Tariro server is behind, are not asked to sign in.
 */
export function SignInGate({ children }: { children: ReactNode }) {
  const { available, mode, checked, me, unanswered } = useOnline();
  useEffect(() => {
    void online.detect();
  }, []);
  const locked = mode === 'here' && !me;
  const open = available !== undefined && !locked;
  const [opened, setOpened] = useState(false);
  // Once opened, the app stays in place under the sign-in screen, with its project.
  if (open && !opened) setOpened(true);
  return (
    <>
      {(open || opened) && (
        <div style={{ display: 'contents' }} inert={locked}>
          {children}
        </div>
      )}
      {locked && checked && (
        <div className="ol-gate" role="dialog" aria-modal="true" aria-labelledby="ol-gate-title" data-testid="signin-gate">
          <main>
            <h1 id="ol-gate-title">Sign in to {opened ? 'carry on' : 'open Tariro Studio'}</h1>
            {opened && <p className="ol-muted">The project you had open is still here.</p>}
            {unanswered && (
              <button type="button" className="btn" onClick={() => void online.retry()} data-testid="signin-retry">
                Tariro Online could not be reached. Try again
              </button>
            )}
            <Auth />
          </main>
        </div>
      )}
    </>
  );
}
