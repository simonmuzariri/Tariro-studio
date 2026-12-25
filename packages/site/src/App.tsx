import { useEffect } from 'react';
import { Account } from './pages/Account';
import { Docs } from './pages/Docs';
import { Download } from './pages/Download';
import { Home } from './pages/Home';
import { Legal } from './pages/Legal';
import { CartPage, Checkout, ProductPage, Shop } from './pages/Shop';
import { usePath, useTitle } from './lib';
import { Footer, Header, Link } from './ui';

function NotFound() {
  useTitle('Not found');
  return (
    <main className="wrap" style={{ padding: '80px 0', minHeight: '50vh' }}>
      <h1>There is nothing at this address</h1>
      <p style={{ marginTop: 12 }}>
        <Link to="/">Go to the start</Link> or <a href="/app/">open Tariro Studio</a>.
      </p>
    </main>
  );
}

function Page({ path }: { path: string }) {
  if (path === '/' || path === '') return <Home />;
  if (path === '/docs' || path === '/docs/') return <Docs slug={null} />;
  if (path.startsWith('/docs/')) return <Docs slug={path.slice(6).replace(/\/$/, '')} />;
  if (path === '/shop' || path === '/shop/') return <Shop />;
  if (path.startsWith('/shop/')) return <ProductPage id={path.slice(6).replace(/\/$/, '')} />;
  if (path === '/cart') return <CartPage />;
  if (path === '/checkout') return <Checkout />;
  if (path === '/download' || path === '/downloads') return <Download />;
  if (path === '/privacy' || path === '/terms') return <Legal key={path} page={path === '/privacy' ? 'privacy' : 'terms'} />;
  if (isAccount(path)) return <Account />;
  return <NotFound />;
}

/** The sign-up and sign-in page is a screen of its own, with its own way back to the site. */
const isAccount = (path: string) => path === '/account' || path === '/signin' || path === '/signup';

export function App() {
  const path = usePath();
  const bare = isAccount(path);
  // Arriving at /#features or /#account scrolls there once the page is drawn.
  useEffect(() => {
    if (location.hash) requestAnimationFrame(() => document.getElementById(location.hash.slice(1))?.scrollIntoView());
  }, [path]);
  return (
    <>
      <a href="#content" className="sr-only">
        Skip to the content
      </a>
      {!bare && <Header />}
      <div id="content">
        <Page path={path} />
      </div>
      {!bare && <Footer />}
    </>
  );
}
