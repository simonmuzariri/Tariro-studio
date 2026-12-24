/**
 * Sending email (password-reset links) through the SMTP server the person running Tariro sets up:
 *
 *   TARIRO_SMTP_URL   smtps://user:password@smtp.example.org:465   (TLS from the start)
 *                     smtp://user:password@smtp.example.org:587    (STARTTLS, required)
 *   TARIRO_MAIL_FROM  "Tariro Studio <no-reply@example.org>"
 *
 * A small SMTP client on Node's own net and tls modules, so the server needs no other dependency.
 * Without TARIRO_SMTP_URL nothing is sent, and the site says resets are not set up.
 */
import { connect as netConnect, type Socket } from 'node:net';
import { connect as tlsConnect, type TLSSocket } from 'node:tls';

export interface Mailer {
  send(to: string, subject: string, text: string): Promise<void>;
}

/** The mailer from the environment, or undefined when email is not set up. */
export function mailerFromEnv(env: NodeJS.ProcessEnv = process.env): Mailer | undefined {
  const url = env['TARIRO_SMTP_URL'];
  if (!url) return undefined;
  return smtpMailer(url, env['TARIRO_MAIL_FROM'] ?? 'Tariro Studio <no-reply@localhost>');
}

/** One header value with no line breaks (nothing a user typed can add a header). */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();
const address = (from: string) => /<([^>]+)>/.exec(from)?.[1] ?? from;

export function smtpMailer(url: string, from: string, opts: { rejectUnauthorized?: boolean } = {}): Mailer {
  const u = new URL(url);
  if (u.protocol !== 'smtp:' && u.protocol !== 'smtps:') throw new Error('TARIRO_SMTP_URL starts with smtp:// or smtps://.');
  const secure = u.protocol === 'smtps:';
  const host = u.hostname;
  const port = Number(u.port || (secure ? 465 : 587));
  const user = decodeURIComponent(u.username);
  const pass = decodeURIComponent(u.password);
  const tls = { servername: host, rejectUnauthorized: opts.rejectUnauthorized ?? true };

  return {
    async send(to, subject, text) {
      if (/[\r\n<>,]/.test(to)) throw new Error('Not one email address.');
      let sock: Socket | TLSSocket = secure ? tlsConnect({ host, port, ...tls }) : netConnect({ host, port });
      sock.setTimeout(20_000);
      let buf = '';
      let waiting: ((line: string) => void) | null = null;
      const lines: string[] = [];
      const onData = (d: Buffer) => {
        buf += d.toString('utf8');
        let i: number;
        while ((i = buf.indexOf('\r\n')) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 2);
          // A reply ends with "NNN " (a space after the code); "NNN-" lines continue it.
          if (/^\d{3} /.test(line)) {
            if (waiting) {
              const w = waiting;
              waiting = null;
              w(line);
            } else lines.push(line);
          }
        }
      };
      const fail = new Promise<never>((_, reject) => {
        const bad = (e: unknown) => reject(e instanceof Error ? e : new Error(String(e)));
        sock.on('error', bad);
        sock.on('timeout', () => bad(new Error('The mail server did not answer in time.')));
      });
      const reply = () => Promise.race([fail, new Promise<string>((ok) => (lines.length ? ok(lines.shift()!) : (waiting = ok)))]);
      const expect = async (code: number) => {
        const line = await reply();
        if (Number(line.slice(0, 3)) !== code) throw new Error(`The mail server said: ${line}`);
        return line;
      };
      const cmd = async (c: string, code: number) => {
        sock.write(`${c}\r\n`);
        return expect(code);
      };
      sock.on('data', onData);
      try {
        await Promise.race([fail, new Promise<void>((ok) => sock.once(secure ? 'secureConnect' : 'connect', () => ok()))]);
        await expect(220);
        await cmd(`EHLO tariro`, 250);
        if (!secure) {
          await cmd('STARTTLS', 220);
          sock.removeListener('data', onData);
          const upgraded = tlsConnect({ socket: sock, ...tls });
          await Promise.race([fail, new Promise<void>((ok) => upgraded.once('secureConnect', () => ok()))]);
          upgraded.on('error', () => undefined);
          upgraded.on('data', onData);
          sock = upgraded;
          await cmd(`EHLO tariro`, 250);
        }
        if (user) await cmd(`AUTH PLAIN ${Buffer.from(`\0${user}\0${pass}`).toString('base64')}`, 235);
        await cmd(`MAIL FROM:<${address(from)}>`, 250);
        await cmd(`RCPT TO:<${to}>`, 250);
        await cmd('DATA', 354);
        const body = text.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
        const message = [
          `From: ${oneLine(from)}`,
          `To: <${to}>`,
          `Subject: ${oneLine(subject)}`,
          `Date: ${new Date().toUTCString()}`,
          'MIME-Version: 1.0',
          'Content-Type: text/plain; charset=utf-8',
          'Content-Transfer-Encoding: 8bit',
          '',
          body,
          '.',
        ].join('\r\n');
        await cmd(message, 250);
        await cmd('QUIT', 221).catch(() => undefined);
      } finally {
        sock.destroy();
      }
    },
  };
}
