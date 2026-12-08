/**
 * The shared parts library in the Part Creator: the library's address (off until the learner adds one),
 * their account, approved parts to browse and install into their own library, what they sent and
 * what reviewers said, and, for moderators, the parts waiting for review.
 */
import { useCallback, useEffect, useState } from 'react';
import { PART_CATEGORIES, PART_CATEGORY_NAMES, compareVersions, type CustomPart } from '@tariro-studio/core';
import { Download, Search } from '../ui/icons';
import { listParts, savePart } from './partLibrary';
import * as lib from './libraryClient';

type Note = { text: string; bad?: boolean } | null;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** A part's behaviour, in a word or two. */
const DOES: Record<string, string> = { none: 'no electronics', switch: 'switch', 'digital-sensor': 'digital sensor', 'analog-sensor': 'analog sensor', light: 'light', sound: 'buzzer', motor: 'motor', servo: 'servo' };
const pinsText = (n: number) => (n ? `${n} pin${n === 1 ? '' : 's'}` : 'no pins');
const STATUS: Record<lib.Listing['status'], string> = { submitted: 'Waiting for review', approved: 'Shared', rejected: 'Returned', removed: 'Taken down' };

export function SharedLibrary() {
  const [address, setAddress] = useState(lib.libraryAddress());
  const [draft, setDraft] = useState(address);
  const [session, setSession] = useState(lib.currentSession());
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);
  const run = async (what: () => Promise<void>) => {
    setBusy(true);
    setNote(null);
    try {
      await what();
    } catch (e) {
      setNote({ text: errText(e), bad: true });
      setSession(lib.currentSession());
    } finally {
      setBusy(false);
    }
  };

  if (!address)
    return (
      <section className="sl" aria-label="Shared library" data-testid="shared-library">
        <h3>Share parts with your school or club</h3>
        <p className="pc-muted">
          A shared library is a small server your school, club or team runs (it comes with Tariro Studio: packages/parts-server). Parts sent to it wait for a moderator before others see them. Nothing leaves this device until you add its address here.
        </p>
        <form
          className="sl-row"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              lib.setLibraryAddress(draft);
              try {
                await lib.checkLibrary();
              } catch (err) {
                // Not a library there: nothing is kept.
                lib.setLibraryAddress('');
                throw err;
              }
              setAddress(lib.libraryAddress());
            });
          }}
        >
          <label className="pc-field sl-grow">
            <span>Library address</span>
            <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="https://parts.example-school.org" inputMode="url" autoComplete="url" data-testid="sl-address" />
          </label>
          <button type="submit" className="btn small primary" disabled={busy || !draft.trim()} data-testid="sl-connect">
            Connect
          </button>
        </form>
        {note && <p className={`pc-note${note.bad ? ' bad' : ''}`} role="status" data-testid="sl-note">{note.text}</p>}
      </section>
    );

  return (
    <section className="sl" aria-label="Shared library" data-testid="shared-library">
      <div className="sl-bar">
        <span className="sl-where" data-tip={address}>
          {address.replace(/^https?:\/\//, '')}
        </span>
        <button
          type="button"
          className="btn small ghost"
          onClick={() => {
            lib.setLibraryAddress('');
            setAddress('');
            setSession(null);
          }}
          data-testid="sl-disconnect"
        >
          Change address
        </button>
        <span className="pc-head-gap" />
        {session ? (
          <>
            <span className="sl-who" data-testid="sl-who">
              {session.name}
              {session.role !== 'member' ? ` · ${session.role}` : ''}
            </span>
            <button type="button" className="btn small ghost" onClick={() => void run(async () => (await lib.signOut(), setSession(null)))} data-testid="sl-sign-out">
              Sign out
            </button>
          </>
        ) : null}
      </div>
      {note && <p className={`pc-note${note.bad ? ' bad' : ''}`} role="status" data-testid="sl-note">{note.text}</p>}
      {!session && <Account onSession={setSession} run={run} busy={busy} />}
      <Browse session={session} run={run} setNote={setNote} />
      {session && <Mine />}
      {session && session.role !== 'member' && <Review run={run} setNote={setNote} />}
    </section>
  );
}

function Account({ onSession, run, busy }: { onSession(s: lib.Session): void; run(f: () => Promise<void>): Promise<void>; busy: boolean }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  return (
    <form
      className="sl-account"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => onSession(await lib.signIn(name, password)));
      }}
      data-testid="sl-account"
    >
      <p className="pc-muted">Sign in to send your parts and report a problem. Anyone can browse.</p>
      <div className="sl-row">
        <label className="pc-field sl-grow">
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" data-testid="sl-name" />
        </label>
        <label className="pc-field sl-grow">
          <span>Password</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" data-testid="sl-password" />
        </label>
      </div>
      <div className="sl-row">
        <button type="submit" className="btn small primary" disabled={busy || !name || !password} data-testid="sl-sign-in">
          Sign in
        </button>
        <button type="button" className="btn small" disabled={busy || !name || password.length < 10} onClick={() => void run(async () => onSession(await lib.signUp(name, password)))} data-tip="A password of 10 characters or more" data-testid="sl-sign-up">
          Make an account
        </button>
      </div>
    </form>
  );
}

