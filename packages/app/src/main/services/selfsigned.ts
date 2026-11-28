/**
 * A self-signed TLS certificate for the phone-camera link's browser page. A phone's web browser
 * only lets a page use the camera over HTTPS, and a computer on a school network has no real
 * certificate, so Tariro Studio makes its own (ECDSA P-256, signed with Node's crypto; no library).
 * The phone's browser warns that it is not trusted once; the learner accepts it to continue.
 */
import { generateKeyPairSync, randomBytes, sign, X509Certificate, type KeyObject } from 'node:crypto';
import { isIPv4 } from 'node:net';

// ───────── DER (just what a certificate needs) ─────────

function len(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let v = n; v > 0; v >>= 8) bytes.unshift(v & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
const tlv = (tag: number, body: Buffer) => Buffer.concat([Buffer.from([tag]), len(body.length), body]);
const seq = (...items: Buffer[]) => tlv(0x30, Buffer.concat(items));
const set = (...items: Buffer[]) => tlv(0x31, Buffer.concat(items));
const int = (b: Buffer) => tlv(0x02, b[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
const oid = (dotted: string) => {
  const [a, b, ...rest] = dotted.split('.').map(Number);
  const out = [a! * 40 + b!];
  for (const n of rest) {
    const parts: number[] = [];
    let v = n;
    do {
      parts.unshift(v & 0x7f);
      v >>>= 7;
    } while (v > 0);
    for (let i = 0; i < parts.length - 1; i++) parts[i]! |= 0x80;
    out.push(...parts);
  }
  return tlv(0x06, Buffer.from(out));
};
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, 'utf8'));
const bitString = (b: Buffer) => tlv(0x03, Buffer.concat([Buffer.from([0]), b]));
const octets = (b: Buffer) => tlv(0x04, b);
const time = (d: Date) => {
  // UTCTime up to 2049, GeneralizedTime after.
  const iso = d.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  return d.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(`${iso.slice(2)}Z`)) : tlv(0x18, Buffer.from(`${iso}Z`));
};
const explicit = (n: number, body: Buffer) => tlv(0xa0 | n, body);
const ECDSA_SHA256 = seq(oid('1.2.840.10045.4.3.2'));

export interface Certificate {
  /** PEM, for https.createServer. */
  cert: string;
  key: string;
  /** SHA-256 fingerprint, to show the learner (it matches what the phone's browser shows). */
  fingerprint: string;
}

/** A certificate for this computer's addresses (and "localhost"), valid for a year. */
export function selfSignedCertificate(hosts: string[], commonName = 'Tariro Studio (this computer)', now = new Date()): Certificate {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const name = seq(set(seq(oid('2.5.4.3'), utf8(commonName))), set(seq(oid('2.5.4.10'), utf8('Tariro Studio'))));
  const notBefore = new Date(now.getTime() - 24 * 3600_000);
  const notAfter = new Date(now.getTime() + 365 * 24 * 3600_000);
  // Subject alternative names: dNSName [2], iPAddress [7].
  const names = ['localhost', ...hosts].map((h) => (isIPv4(h) ? tlv(0x87, Buffer.from(h.split('.').map(Number))) : tlv(0x82, Buffer.from(h, 'ascii'))));
  const extensions = explicit(
    3,
    seq(
      seq(oid('2.5.29.17'), octets(seq(...names))),
      // Not a certificate authority; for TLS servers.
      seq(oid('2.5.29.19'), tlv(0x01, Buffer.from([0xff])), octets(seq())),
      seq(oid('2.5.29.37'), octets(seq(oid('1.3.6.1.5.5.7.3.1')))),
    ),
  );
  const serial = randomBytes(16);
  serial[0]! &= 0x7f;
  const tbs = seq(
    explicit(0, int(Buffer.from([2]))),
    int(serial),
    ECDSA_SHA256,
    name,
    seq(time(notBefore), time(notAfter)),
    name,
    publicKey.export({ type: 'spki', format: 'der' }),
    extensions,
  );
  const signature = sign('sha256', tbs, privateKey as KeyObject);
  const der = seq(tbs, ECDSA_SHA256, bitString(signature));
  const cert = `-----BEGIN CERTIFICATE-----\n${der
    .toString('base64')
    .match(/.{1,64}/g)!
    .join('\n')}\n-----END CERTIFICATE-----\n`;
  const key = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const x509 = new X509Certificate(cert);
  if (!x509.verify(publicKey)) throw new Error('The certificate did not verify.');
  return { cert, key, fingerprint: x509.fingerprint256 };
}
