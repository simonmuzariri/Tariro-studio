import { DOCS, docBySlug } from '../docs/content';
import { useTitle } from '../lib';
import { Link, Pin } from '../ui';

const GROUPS = ['Start', 'The app', 'Hardware', 'Help'] as const;

export function Docs({ slug }: { slug: string | null }) {
  const page = slug ? docBySlug(slug) : null;
  useTitle(page ? page.title : 'Documentation');
  const i = page ? DOCS.indexOf(page) : -1;
  return (
    <div className="wrap docs">
      <nav aria-label="Documentation">
        <Link to="/docs" className={!page ? 'on' : ''}>
          Overview
        </Link>
        {GROUPS.map((g) => (
          <div key={g} style={{ display: 'contents' }}>
            <span className="group">{g}</span>
            {DOCS.filter((d) => d.group === g).map((d) => (
              <Link key={d.slug} to={`/docs/${d.slug}`} className={page?.slug === d.slug ? 'on' : ''} aria-current={page?.slug === d.slug ? 'page' : undefined}>
                {d.title}
              </Link>
            ))}
          </div>
        ))}
      </nav>
      {slug && !page ? (
        <article className="doc">
          <h1>That page is not in the documentation</h1>
          <p>
            <Link to="/docs">See all the pages</Link>
          </p>
        </article>
      ) : page ? (
        <article className="doc" data-testid="doc-page">
          <Pin code={`P${i + 1}`}>{page.group}</Pin>
          <h1>{page.title}</h1>
          {page.body}
          <div className="pager">
            {i > 0 ? <Link to={`/docs/${DOCS[i - 1]!.slug}`}>← {DOCS[i - 1]!.title}</Link> : <span />}
            {i < DOCS.length - 1 ? <Link to={`/docs/${DOCS[i + 1]!.slug}`}>{DOCS[i + 1]!.title} →</Link> : <span />}
          </div>
        </article>
      ) : (
        <article className="doc" data-testid="doc-index">
          <Pin code="GND">Documentation</Pin>
          <h1>How to use Tariro Studio</h1>
          <p className="lead">From the first LED to uploading from a phone: the app, the kits, wiring and what to check when something does not work.</p>
          {GROUPS.map((g) => (
            <section key={g}>
              <h2>{g}</h2>
              <ul>
                {DOCS.filter((d) => d.group === g).map((d) => (
                  <li key={d.slug}>
                    <Link to={`/docs/${d.slug}`}>{d.title}</Link>: {d.summary}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </article>
      )}
    </div>
  );
}