function Browse({ session, run, setNote }: { session: lib.Session | null; run(f: () => Promise<void>): Promise<void>; setNote(n: Note): void }) {
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [items, setItems] = useState<lib.Listing[] | null>(null);
  const [mine, setMine] = useState<Map<string, string>>(new Map());
  const load = useCallback(
    () =>
      void run(async () => {
        setItems(await lib.browse(q, category));
        setMine(new Map((await listParts()).map((e) => [e.part.id, e.part.version])));
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [q, category],
  );
  useEffect(load, [category]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="sl-block">
      <h3>Parts to use</h3>
      <form
        className="sl-row"
        onSubmit={(e) => {
          e.preventDefault();
          load();
        }}
      >
        <label className="pc-field sl-grow">
          <span className="sr-only">Search</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" data-testid="sl-search" />
        </label>
        <label className="pc-field">
          <span className="sr-only">Category</span>
          <select value={category} onChange={(e) => setCategory(e.target.value)} data-testid="sl-category">
            <option value="">Every kind</option>
            {PART_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {PART_CATEGORY_NAMES[c]}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn small" aria-label="Search">
          <Search className="icon sm" aria-hidden="true" />
        </button>
      </form>
      {items === null ? null : !items.length ? (
        <p className="pc-muted">No shared parts{q ? ` match “${q}”` : ' yet'}.</p>
      ) : (
        <ul className="pc-list" data-testid="sl-list">
          {items.map((p) => {
            const have = mine.get(p.id);
            const installed = have !== undefined && compareVersions(have, p.version) >= 0;
            return (
              <li key={`${p.id}@${p.version}`} className="pc-item" data-testid="sl-item">
                <div className="pc-item-text">
                  <b>{p.name}</b>
                  <small>
                    {PART_CATEGORY_NAMES[p.category as keyof typeof PART_CATEGORY_NAMES] ?? p.category} · v{p.version} · {pinsText(p.pins)} · by {p.owner}
                  </small>
                </div>
                <div className="pc-item-actions">
                  <button
                    type="button"
                    className="btn small"
                    disabled={installed}
                    onClick={() =>
                      void run(async () => {
                        await savePart(await lib.download(p.id, p.version));
                        setMine(new Map(mine).set(p.id, p.version));
                        setNote({ text: `${p.name} ${p.version} is in your parts. Put it on the bench from My parts.` });
                      })
                    }
                    data-testid="sl-install"
                  >
                    <Download className="icon sm" aria-hidden="true" />
                    {installed ? 'In your parts' : have ? `Update to ${p.version}` : 'Add to my parts'}
                  </button>
                  {session && (
                    <button
                      type="button"
                      className="btn small ghost"
                      onClick={() => {
                        const reason = window.prompt(`What is wrong with ${p.name}? A moderator will look at it.`);
                        if (reason?.trim()) void run(async () => (await lib.report(p.id, p.version, reason.trim()), setNote({ text: 'Thanks: a moderator will look at it.' })));
                      }}
                      data-testid="sl-report"
                    >
                      Report
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Mine() {
  const [items, setItems] = useState<lib.Listing[] | null>(null);
  useEffect(() => void lib.mySubmissions().then(setItems, () => setItems([])), []);
  if (!items?.length) return null;
  return (
    <div className="sl-block">
      <h3>What you sent</h3>
      <ul className="pc-list" data-testid="sl-mine">
        {items.map((p) => (
          <li key={`${p.id}@${p.version}`} className="pc-item">
            <div className="pc-item-text">
              <b>
                {p.name} v{p.version}
              </b>
              <small>
                <span className={`sl-status ${p.status}`}>{STATUS[p.status]}</span>
                {p.notes ? ` · “${p.notes}”` : ''}
              </small>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Review({ run, setNote }: { run(f: () => Promise<void>): Promise<void>; setNote(n: Note): void }) {
  const [items, setItems] = useState<lib.Listing[] | null>(null);
  const [reports, setReports] = useState<Awaited<ReturnType<typeof lib.openReports>>>([]);
  const load = useCallback(() => void run(async () => (setItems(await lib.reviewQueue()), setReports(await lib.openReports()))), [run]);
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps
  const decide = (p: lib.Listing, action: 'approve' | 'reject') => {
    const notes = action === 'reject' ? window.prompt(`Why is ${p.name} going back? The maker reads this.`) : '';
    if (action === 'reject' && !notes?.trim()) return;
    void run(async () => {
      await lib.review(p.id, p.version, action, notes?.trim() ?? '');
      setNote({ text: `${p.name} ${p.version}: ${action === 'approve' ? 'shared' : 'returned to its maker'}.` });
      setItems(await lib.reviewQueue());
    });
  };
  return (
    <div className="sl-block">
      <h3>
        Waiting for review <span className="pc-count">{items?.length ?? ''}</span>
      </h3>
      {!items?.length ? (
        <p className="pc-muted">Nothing is waiting.</p>
      ) : (
        <ul className="pc-list" data-testid="sl-queue">
          {items.map((p) => (
            <li key={`${p.id}@${p.version}`} className="pc-item" data-testid="sl-queue-item">
              <div className="pc-item-text">
                <b>
                  {p.name} v{p.version}
                </b>
                <small>
                  by {p.owner} · {pinsText(p.pins)} · {DOES[p.behaviour] ?? p.behaviour} · {Math.ceil(p.bytes / 1000)} KB
                </small>
              </div>
              <div className="pc-item-actions">
                <button type="button" className="btn small primary" onClick={() => decide(p, 'approve')} data-testid="sl-approve">
                  Approve
                </button>
                <button type="button" className="btn small" onClick={() => decide(p, 'reject')} data-testid="sl-reject">
                  Return
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {reports.length > 0 && (
        <>
          <h3>Reports</h3>
          <ul className="pc-list" data-testid="sl-reports">
            {reports.map((r) => (
              <li key={r.id} className="pc-item">
                <div className="pc-item-text">
                  <b>
                    {r.part_id} v{r.version}
                  </b>
                  <small>
                    {r.reporter}: “{r.reason}”
                  </small>
                </div>
                <div className="pc-item-actions">
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      const reason = window.prompt('Why is it taken down? Its maker reads this.');
                      if (reason?.trim()) void run(async () => (await lib.takeDown(r.part_id, r.version, reason.trim()), setReports(await lib.openReports()), setNote({ text: 'Taken down.' })));
                    }}
                    data-testid="sl-take-down"
                  >
                    Take down
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** In the editor (Part tab): send this version of the part to the shared library for review. */
export function ShareSection({ part, saved }: { part: CustomPart; saved: boolean }) {
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);
  const address = lib.libraryAddress();
  const session = lib.currentSession();
  return (
    <div className="sl-share" data-testid="sl-share">
      <h4>Shared library</h4>
      {!address ? (
        <p className="pc-muted">To share this part with your school or club, add your shared library in My parts → Shared library.</p>
      ) : !session ? (
        <p className="pc-muted">Sign in to the shared library (My parts → Shared library) to send this part.</p>
      ) : (
        <>
          <p className="pc-muted">Version {part.version} goes to a moderator first; others see it once it is approved.</p>
          <button
            type="button"
            className="btn small"
            disabled={busy || !saved}
            data-tip={saved ? undefined : 'Save it first: what you send is the version in your library'}
            onClick={() => {
              setBusy(true);
              setNote(null);
              void lib
                .publish(part)
                .then(() => setNote({ text: `Sent version ${part.version} for review.` }))
                .catch((e: unknown) => setNote({ text: errText(e), bad: true }))
                .finally(() => setBusy(false));
            }}
            data-testid="sl-publish"
          >
            Send for review
          </button>
        </>
      )}
      {note && <p className={`pc-note${note.bad ? ' bad' : ''}`} role="status" data-testid="sl-publish-note">{note.text}</p>}
    </div>
  );
}
