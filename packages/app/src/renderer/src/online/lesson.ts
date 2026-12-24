import { useSyncExternalStore } from 'react';
import type { Project } from '@tariro-studio/core';
import { online, socketUrl } from './api';

/**
 * A live class, from the app: the teacher's side sends their project as it changes, which part of
 * the app is open, and the pointer; the students' side keeps the teacher's project to show it
 * read-only. Video and voice: WebRTC from the teacher to each student, set up through the server
 * (it only passes the setup messages on). No outside STUN or TURN server is used, so video works
 * where the browsers can reach each other directly (the same network, or a host with TURN set up).
 */
export interface LiveView {
  /** The environment and mode the teacher has open (blocks, cpp, python, drone; stage, upload). */
  env?: string;
  mode?: string;
  bench?: boolean;
}
export interface Pointer {
  area: 'blocks' | 'app';
  x: number;
  y: number;
}
export interface LessonState {
  role: 'teach' | 'watch' | null;
  classId: number | null;
  className: string;
  connected: boolean;
  live: boolean;
  by: string | null;
  error: string | null;
  roster: Array<{ name: string; display: string; hand: boolean }>;
  hand: boolean;
  project: Record<string, unknown> | null;
  view: LiveView | null;
  pointer: Pointer | null;
  /** The teacher's own camera or screen (teacher), or the teacher's video (student). */
  stream: MediaStream | null;
  media: 'none' | 'camera' | 'screen';
}
const idle: LessonState = { role: null, classId: null, className: '', connected: false, live: false, by: null, error: null, roster: [], hand: false, project: null, view: null, pointer: null, stream: null, media: 'none' };
let state: LessonState = idle;
const listeners = new Set<() => void>();
const set = (s: Partial<LessonState>) => {
  state = { ...state, ...s };
  for (const fn of listeners) fn();
};

let ws: WebSocket | null = null;
const peers = new Map<string, RTCPeerConnection>();
let sent: Record<string, string> = {};
let pendingProject: { project: Project; view: LiveView } | null = null;
let sendTimer: ReturnType<typeof setTimeout> | undefined;
let lastPointer = 0;
const RTC_CONFIG: RTCConfiguration = { iceServers: [] };

const send = (msg: unknown) => ws?.readyState === WebSocket.OPEN && ws.send(JSON.stringify(msg));

function connect(classId: number, onHello: () => void) {
  const token = online.get().token;
  if (!token) return set({ error: 'Sign in to Tariro Online first.' });
  const url = socketUrl(`/api/live?class=${classId}`);
  let sock: WebSocket;
  try {
    sock = new WebSocket(url);
  } catch {
    // The desktop app allows the server's socket from the next start, once the server has answered.
    return set({ error: 'Live classes from this server start working the next time Tariro Studio is opened.' });
  }
  ws = sock;
  let opened = false;
  sock.onopen = () => {
    opened = true;
    sock.send(JSON.stringify({ type: 'auth', token }));
  };
  sock.onclose = (e) => {
    if (ws !== sock) return;
    ws = null;
    closePeers();
    // In the desktop app a socket that never opens is usually the page's policy, which allows the
    // server only from the next start (see app-protocol.ts).
    const notYet = !opened && online.get().mode === 'app' && /^app:$/.test(location.protocol);
    set({
      connected: false,
      live: false,
      error: e.code === 4403 ? 'You are not in this class any more.' : notYet ? 'Live classes from this server start working the next time Tariro Studio is opened.' : state.role ? 'The live class connection closed.' : null,
    });
  };
  sock.onmessage = (e) => {
    const m = JSON.parse(String(e.data)) as Record<string, unknown>;
    if (m['type'] === 'hello') {
      set({ connected: true, live: !!m['live'], by: (m['by'] as string) ?? null, error: null });
      onHello();
    } else handle(m);
  };
}

