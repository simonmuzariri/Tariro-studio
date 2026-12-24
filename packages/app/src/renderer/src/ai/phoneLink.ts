import { useSyncExternalStore } from 'react';
import { CAMERA_LINK_PING, cameraLinkText, newCameraLinkCode, parseCameraLink, type CameraLinkTarget } from '@tariro-studio/core';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { camera } from './camera';

/**
 * In the Android app, requests to the computer go through the app's native side (TariroNetPlugin):
 * the web view refuses requests from the app's secure page to a plain http:// address on the local
 * network (the browser page is served by the computer itself, so it never meets this).
 */
interface TariroNet {
  request(o: { url: string; method: 'GET' | 'POST'; data?: string; contentType?: string; timeout?: number }): Promise<{ status: number; text: string }>;
}
const TariroNet = registerPlugin<TariroNet>('TariroNet');

async function linkRequest(url: string, o: { method?: 'GET' | 'POST'; body?: Blob; timeout?: number } = {}): Promise<{ ok: boolean; status: number; text: string }> {
  const method = o.method ?? 'GET';
  if (Capacitor.isNativePlatform()) {
    let data: string | undefined;
    if (o.body) {
      const bytes = new Uint8Array(await o.body.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
      data = btoa(bin);
    }
    const r = await TariroNet.request({ url, method, ...(data ? { data, contentType: 'image/jpeg' } : {}), timeout: o.timeout ?? 8000 });
    return { ok: r.status >= 200 && r.status < 300, status: r.status, text: r.text };
  }
  const r = await fetch(url, { method, ...(o.body ? { body: o.body, headers: { 'Content-Type': 'image/jpeg' } } : {}), signal: AbortSignal.timeout(o.timeout ?? 8000) });
  return { ok: r.ok, status: r.status, text: method === 'GET' ? await r.text() : '' };
}

/**
 * The phone-camera link in the app: on a computer it receives a phone's pictures (and can be the
 * camera for everything that uses one); on a phone it sends the phone's camera to a computer. It
 * lives outside the panel, so the link keeps going while the learner trains a model or runs the stage.
 */
export interface PhoneLinkState {
  /** The panel is shown. */
  open: boolean;
  /** Computer: listening on the network or through a relay, and what the phone should be told. */
  mode: 'off' | 'lan' | 'relay';
  link: string | null;
  /** The page a phone's web browser opens (HTTPS, this computer's own certificate), when available. */
  browserLink: string | null;
  /** The certificate's fingerprint (the phone's browser can show it, to check it is this computer). */
  fingerprint: string | null;
  /** How the pictures come: live video (WebRTC) or JPEG pictures. */
  transport: 'video' | 'pictures' | null;
  addresses: string[];
  code: string | null;
  receiving: boolean;
  /** Computer: the phone's pictures are the camera now. */
  asCamera: boolean;
  /** Phone: sending to this computer. */
  sendingTo: CameraLinkTarget | null;
  fps: number;
  message: string;
}

const W = 640;
const H = 480;

class PhoneLink {
  private state: PhoneLinkState = { open: false, mode: 'off', link: null, browserLink: null, fingerprint: null, transport: null, addresses: [], code: null, receiving: false, asCamera: false, sendingTo: null, fps: 0, message: '' };
  private readonly listeners = new Set<() => void>();
  /** The phone's pictures as they arrive (the panel shows it; the camera can use it). */
  readonly canvas: HTMLCanvasElement = document.createElement('canvas');
  private offFrame: (() => void) | null = null;
  private offOffer: (() => void) | null = null;
  private pc: RTCPeerConnection | null = null;
  private video: HTMLVideoElement | null = null;
  private offState: (() => void) | null = null;
  private frames: number[] = [];
  private sending = false;

  constructor() {
    this.canvas.width = W;
    this.canvas.height = H;
  }

  get snapshot() {
    return this.state;
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  private set(change: Partial<PhoneLinkState>) {
    this.state = { ...this.state, ...change };
    for (const fn of this.listeners) fn();
  }

  show(open: boolean) {
    this.set({ open });
  }

  private countFrame() {
    const now = performance.now();
    this.frames = [...this.frames.filter((t) => now - t < 2000), now];
    const fps = Math.round(this.frames.length / 2);
    if (fps !== this.state.fps) this.set({ fps });
  }

  // ───────── the computer: receive ─────────

  private listen() {
    if (this.offFrame) return;
    const g = this.canvas.getContext('2d')!;
    let drawing = false;
    this.offFrame = window.studio.camlink.onFrame(({ data }) => {
      // Skip pictures while the last is still being decoded: the newest is what matters.
      if (drawing) return;
      drawing = true;
      void createImageBitmap(new Blob([data as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }))
        .then((img) => {
          // Fill the canvas, cropping the picture's edges if its shape differs.
          const s = Math.max(W / img.width, H / img.height);
          g.drawImage(img, (W - img.width * s) / 2, (H - img.height * s) / 2, img.width * s, img.height * s);
          img.close();
          this.countFrame();
          if (!this.state.receiving) this.set({ receiving: true });
        })
        .catch(() => {})
        .finally(() => (drawing = false));
      if (this.state.transport !== 'pictures') this.set({ transport: 'pictures' });
    });
    this.offOffer = window.studio.camlink.onOffer((o) => void this.answerOffer(o.id, o.sdp));
    this.offState = window.studio.camlink.onState((s) => this.set({ receiving: s.receiving, message: s.message, ...(s.receiving ? {} : { fps: 0 }) }));
  }

  /**
   * A phone's browser offers live video (WebRTC): answer it, and draw its video into the canvas
   * (so everything that reads the phone's pictures gets the video).
   */
  private async answerOffer(id: number, sdp: string) {
    this.pc?.close();
    const pc = new RTCPeerConnection({ iceServers: [] });
    this.pc = pc;
    pc.ontrack = (e) => this.showVideo(e.streams[0] ?? new MediaStream([e.track]));
    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return;
      if (pc.connectionState === 'connected') this.set({ receiving: true, transport: 'video', message: 'The phone’s camera is linked (live video).' });
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') this.set({ receiving: false, fps: 0, message: 'The phone’s live video stopped; it reconnects by itself while its page is open.' });
    };
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await new Promise<void>((ok) => {
        if (pc.iceGatheringState === 'complete') return ok();
        const t = setTimeout(ok, 2500);
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === 'complete') {
            clearTimeout(t);
            ok();
          }
        };
      });
      await window.studio.camlink.answer(id, pc.localDescription!.sdp);
    } catch {
      await window.studio.camlink.answer(id, null);
    }
  }

  private showVideo(stream: MediaStream) {
    const v = this.video ?? document.createElement('video');
    this.video = v;
    v.muted = true;
    v.playsInline = true;
    v.srcObject = stream;
    void v.play().catch(() => {});
    const g = this.canvas.getContext('2d')!;
    const draw = () => {
      if (this.video !== v || v.srcObject !== stream) return;
      if (v.videoWidth) {
        const s = Math.max(W / v.videoWidth, H / v.videoHeight);
        g.drawImage(v, (W - v.videoWidth * s) / 2, (H - v.videoHeight * s) / 2, v.videoWidth * s, v.videoHeight * s);
        this.countFrame();
      }
      if ('requestVideoFrameCallback' in v) v.requestVideoFrameCallback(draw);
      else setTimeout(draw, 33);
    };
    draw();
  }

  /** Listen for a phone on this computer's network (Wi-Fi or hotspot). */
  async startLan(): Promise<void> {
    this.listen();
    const r = await window.studio.camlink.start();
    if ('error' in r) {
      this.set({ mode: 'off', message: r.error });
      return;
    }
    const host = r.addresses[0];
    this.set({
      mode: 'lan',
      code: r.code,
      addresses: r.addresses,
      link: host ? cameraLinkText(host, r.port, r.code) : null,
      browserLink: host && r.securePort ? `https://${host}:${r.securePort}/${r.code}` : null,
      fingerprint: r.fingerprint,
      message: host ? 'Waiting for the phone…' : 'This computer is not on a network. Join the same Wi-Fi as the phone, or turn on the phone’s hotspot and join it.',
    });
  }

  /** Receive through a relay on the internet (the phone sends to the same relay and code). */
  async startRelay(url: string): Promise<void> {
    this.listen();
    const code = newCameraLinkCode();
    const base = url.trim().replace(/\/+$/, '');
    this.set({ message: 'Connecting to the relay…' });
    const r = await window.studio.camlink.relay(base, code);
    if (!r.ok) {
      this.set({ message: r.message });
      return;
    }
    this.set({ mode: 'relay', code, addresses: [], link: `${base}/${code}`, message: r.message });
  }

  /** Use the phone's pictures as the camera for everything (AI training, the stage, detectors). */
  useAsCamera(on: boolean) {
    if (on) camera.useStream(this.canvas.captureStream(15), 'Phone camera', this.canvas);
    else if (camera.snapshot.external) camera.stop();
    this.set({ asCamera: on });
  }

  stopReceiving() {
    void window.studio.camlink.stop();
    this.offFrame?.();
    this.offState?.();
    this.offOffer?.();
    this.offFrame = this.offState = this.offOffer = null;
    this.pc?.close();
    this.pc = null;
    if (this.video) this.video.srcObject = null;
    this.video = null;
    if (this.state.asCamera) this.useAsCamera(false);
    this.set({ mode: 'off', link: null, browserLink: null, fingerprint: null, transport: null, code: null, addresses: [], receiving: false, fps: 0, message: '' });
  }

  // ───────── the phone: send ─────────

  /** Check the computer (or relay) answers, then send the camera's pictures to it until stopped. */
  async startSending(text: string): Promise<void> {
    const target = parseCameraLink(text);
    if (!target) {
      this.set({ message: 'That is not a link from Tariro Studio. It looks like 192.168.1.20:47820/K7QX4M.' });
      return;
    }
    this.set({ message: 'Connecting…' });
    try {
      const ping = await linkRequest(`${target.base}/${target.code}/ping`, { timeout: 6000 });
      if (!ping.ok || ping.text !== CAMERA_LINK_PING) throw new Error(ping.status === 404 ? 'the code is not the one the computer shows' : `it answered ${ping.status}`);
    } catch (e) {
      this.set({ message: `The computer could not be reached (${e instanceof Error ? e.message : String(e)}). Check the phone and the computer are on the same Wi-Fi or hotspot, and that the link is the one the computer shows.` });
      return;
    }
    camera.preferBack = true;
    if (!camera.snapshot.on && !(await camera.start())) {
      this.set({ message: camera.snapshot.error ?? 'The camera did not start.' });
      return;
    }
    this.set({ sendingTo: target, message: 'Sending the camera to the computer.' });
    this.sending = true;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d')!;
    let failures = 0;
    while (this.sending) {
      const v = camera.video;
      if (camera.ready) {
        const s = Math.max(W / v.videoWidth, H / v.videoHeight);
        g.drawImage(v, (W - v.videoWidth * s) / 2, (H - v.videoHeight * s) / 2, v.videoWidth * s, v.videoHeight * s);
        const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.7));
        if (blob && this.sending) {
          try {
            const r = await linkRequest(`${target.base}/${target.code}/frame`, { method: 'POST', body: blob });
            if (!r.ok) throw new Error(String(r.status));
            failures = 0;
            this.countFrame();
          } catch {
            if (++failures === 5) this.set({ message: 'The computer stopped answering. Is Tariro Studio’s Phone camera still open there?' });
            await new Promise((ok) => setTimeout(ok, 1000));
          }
        }
      } else await new Promise((ok) => setTimeout(ok, 100));
      // About 12 pictures a second at most.
      await new Promise((ok) => setTimeout(ok, 60));
    }
  }

  stopSending() {
    this.sending = false;
    this.set({ sendingTo: null, fps: 0, message: '' });
  }
}

export const phoneLink = new PhoneLink();

export function usePhoneLink(): PhoneLinkState {
  return useSyncExternalStore(phoneLink.subscribe, () => phoneLink.snapshot);
}
