import { createServer } from 'node:https';
import { X509Certificate } from 'node:crypto';
import { connect } from 'node:tls';
import { describe, expect, it } from 'vitest';
import { selfSignedCertificate } from '../src/main/services/selfsigned.js';

describe('self-signed certificate (phone-camera link over HTTPS)', () => {
  it('is a valid certificate for this computer’s addresses, and serves HTTPS', async () => {
    const c = selfSignedCertificate(['192.168.1.20', '10.0.0.5']);
    const x = new X509Certificate(c.cert);
    expect(x.subject).toContain('Tariro Studio');
    expect(x.checkIP('192.168.1.20')).toBe('192.168.1.20');
    expect(x.checkIP('10.0.0.5')).toBe('10.0.0.5');
    expect(x.checkHost('localhost')).toBe('localhost');
    expect(x.checkIP('192.168.1.21')).toBeUndefined();
    expect(x.ca).toBe(false);
    expect(new Date(x.validTo).getTime() - Date.now()).toBeGreaterThan(300 * 24 * 3600_000);
    expect(c.fingerprint).toBe(x.fingerprint256);
    // A real TLS server with it; a client that accepts self-signed certificates gets the page.
    const server = createServer({ cert: c.cert, key: c.key }, (_req, res) => res.end('hello over https'));
    await new Promise<void>((ok) => server.listen(18990, '127.0.0.1', ok));
    try {
      const { peer, body } = await new Promise<{ peer: string; body: string }>((resolve, reject) => {
        const s = connect({ host: '127.0.0.1', port: 18990, rejectUnauthorized: false, servername: 'localhost' }, () => {
          const peer = s.getPeerX509Certificate()!.fingerprint256;
          s.write('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n');
          let body = '';
          s.on('data', (d: Buffer) => (body += d.toString()));
          s.on('end', () => resolve({ peer, body }));
        });
        s.on('error', reject);
      });
      expect(peer).toBe(c.fingerprint);
      expect(body).toContain('hello over https');
    } finally {
      server.close();
    }
  });
});