function handle(m: Record<string, unknown>) {
  switch (m['type']) {
    case 'live':
      return set({ live: true, by: m['by'] as string });
    case 'ended':
      closePeers();
      return set({ live: false, by: null, roster: state.roster.map((r) => ({ ...r, hand: false })), hand: false, ...(state.role === 'watch' ? { stream: null, pointer: null } : {}) });
    case 'state':
      return set({ project: m['project'] as Record<string, unknown>, view: (m['view'] as LiveView) ?? state.view });
    case 'patch':
      return set({ project: { ...(state.project ?? {}), ...(m['fields'] as Record<string, unknown>) } });
    case 'view':
      return set({ view: m['view'] as LiveView });
    case 'pointer':
      return set({ pointer: { area: m['area'] === 'blocks' ? 'blocks' : 'app', x: Number(m['x']), y: Number(m['y']) } });
    case 'hand':
      return set({ hand: !!m['up'] });
    case 'roster': {
      const roster = m['students'] as LessonState['roster'];
      const fresh = roster.filter((s) => !state.roster.some((r) => r.name === s.name));
      set({ roster });
      // Students who arrive while the camera is on get the video too.
      if (state.role === 'teach' && state.stream) for (const s of fresh) void offer(s.name);
      return;
    }
    case 'left':
      peers.get(m['name'] as string)?.close();
      peers.delete(m['name'] as string);
      return;
    case 'rtc':
      return void onRtc(m['from'] as string, m['data'] as { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit });
    case 'error':
      return set({ error: String(m['message']) });
  }
}

function peer(name: string): RTCPeerConnection {
  let pc = peers.get(name);
  if (pc) return pc;
  pc = new RTCPeerConnection(RTC_CONFIG);
  peers.set(name, pc);
  const to = state.role === 'teach' ? name : undefined;
  pc.onicecandidate = (e) => e.candidate && send({ type: 'rtc', ...(to ? { to } : {}), data: { candidate: e.candidate.toJSON() } });
  if (state.role === 'watch') pc.ontrack = (e) => set({ stream: e.streams[0] ?? new MediaStream([e.track]) });
  return pc;
}

async function offer(name: string) {
  const stream = state.stream;
  if (!stream) return;
  peers.get(name)?.close();
  peers.delete(name);
  const pc = peer(name);
  for (const track of stream.getTracks()) pc.addTrack(track, stream);
  const o = await pc.createOffer();
  await pc.setLocalDescription(o);
  send({ type: 'rtc', to: name, data: { sdp: pc.localDescription?.toJSON() } });
}

async function onRtc(from: string, data: { sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit }) {
  try {
    if (state.role === 'watch') {
      // Only the teacher's offers are taken (the server sends only theirs).
      if (data.sdp?.type === 'offer') {
        peers.get('teacher')?.close();
        peers.delete('teacher');
        const pc = peer('teacher');
        await pc.setRemoteDescription(data.sdp);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        send({ type: 'rtc', data: { sdp: pc.localDescription?.toJSON() } });
      } else if (data.candidate) await peers.get('teacher')?.addIceCandidate(data.candidate);
      return;
    }
    const pc = peers.get(from);
    if (!pc) return;
    if (data.sdp?.type === 'answer') await pc.setRemoteDescription(data.sdp);
    else if (data.candidate) await pc.addIceCandidate(data.candidate);
  } catch {
    // A failed setup leaves that student without video; the mirror still works.
  }
}

function closePeers() {
  for (const pc of peers.values()) pc.close();
  peers.clear();
}

/** Top-level project fields as the mirror sends them (models and datasets are left out: too big, and not shown). */
function mirrorFields(p: Project): Record<string, unknown> {
  const { dataset: _d, ai: _a, dataModels: _m, ...rest } = p as Project & { dataset?: unknown; ai?: unknown };
  void _d;
  void _a;
  void _m;
  return rest;
}

