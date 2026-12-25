/**
 * Live classes: the teacher's work, mirrored to their students as it happens, over a WebSocket at
 * /api/live. The teacher's app sends the project (whole, then the parts that change), which part of
 * the app is open, and the pointer; students' apps show it read-only beside their own work. The
 * server keeps the latest project so a student who joins late gets it first.
 *
 * Video and voice go straight between browsers (WebRTC); the server only passes the setup messages
 * between the teacher and each student. Students' cameras and microphones are not used.
 *
 * Only a class's teachers and its active students take part. The first message signs in (a session
 * token), and membership and the session are checked again on every message.
 */
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Online } from './online.js';
import type { Account } from './store.js';

/** The largest message (a whole project with its blocks). */
export const LIVE_MAX_MESSAGE = 8 * 1024 * 1024;
/** Signalling messages a socket may send each second (a WebRTC setup is a few dozen). */
const RTC_PER_SECOND = 60;

interface Peer {
  ws: WebSocket;
  token: string;
  account: Account;
  display: string;
  role: 'teacher' | 'student';
  hand: boolean;
  rtc: number[];
}
interface Room {
  classId: number;
  on: boolean;
  /** Who is teaching live (their username). */
  by: string | null;
  started: string | null;
  /** The teacher's project as it is now (top-level fields; patches replace fields). */
  project: Record<string, unknown> | null;
  view: unknown;
  peers: Set<Peer>;
}

