import { useSyncExternalStore } from 'react';

/**
 * The camera, shared by everything that uses it (training a model, the stage). The learner is
 * asked once before it is first switched on; the answer is remembered on this computer and can be
 * changed. While it is on, the status bar says so. Pictures stay on this computer.
 */
export interface CameraState {
  on: boolean;
  starting: boolean;
  deviceId: string | null;
  devices: Array<{ deviceId: string; label: string }>;
  error: string | null;
  /** Set while the picture comes from somewhere else (a linked phone), not this device's camera. */
  external?: string;
  /** Why the camera did not start, for the settings (a retry, or where to allow it). */
  errorKind?: 'consent' | 'denied' | 'missing' | 'busy' | 'unsupported' | 'other';
}

export type CameraPermission = 'granted' | 'denied' | 'prompt' | 'unknown';

/** Is this an Android phone (the Tariro app or a browser)? Where to allow the camera differs. */
export const onAndroid = () => /Android/i.test(navigator.userAgent);

const CONSENT_KEY = 'tariro.cameraConsent';

class Camera {
  readonly video: HTMLVideoElement;
  private stream: MediaStream | null = null;
  private state: CameraState = { on: false, starting: false, deviceId: null, devices: [], error: null };
  private readonly listeners = new Set<() => void>();
  /** Shows the "may Tariro Studio use your camera?" question (set by the app). */
  askConsent: () => Promise<boolean> = async () => false;

  constructor() {
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    // A panel that shows the camera puts this video in the page and takes it out when it closes,
    // and browsers pause a video taken out of the page: the camera would look "on" but its
    // picture would freeze (the stage's video and the AI would see a still). Keep it playing.
    this.video.addEventListener('pause', () => {
      if (this.stream && this.state.on) void this.video.play().catch(() => {});
    });
  }

