import boards from '../data/boards.json';
import { CURRENCY, examplesFor, formatMoney, PRODUCTS, priceClass, priceText, productById, type Product } from '../data/kits';
import { cart, useCart, useTitle } from '../lib';
import { Link, Pin } from '../ui';
import { KitArt } from './KitArt';

const boardName = (id: string) => boards.find((b) => b.id === id)?.name ?? id;
const GROUPS: Array<[Product['kind'], string]> = [
  ['kit', 'Kits'],
  ['board', 'Boards'],
  ['add-on', 'Add-ons'],
];

function Qty({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  return (
    <span className="qty-input" role="group" aria-label={`Quantity of ${label}`}>
      <button type="button" onClick={() => onChange(value - 1)} aria-label="One fewer" data-testid="qty-minus">
        −
      </button>
      <span aria-live="polite" data-testid="qty-value">
        {value}
      </span>
      <button type="button" onClick={() => onChange(value + 1)} aria-label="One more" data-testid="qty-plus">
        +
      </button>
    </span>
  );
}

export function Shop() {
  useTitle('Shop');
  return (
    <main className="wrap">
      <div className="page-head">
        <Pin code="5V">Shop</Pin>
        <h1>Tariro kits and boards</h1>
        <p>Everything here has its parts in Tariro Studio already, so a class can build and test on screen before the boxes arrive. Ordering opens soon: for now, the cart keeps what you choose.</p>
      </div>
      {GROUPS.map(([kind, title]) => (
        <section key={kind} className="shop-group" aria-labelledby={`shop-${kind}`}>
          <h2 id={`shop-${kind}`} className="group-title">
            {title}
          </h2>
          <div className="grid-3">
            {PRODUCTS.filter((p) => p.kind === kind).map((p) => (
              <Link key={p.id} to={`/shop/${p.id}`} className="card" data-testid={`shop-item-${p.id}`}>
                <KitArt product={p} />
                <h3>{p.name}</h3>
                <p>{p.tagline}</p>
                <div className="meta">
                  <span>{p.exampleKit ? `${examplesFor(p.exampleKit).length} example projects` : `For ${p.boards.map(boardName).join(', ')}`}</span>
                  <span className={priceClass(p)}>{priceText(p)}</span>
                </div>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </main>
  );
}

export function ProductPage({ id }: { id: string }) {
  const p = productById(id);
  useTitle(p?.name ?? 'Not found');
  const inCart = useCart()[id] ?? 0;
  if (!p) return <NotFoundShop />;
  const ex = examplesFor(p.exampleKit);
  return (
    <main className="wrap">
      <p style={{ paddingTop: 24 }}>
        <Link to="/shop">Shop</Link> <span className="muted">/ {p.name}</span>
      </p>
      <div className="product">
        <div className="product-art">
          <KitArt product={p} large />
          {ex.length > 0 && (
            <section style={{ marginTop: 32 }} aria-labelledby="ex-title">
              <h2 id="ex-title" style={{ fontSize: 20 }}>
                Example projects in Tariro Studio ({ex.length})
              </h2>
              <ul style={{ margin: '12px 0 0', padding: 0, listStyle: 'none', display: 'grid', gap: 10 }}>
                {ex.map((e) => (
                  <li key={e.name}>
                    <b>{e.title}</b>
                    <p className="muted" style={{ fontSize: 14 }}>
                      {e.description}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <div className="product-info">
          <Pin code={p.kind === 'kit' ? 'KIT' : p.kind === 'board' ? 'MCU' : 'ADD'}>{p.kind === 'kit' ? 'Kit' : p.kind === 'board' ? 'Board' : 'Add-on'}</Pin>
          <h1 data-testid="product-name">{p.name}</h1>
          <p style={{ marginTop: 12, color: 'var(--text-2)', fontSize: 17 }}>{p.tagline}</p>
          <p className={`${priceClass(p)} big`} style={{ marginTop: 16 }} data-testid="product-price">
            {priceText(p)}
          </p>
          <div className="buy">
            <button type="button" className="btn primary" onClick={() => cart.add(p.id)} data-testid="add-to-cart">
              {inCart ? 'Add another' : 'Add to cart'}
            </button>
            {inCart > 0 && (
              <Link to="/cart" data-testid="in-cart">
                {inCart} in your cart
              </Link>
            )}
          </div>
          <h2 style={{ fontSize: 20, marginTop: 32 }}>In the box</h2>
          <ul className="contents" data-testid="product-contents">
            {p.contents.map((c) => (
              <li key={c.item}>
                <span className="qty">{c.qty ? `${c.qty}×` : ''}</span>
                {c.item}
              </li>
            ))}
          </ul>
          <h2 style={{ fontSize: 20, marginTop: 32 }}>Programs it in Tariro Studio</h2>
          <p style={{ marginTop: 8, color: 'var(--text-2)' }}>{p.boards.map(boardName).join(', ')}</p>
          {p.confirm.length > 0 && (
            <p className="note" style={{ marginTop: 24, fontSize: 14 }}>
              Still to be confirmed before ordering opens: {p.confirm.join('; ')}.
            </p>
          )}
        </div>
      </div>
    </main>
  );
}

export function CartPage() {
  useTitle('Cart');
  const c = useCart();
  const lines = Object.entries(c)
    .map(([id, qty]) => ({ p: productById(id), qty }))
    .filter((l): l is { p: Product; qty: number } => !!l.p);
  const priced = lines.every((l) => l.p.price !== null) && !!CURRENCY;
  const total = priced ? lines.reduce((a, l) => a + l.p.price! * l.qty, 0) : null;
  return (
    <main className="wrap" style={{ paddingBottom: 80 }}>
      <div className="page-head">
        <Pin code="5V">Shop</Pin>
        <h1>Your cart</h1>
      </div>
      {!lines.length ? (
        <p className="note">
          Your cart is empty. <Link to="/shop">See the kits</Link>
        </p>
      ) : (
        <>
          <table className="cart-table" data-testid="cart-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Price each</th>
                <th>Quantity</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {lines.map(({ p, qty }) => (
                <tr key={p.id} data-testid="cart-line">
                  <td>
                    <Link to={`/shop/${p.id}`}>{p.name}</Link>
                  </td>
                  <td>
                    <span className={priceClass(p)}>{priceText(p)}</span>
                  </td>
                  <td>
                    <Qty value={qty} onChange={(n) => cart.set(p.id, n)} label={p.name} />
                  </td>
                  <td className="num">
                    <span className={priceClass(p)}>{priceText(p, qty)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 16, marginTop: 24 }}>
            <button type="button" className="link-btn" onClick={() => cart.clear()} data-testid="cart-clear">
              Empty the cart
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
              <span className={`price${total === null ? ' tbd' : ''}`} data-testid="cart-total">
                {total === null ? 'Total: some prices are still to be set' : `Total ${formatMoney(total)}`}
              </span>
              <Link to="/checkout" className="btn primary" data-testid="cart-checkout">
                Check out
              </Link>
            </div>
          </div>
        </>
      )}
    </main>
  );
}

export function Checkout() {
  useTitle('Checkout');
  const c = useCart();
  const lines = Object.entries(c)
    .map(([id, qty]) => ({ p: productById(id), qty }))
    .filter((l): l is { p: Product; qty: number } => !!l.p);
  return (
    <main className="wrap" style={{ paddingBottom: 80, maxWidth: 720 }}>
      <div className="page-head">
        <Pin code="5V">Checkout</Pin>
        <h1>Payment is coming soon</h1>
        <p>Tariro kits cannot be ordered online yet: prices, payment and delivery are still being set up. Nothing is charged and no card or payment details are asked for here.</p>
      </div>
      {lines.length > 0 && (
        <section className="card" aria-labelledby="summary-title" data-testid="checkout-summary">
          <h2 id="summary-title" style={{ fontSize: 18 }}>
            What you chose
          </h2>
          <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 8 }}>
            {lines.map(({ p, qty }) => (
              <li key={p.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 16 }}>
                <span>
                  <span className="mono muted">{qty}×</span> {p.name}
                </span>
                <span className={priceClass(p)}>{priceText(p, qty)}</span>
              </li>
            ))}
          </ul>
          <p className="muted" style={{ fontSize: 14 }}>
            Your cart stays in this browser, so it is here when ordering opens.
          </p>
        </section>
      )}
      <p style={{ marginTop: 24, color: 'var(--text-2)' }}>Meanwhile, every kit’s parts are in Tariro Studio: you can build and test the projects on the 3D workbench before the kit arrives.</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 20 }}>
        <a className="btn primary" href="/app/">
          Open Tariro Studio
        </a>
        <Link to="/cart" className="btn">
          Back to the cart
        </Link>
      </div>
    </main>
  );
}

function NotFoundShop() {
  return (
    <main className="wrap" style={{ padding: '64px 0' }}>
      <h1>That product is not in the shop</h1>
      <p style={{ marginTop: 12 }}>
        <Link to="/shop">See the kits and boards</Link>
      </p>
    </main>
  );
}
