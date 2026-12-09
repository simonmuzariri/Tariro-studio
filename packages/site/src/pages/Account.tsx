import { useTitle } from '../lib';
import { AccountForm, Link, Pin } from '../ui';

export function Account() {
  useTitle('Sign up or sign in');
  return (
    <main className="wrap" style={{ paddingBottom: 80 }}>
      <div className="account" style={{ paddingTop: 48 }}>
        <div>
          <Pin code="RST">Account</Pin>
          <h1 style={{ marginTop: 12, fontSize: 36 }}>Your Tariro account</h1>
          <p style={{ marginTop: 12, color: 'var(--text-2)' }}>One account for this site and for Tariro Studio: projects online, your classes and live lessons, and the forum.</p>
          <ul style={{ marginTop: 16, color: 'var(--text-2)', paddingLeft: 20 }}>
            <li>Students under 13 join through their teacher’s class code.</li>
            <li>Educators are 18 or over.</li>
            <li>Schools are approved by Tariro before they can act as a school.</li>
          </ul>
          <p style={{ marginTop: 16 }}>
            <Link to="/docs/classes">How accounts and classes work</Link>
          </p>
        </div>
        <div className="panel">
          <AccountForm />
        </div>
      </div>
    </main>
  );
}
