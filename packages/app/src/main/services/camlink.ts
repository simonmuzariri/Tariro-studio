/**
 * The phone-camera link, on the computer (see core/src/camlink.ts for the protocol). Over Wi-Fi or
 * a hotspot it listens for the phone on this computer's network; over the internet it fetches the
 * phone's pictures from a relay server. Only a phone that knows the pairing code is listened to,
 * and nothing listens once the learner closes the link.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { networkInterfaces } from 'node:os';
import { CAMERA_LINK_MAX_FRAME, CAMERA_LINK_PING, CAMERA_LINK_PORT, newCameraLinkCode } from '@tariro-studio/core';
import { cameraPage } from './camPage.js';
import { selfSignedCertificate } from './selfsigned.js';

export interface CamLinkEvents {
  frame(data: Uint8Array): void;
  state(s: { receiving: boolean; message: string }): void;
  /** A phone's browser asks for live video (WebRTC): the app answers with `answer(id, sdp)`. */
  offer?(o: { id: number; sdp: string }): void;
}

/** This computer's addresses on its networks (Wi-Fi, a hotspot, a cable), private ones first. */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces()))
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  const rank = (ip: string) => (/^192\.168\./.test(ip) ? 0 : /^10\./.test(ip) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3);
  return out.sort((a, b) => rank(a) - rank(b));
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  // A phone's web view asks before reaching a computer on the local network.
  'Access-Control-Allow-Private-Network': 'true',
};

function readBody(req: IncomingMessage, max: number): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > max) {
        resolve(null);
        req.destroy();
      } else parts.push(c);
    });
    req.on('end', () => resolve(new Uint8Array(Buffer.concat(parts))));
    req.on('error', () => resolve(null));
  });
}

