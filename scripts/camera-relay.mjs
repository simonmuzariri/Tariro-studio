#!/usr/bin/env node
/**
 * Tariro camera relay: lets a phone send its camera to Tariro Studio on a computer over the
 * internet, when the two are not on the same Wi-Fi or hotspot. Both connect to this server, which
 * passes the phone's pictures on to the computer by their pairing code. It keeps only the newest
 * picture of each code, in memory, and forgets a code a minute after its last picture.
 *
 * Run it on a server both can reach (Node.js 20 or newer, nothing to install):
 *
 *   node camera-relay.mjs            # listens on port 47821
 *   PORT=8080 node camera-relay.mjs
 *
 * Put it behind HTTPS (a reverse proxy such as Caddy or nginx with a certificate): phones only send
 * a camera to secure (https://) addresses over the internet. In Tariro Studio on the computer,
 * open Phone camera → Over the internet, type the relay's address and start; on the phone, type
 * the address and code the computer shows.
 *
 * The protocol is in packages/core/src/camlink.ts.
 */
/* global setInterval, clearTimeout, URL */
import { createServer } from 'node:http';

const PORT = Number(process.env.PORT ?? 47821);
const MAX_FRAME = 2_000_000;
const PING = 'tariro-camera';
const CODE = /^[A-HJ-NP-Z2-9]{6}$/;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

/** code → { n, frame, at, waiting: [resolve] } */
const rooms = new Map();
const room = (code) => {
  let r = rooms.get(code);
  if (!r) rooms.set(code, (r = { n: 0, frame: null, at: Date.now(), waiting: [] }));
  return r;
};

setInterval(() => {
  for (const [code, r] of rooms) if (Date.now() - r.at > 60_000 && !r.waiting.length) rooms.delete(code);
}, 10_000).unref();

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://relay');
  const parts = url.pathname.split('/').filter(Boolean);
  const action = parts.pop();
  const code = parts.pop();
  if (req.method === 'OPTIONS') return res.writeHead(204, CORS).end();
  if (!code || !CODE.test(code)) return res.writeHead(404, CORS).end('Unknown');
  if (req.method === 'GET' && action === 'ping') return res.writeHead(200, { ...CORS, 'Content-Type': 'text/plain' }).end(PING);
  if (req.method === 'POST' && action === 'frame') {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_FRAME) req.destroy();
      else chunks.push(c);
    });
    req.on('end', () => {
      const frame = Buffer.concat(chunks);
      if (frame[0] !== 0xff || frame[1] !== 0xd8) return res.writeHead(400, CORS).end('Not a JPEG picture');
      const r = room(code);
      r.n++;
      r.frame = frame;
      r.at = Date.now();
      for (const send of r.waiting.splice(0)) send();
      res.writeHead(204, CORS).end();
    });
    return;
  }
  if (req.method === 'GET' && action === 'next') {
    const r = room(code);
    const after = Number(url.searchParams.get('after') ?? 0);
    const send = () => {
      clearTimeout(timer);
      if (r.frame && r.n > after) res.writeHead(200, { ...CORS, 'Content-Type': 'image/jpeg', 'X-Frame': String(r.n), 'Access-Control-Expose-Headers': 'X-Frame' }).end(r.frame);
      else res.writeHead(204, CORS).end();
    };
    if (r.frame && r.n > after) return send();
    const timer = setTimeout(() => {
      r.waiting = r.waiting.filter((w) => w !== send);
      send();
    }, 25_000);
    r.waiting.push(send);
    req.on('close', () => (r.waiting = r.waiting.filter((w) => w !== send)));
    return;
  }
  res.writeHead(404, CORS).end();
});

server.listen(PORT, () => console.log(`Tariro camera relay listening on port ${PORT}`));