export class Live {
  private readonly rooms = new Map<number, Room>();
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: LIVE_MAX_MESSAGE });

  constructor(private readonly online: Online) {}

  /** Is a class live now (for its students' "Join live class" banner)? */
  status(classId: number): { live: boolean; by: string | null; started: string | null; watching: number } {
    const r = this.rooms.get(classId);
    return { live: !!r?.on, by: r?.by ?? null, started: r?.started ?? null, watching: r ? [...r.peers].filter((p) => p.role === 'student').length : 0 };
  }

  attach(server: Server): void {
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname !== '/api/live') return void socket.destroy();
      const classId = Number(url.searchParams.get('class'));
      if (!Number.isInteger(classId) || classId <= 0) return void socket.destroy();
      this.wss.handleUpgrade(req, socket, head, (ws) => this.connect(ws, classId));
    });
  }

  close(): void {
    for (const r of this.rooms.values()) for (const p of r.peers) p.ws.terminate();
    this.wss.close();
  }

  /** Someone's account or class is gone: whoever no longer belongs in a live lesson leaves it now. */
  recheck(): void {
    for (const r of this.rooms.values())
      for (const p of r.peers) {
        const still = this.online.store.session(p.token);
        if (!still || this.online.inClass(r.classId, still) !== p.role) p.ws.close(4403, 'You are no longer in this class.');
      }
  }

  private room(classId: number): Room {
    let r = this.rooms.get(classId);
    if (!r) this.rooms.set(classId, (r = { classId, on: false, by: null, started: null, project: null, view: null, peers: new Set() }));
    return r;
  }

  private send(p: Peer, msg: unknown): void {
    // A student far behind (a slow connection) misses updates rather than holding the class's memory.
    if (p.ws.readyState === 1 && p.ws.bufferedAmount < 32 * 1024 * 1024) p.ws.send(JSON.stringify(msg));
  }
  private toStudents(r: Room, msg: unknown): void {
    const s = JSON.stringify(msg);
    for (const p of r.peers) if (p.role === 'student' && p.ws.readyState === 1 && p.ws.bufferedAmount < 32 * 1024 * 1024) p.ws.send(s);
  }
  private toTeachers(r: Room, msg: unknown): void {
    for (const p of r.peers) if (p.role === 'teacher') this.send(p, msg);
  }
  private roster(r: Room): void {
    const students = [...r.peers].filter((p) => p.role === 'student').map((p) => ({ name: p.account.name, display: p.display, hand: p.hand }));
    this.toTeachers(r, { type: 'roster', students });
  }

  private connect(ws: WebSocket, classId: number): void {
    let peer: Peer | undefined;
    // Sign in within 10 seconds, or the connection closes.
    const timer = setTimeout(() => peer || ws.close(4401, 'Sign in first.'), 10_000);
    ws.on('error', () => ws.terminate());
    ws.on('message', (data) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(data.toString('utf8')) as Record<string, unknown>;
      } catch {
        return ws.close(4400, 'Not JSON.');
      }
      if (!peer) {
        if (msg['type'] !== 'auth') return ws.close(4401, 'Sign in first.');
        const token = String(msg['token'] ?? '');
        const account = this.online.store.session(token);
        const role = account && this.online.inClass(classId, account);
        if (!account || !role) return ws.close(4403, 'Only this class’s teachers and students can join.');
        clearTimeout(timer);
        peer = { ws, token, account, display: this.online.profile(account).display, role, hand: false, rtc: [] };
        const r = this.room(classId);
        r.peers.add(peer);
        this.send(peer, { type: 'hello', role, live: r.on, by: r.by, started: r.started });
        if (role === 'student' && r.on && r.project) this.send(peer, { type: 'state', project: r.project, view: r.view });
        if (role === 'student' && r.on) this.toTeachers(r, { type: 'joined', name: account.name, display: peer.display });
        this.roster(r);
        return;
      }
      // The session and the membership, again: a student removed or suspended mid-class stops at once.
      const still = this.online.store.session(peer.token);
      if (!still || this.online.inClass(classId, still) !== peer.role) return ws.close(4403, 'You are no longer in this class.');
      this.handle(this.room(classId), peer, msg);
    });
    ws.on('close', () => {
      clearTimeout(timer);
      if (!peer) return;
      const r = this.room(classId);
      r.peers.delete(peer);
      if (peer.role === 'student') {
        this.toTeachers(r, { type: 'left', name: peer.account.name });
        this.roster(r);
      } else if (r.on && r.by === peer.account.name && ![...r.peers].some((p) => p.role === 'teacher' && p.account.name === r.by)) this.end(r);
      if (!r.peers.size && !r.on) this.rooms.delete(classId);
    });
  }

  private end(r: Room): void {
    r.on = false;
    r.by = null;
    r.started = null;
    r.project = null;
    r.view = null;
    for (const p of r.peers) p.hand = false;
    this.toStudents(r, { type: 'ended' });
    this.toTeachers(r, { type: 'ended' });
    this.roster(r);
  }

  private handle(r: Room, p: Peer, msg: Record<string, unknown>): void {
    const type = msg['type'];
    if (p.role === 'teacher') {
      if (type === 'start') {
        if (r.on && r.by !== p.account.name) return this.send(p, { type: 'error', message: `${r.by} is already teaching this class live.` });
        r.on = true;
        r.by = p.account.name;
        r.started ??= new Date().toISOString();
        this.online.store.log(p.account, 'live-start', `class:${r.classId}`);
        this.toStudents(r, { type: 'live', by: r.by, display: p.display, started: r.started });
        return this.send(p, { type: 'live', by: r.by, display: p.display, started: r.started });
      }
      if (type === 'stop') {
        if (r.on) this.online.store.log(p.account, 'live-stop', `class:${r.classId}`);
        return this.end(r);
      }
      // Only the teacher who is live drives the mirror (a co-teacher watching sees it like a student).
      if (!r.on || r.by !== p.account.name) return;
      if (type === 'state' && msg['project'] && typeof msg['project'] === 'object') {
        r.project = msg['project'] as Record<string, unknown>;
        r.view = msg['view'] ?? r.view;
        return this.toStudents(r, { type: 'state', project: r.project, view: r.view });
      }
      if (type === 'patch' && msg['fields'] && typeof msg['fields'] === 'object') {
        r.project = { ...(r.project ?? {}), ...(msg['fields'] as Record<string, unknown>) };
        return this.toStudents(r, { type: 'patch', fields: msg['fields'] });
      }
      if (type === 'view') {
        r.view = msg['view'];
        return this.toStudents(r, { type: 'view', view: r.view });
      }
      if (type === 'pointer') return this.toStudents(r, { type: 'pointer', x: Number(msg['x']) || 0, y: Number(msg['y']) || 0, area: String(msg['area'] ?? '').slice(0, 40) });
      if (type === 'hand-down') {
        const s = [...r.peers].find((x) => x.role === 'student' && x.account.name === msg['name']);
        if (s) {
          s.hand = false;
          this.send(s, { type: 'hand', up: false });
          this.roster(r);
        }
        return;
      }
      if (type === 'rtc') {
        if (!this.rtcAllowed(p)) return;
        const to = [...r.peers].filter((x) => x.role === 'student' && x.account.name === msg['to']);
        for (const s of to) this.send(s, { type: 'rtc', from: p.account.name, data: msg['data'] });
      }
      return;
    }
    // Students: a raised hand, and the setup of the teacher's video and voice.
    if (type === 'hand') {
      p.hand = !!msg['up'];
      this.send(p, { type: 'hand', up: p.hand });
      return this.roster(r);
    }
    if (type === 'rtc' && r.on && this.rtcAllowed(p)) {
      for (const t of r.peers) if (t.role === 'teacher' && t.account.name === r.by) this.send(t, { type: 'rtc', from: p.account.name, data: msg['data'] });
    }
  }

  private rtcAllowed(p: Peer): boolean {
    const now = Date.now();
    p.rtc = p.rtc.filter((t) => now - t < 1000);
    if (p.rtc.length >= RTC_PER_SECOND) return false;
    p.rtc.push(now);
    return true;
  }
}