export class CamLink {
  private server: Server | null = null;
  private secure: Server | null = null;
  private fingerprint: string | null = null;
  private relayAbort: AbortController | null = null;
  private code = '';
  private lastFrame = 0;
  private quiet: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly events: CamLinkEvents,
    private readonly port = CAMERA_LINK_PORT,
  ) {}

  private received(data: Uint8Array) {
    const first = Date.now() - this.lastFrame > 3000;
    this.lastFrame = Date.now();
    if (first) this.events.state({ receiving: true, message: 'The phone’s camera is linked.' });
    this.events.frame(data);
  }

  /** "No pictures for a while": the phone stopped, slept or left the network. */
  private watchQuiet() {
    this.quiet ??= setInterval(() => {
      if (this.lastFrame && Date.now() - this.lastFrame > 3000) {
        this.lastFrame = 0;
        this.events.state({ receiving: false, message: 'No pictures from the phone for a few seconds.' });
      }
    }, 1000);
  }

  /** Listen on this computer's network (the port, or the next free one). */
  async start(): Promise<{ port: number; securePort: number | null; fingerprint: string | null; code: string; addresses: string[] } | { error: string }> {
    this.stopRelay();
    if (!this.server) {
      this.code = newCameraLinkCode();
      const server = createServer((req, res) => this.handle(req, res));
      const port = await this.listen(server, this.port);
      if (port === null) return { error: `No free network port from ${this.port} to ${this.port + 10}.` };
      this.server = server;
      // The same over HTTPS, with this computer's own certificate: a phone's web browser only
      // allows the camera on a secure page.
      try {
        const cert = selfSignedCertificate(lanAddresses());
        const secure = createHttpsServer({ cert: cert.cert, key: cert.key }, (req, res) => this.handle(req, res));
        const securePort = await this.listen(secure, (typeof server.address() === 'object' ? (server.address() as { port: number }).port : this.port) + 1);
        if (securePort !== null) {
          this.secure = secure as unknown as Server;
          this.fingerprint = cert.fingerprint;
        }
      } catch {
        /* the app link still works without the browser page */
      }
      this.watchQuiet();
    }
    const addr = this.server.address();
    const saddr = this.secure?.address();
    return {
      port: typeof addr === 'object' && addr ? addr.port : this.port,
      securePort: typeof saddr === 'object' && saddr ? saddr.port : null,
      fingerprint: this.fingerprint,
      code: this.code,
      addresses: lanAddresses(),
    };
  }

  /** Listen on the port or the next free one (up to 10 further); the port, or null. */
  private async listen(server: Server | ReturnType<typeof createHttpsServer>, from: number): Promise<number | null> {
    for (let port = from; port <= from + 10; port++) {
      const ok = await new Promise<boolean>((resolve) => {
        server.once('error', () => resolve(false));
        server.listen(port, '0.0.0.0', () => resolve(true));
      });
      if (ok) return port;
    }
    return null;
  }

  /** The phone's browser page, the ping, pictures, and live-video offers (both servers). */
  private handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://x');
    const [, code, action = ''] = url.pathname.split('/');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS).end();
      return;
    }
    if (code !== this.code) {
      res.writeHead(404, CORS).end('Wrong code');
      return;
    }
    if (req.method === 'GET' && action === '') {
      res
        .writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; media-src 'self' blob: mediastream:; img-src 'self' blob: data:",
          'Permissions-Policy': 'camera=(self)',
        })
        .end(cameraPage(this.code));
      return;
    }
    if (req.method === 'GET' && action === 'ping') {
      res.writeHead(200, { ...CORS, 'Content-Type': 'text/plain' }).end(CAMERA_LINK_PING);
      return;
    }
    if (req.method === 'POST' && action === 'frame') {
      void readBody(req, CAMERA_LINK_MAX_FRAME).then((body) => {
        // A JPEG starts FF D8.
        if (!body || body[0] !== 0xff || body[1] !== 0xd8) {
          res.writeHead(400, CORS).end('Not a JPEG picture');
          return;
        }
        this.received(body);
        res.writeHead(204, CORS).end();
      });
      return;
    }
    if (req.method === 'POST' && action === 'offer') {
      void readBody(req, 64_000).then(async (body) => {
        let sdp = '';
        try {
          sdp = (JSON.parse(new TextDecoder().decode(body ?? new Uint8Array())) as { sdp?: unknown }).sdp as string;
        } catch {
          /* checked below */
        }
        if (typeof sdp !== 'string' || !sdp.startsWith('v=0') || !this.events.offer) {
          res.writeHead(400, CORS).end('Not an offer');
          return;
        }
        const answer = await this.ask(sdp);
        if (!answer) res.writeHead(503, CORS).end('Tariro Studio did not answer');
        else res.writeHead(200, { ...CORS, 'Content-Type': 'application/json' }).end(JSON.stringify({ sdp: answer }));
      });
      return;
    }
    res.writeHead(404, CORS).end();
  }

  private offers = new Map<number, (sdp: string | null) => void>();
  private offerId = 0;
  /** Pass a phone's offer to the app and wait (up to 10 s) for its answer. */
  private ask(sdp: string): Promise<string | null> {
    const id = ++this.offerId;
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        this.offers.delete(id);
        resolve(null);
      }, 10_000);
      this.offers.set(id, (a) => {
        clearTimeout(t);
        this.offers.delete(id);
        resolve(a);
      });
      this.events.offer!({ id, sdp });
    });
  }
  /** The app's answer to an offer (null: it declined). */
  answer(id: number, sdp: string | null): boolean {
    const done = this.offers.get(id);
    done?.(sdp);
    return !!done;
  }

  /** Fetch a phone's pictures through a relay on the internet (the phone sends to the same relay and code). */
  async relay(base: string, code: string): Promise<{ ok: boolean; message: string }> {
    this.stopServer();
    this.stopRelay();
    const root = base.replace(/\/+$/, '');
    try {
      const ping = await fetch(`${root}/${code}/ping`, { signal: AbortSignal.timeout(8000) });
      if (!ping.ok || (await ping.text()) !== CAMERA_LINK_PING) return { ok: false, message: `${root} is not a Tariro camera relay.` };
    } catch (e) {
      return { ok: false, message: `The relay could not be reached: ${e instanceof Error ? e.message : String(e)}` };
    }
    const abort = new AbortController();
    this.relayAbort = abort;
    this.watchQuiet();
    void (async () => {
      let after = 0;
      while (!abort.signal.aborted) {
        try {
          const r = await fetch(`${root}/${code}/next?after=${after}`, { signal: abort.signal });
          if (r.status === 200) {
            after = Number(r.headers.get('X-Frame') ?? after + 1);
            const body = new Uint8Array(await r.arrayBuffer());
            if (body.length <= CAMERA_LINK_MAX_FRAME) this.received(body);
          } else if (r.status !== 204) await new Promise((ok) => setTimeout(ok, 2000));
        } catch {
          if (abort.signal.aborted) return;
          this.events.state({ receiving: false, message: 'The relay stopped answering; trying again…' });
          await new Promise((ok) => setTimeout(ok, 3000));
        }
      }
    })();
    return { ok: true, message: 'Waiting for the phone’s pictures through the relay…' };
  }

  private stopServer() {
    this.server?.close();
    this.server?.closeAllConnections();
    this.server = null;
    this.secure?.close();
    this.secure?.closeAllConnections();
    this.secure = null;
    for (const done of this.offers.values()) done(null);
  }
  private stopRelay() {
    this.relayAbort?.abort();
    this.relayAbort = null;
  }

  stop(): boolean {
    this.stopServer();
    this.stopRelay();
    if (this.quiet) clearInterval(this.quiet);
    this.quiet = null;
    this.lastFrame = 0;
    return true;
  }
}