  get snapshot(): CameraState {
    return this.state;
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  private set(change: Partial<CameraState>) {
    this.state = { ...this.state, ...change };
    for (const fn of this.listeners) fn();
  }

  private consented(): boolean {
    try {
      return localStorage.getItem(CONSENT_KEY) === 'yes';
    } catch {
      return false;
    }
  }

  /**
   * Use another picture source as the camera (a linked phone's pictures, drawn into a canvas), for
   * everything that uses the camera. `stop()` or `start()` goes back to this device's own camera.
   */
  useStream(stream: MediaStream, label: string, canvas?: HTMLCanvasElement): void {
    this.stopTracks();
    this.canvas = canvas ?? null;
    this.stream = stream;
    this.video.srcObject = stream;
    void this.video.play().catch(() => {});
    this.set({ on: true, starting: false, error: null, external: label });
  }

  /**
   * With another source: the canvas it is drawn into, read directly by those that can (quicker
   * than through the video, which the browser updates slowly while the window is in the background).
   */
  canvas: HTMLCanvasElement | null = null;

  /** The picture to read now: the source's canvas, or the camera's video. */
  get source(): HTMLVideoElement | HTMLCanvasElement {
    return this.canvas ?? this.video;
  }

  /** The camera facing away from the screen, where there is one (a phone's back camera). */
  preferBack = false;
  /** The picture size asked for (the camera gives the nearest it can). */
  resolution: { width: number; height: number } = { width: 640, height: 480 };

  /** Change the picture size; a running camera restarts with it. */
  async setResolution(width: number, height: number): Promise<void> {
    this.resolution = { width, height };
    if (this.state.on && !this.state.external) await this.start(this.state.deviceId ?? undefined);
  }

  /** Use the front or back camera (phones); a running camera restarts with it. */
  async setFacing(back: boolean): Promise<void> {
    this.preferBack = back;
    if (this.state.on && !this.state.external) {
      this.set({ deviceId: null });
      await this.start();
    }
  }

  /** Switch the camera on (asking first, the first time). Resolves true when it is on. */
  async start(deviceId?: string): Promise<boolean> {
    if (this.state.starting) return false;
    if (!this.consented()) {
      const yes = await this.askConsent();
      if (!yes) {
        this.set({ error: 'The camera stays off: you chose not to use it.', errorKind: 'consent' });
        return false;
      }
      try {
        localStorage.setItem(CONSENT_KEY, 'yes');
      } catch {
        /* asked again next time */
      }
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      this.set({ starting: false, error: 'This browser cannot use a camera here (a camera needs a secure page: HTTPS or the app).', errorKind: 'unsupported' });
      return false;
    }
    this.set({ starting: true, error: null, errorKind: undefined, external: undefined });
    this.stopTracks();
    try {
      const want = deviceId ?? this.state.deviceId ?? undefined;
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { ...(want ? { deviceId: { exact: want } } : this.preferBack ? { facingMode: { ideal: 'environment' } } : {}), width: { ideal: this.resolution.width }, height: { ideal: this.resolution.height } },
        audio: false,
      });
      this.stream = stream;
      this.video.srcObject = stream;
      await this.video.play();
      const track = stream.getVideoTracks()[0];
      const devices = (await navigator.mediaDevices.enumerateDevices())
        .filter((d) => d.kind === 'videoinput')
        .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` }));
      this.set({ on: true, starting: false, deviceId: track?.getSettings().deviceId ?? want ?? null, devices });
      return true;
    } catch (e) {
      const name = e instanceof DOMException ? e.name : '';
      const kind: CameraState['errorKind'] = name === 'NotFoundError' || name === 'OverconstrainedError' ? 'missing' : name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : name === 'NotReadableError' ? 'busy' : 'other';
      const message =
        kind === 'missing'
          ? 'No camera was found. Plug one in, or choose another camera.'
          : kind === 'denied'
            ? onAndroid()
              ? 'The camera was not allowed. On the phone: Settings → Apps → Tariro Studio → Permissions → Camera → Allow, then press Try again.'
              : 'The camera was not allowed. Let Tariro Studio use the camera in the operating system’s privacy settings (Camera), then press Try again.'
            : kind === 'busy'
              ? 'The camera is busy: another app may be using it. Close it, then press Try again.'
              : `The camera could not start (${name || String(e)}).`;
      this.set({ on: false, starting: false, error: message, errorKind: kind });
      return false;
    }
  }

  private stopTracks() {
    this.canvas = null;
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    this.stream = null;
    this.video.srcObject = null;
  }

  stop() {
    this.stopTracks();
    this.set({ on: false, starting: false, external: undefined });
  }

  /** What the browser or the phone says about the camera permission (where it can tell). */
  async permission(): Promise<CameraPermission> {
    try {
      const p = await navigator.permissions.query({ name: 'camera' as PermissionName });
      return p.state;
    } catch {
      return 'unknown';
    }
  }

  /** Tariro's own question ("may Tariro Studio use your camera?"): already answered yes? */
  get consentGiven(): boolean {
    return this.consented();
  }
  /** Take back (or give) Tariro's own consent; turning it off also switches the camera off. */
  setConsent(yes: boolean) {
    try {
      if (yes) localStorage.setItem(CONSENT_KEY, 'yes');
      else localStorage.removeItem(CONSENT_KEY);
    } catch {
      /* asked again next time */
    }
    if (!yes) this.stop();
    this.set({});
  }

  /** Make sure the picture is live (call before using the camera that was already on). */
  resume(): void {
    if (this.stream && this.video.paused) void this.video.play().catch(() => {});
  }

  /** Whether a frame is ready to read. */
  get ready(): boolean {
    if (this.canvas) return this.state.on && this.canvas.width > 0;
    return this.state.on && this.video.readyState >= 2 && this.video.videoWidth > 0;
  }
}

export const camera = new Camera();

export function useCamera(): CameraState {
  return useSyncExternalStore(camera.subscribe, () => camera.snapshot);
}