function flush() {
  sendTimer = undefined;
  if (!pendingProject || state.role !== 'teach' || !state.live) return;
  const fields = mirrorFields(pendingProject.project);
  const view = pendingProject.view;
  const strings = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, JSON.stringify(v)]));
  const first = !Object.keys(sent).length;
  if (first) send({ type: 'state', project: fields, view });
  else {
    const changed = Object.fromEntries(Object.keys(strings).filter((k) => strings[k] !== sent[k]).map((k) => [k, fields[k]]));
    if (Object.keys(changed).length) send({ type: 'patch', fields: changed });
    if (JSON.stringify(view) !== sent['__view']) send({ type: 'view', view });
  }
  sent = { ...strings, __view: JSON.stringify(view) };
}

export const lesson = {
  get: () => state,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** The teacher goes live in a class (from the class page). */
  teach(classId: number, className: string) {
    if (state.role === 'teach' && state.classId === classId) return;
    lesson.leave();
    sent = {};
    set({ ...idle, role: 'teach', classId, className });
    connect(classId, () => send({ type: 'start' }));
  },
  /** A student joins their class's live lesson. */
  watch(classId: number, className: string) {
    if (state.role === 'watch' && state.classId === classId) return;
    lesson.leave();
    set({ ...idle, role: 'watch', classId, className });
    connect(classId, () => undefined);
  },
  /** The teacher's project and what is open, sent a moment after each change. */
  publish(project: Project, view: LiveView) {
    if (state.role !== 'teach') return;
    pendingProject = { project, view };
    if (!state.live) return;
    // On going live, the whole project at once.
    if (!Object.keys(sent).length) return flush();
    sendTimer ??= setTimeout(flush, 250);
  },
  /** Where the teacher's pointer is (at most 20 a second). */
  pointer(p: Pointer) {
    if (state.role !== 'teach' || !state.live) return;
    const now = performance.now();
    if (now - lastPointer < 50) return;
    lastPointer = now;
    send({ type: 'pointer', ...p });
  },
  /** The teacher's camera (with the microphone) or screen (with the microphone), or neither. */
  async media(kind: 'none' | 'camera' | 'screen') {
    for (const t of state.stream?.getTracks() ?? []) t.stop();
    closePeers();
    if (kind === 'none') return set({ stream: null, media: 'none' });
    try {
      let stream: MediaStream;
      if (kind === 'camera') stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 360 }, audio: true });
      else {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null);
        for (const t of mic?.getAudioTracks() ?? []) stream.addTrack(t);
      }
      // Stopping the share from the browser's own bar stops it here too.
      stream.getVideoTracks()[0]?.addEventListener('ended', () => state.stream === stream && void lesson.media('none'));
      set({ stream, media: kind, error: null });
      for (const s of state.roster) void offer(s.name);
    } catch (e) {
      set({ error: e instanceof Error && e.name === 'NotAllowedError' ? 'The browser was not allowed to use the camera, microphone or screen.' : 'The camera, microphone or screen could not start.', media: 'none', stream: null });
    }
  },
  hand(up: boolean) {
    send({ type: 'hand', up });
  },
  lowerHand(name: string) {
    send({ type: 'hand-down', name });
  },
  /** Leave (a student) or end the live class (the teacher). */
  leave() {
    if (state.role === 'teach') send({ type: 'stop' });
    if (state.role === 'teach') for (const t of state.stream?.getTracks() ?? []) t.stop();
    closePeers();
    const sock = ws;
    ws = null;
    sock?.close();
    clearTimeout(sendTimer);
    sendTimer = undefined;
    pendingProject = null;
    sent = {};
    set(idle);
  },
};
// After going live, send what is open now.
listeners.add(() => {
  if (state.role === 'teach' && state.live && pendingProject && !Object.keys(sent).length) flush();
});

export function useLesson(): LessonState {
  return useSyncExternalStore(lesson.subscribe, lesson.get);
}
