/**
 * The phone-camera link: a phone running Tariro Studio sends its camera's pictures (JPEG, a few
 * a second) to Tariro Studio on a computer, which uses them as its camera (AI, the stage, photos
 * and videos). Over Wi-Fi or a hotspot the phone sends straight to the computer; over the internet
 * both connect to a relay server (scripts/camera-relay.mjs) that someone hosts.
 *
 * Protocol (the computer and the relay answer alike):
 *   GET  /<code>/ping        → 200 "tariro-camera" (the phone checks the address)
 *   POST /<code>/frame       ← one JPEG picture (at most CAMERA_LINK_MAX_FRAME bytes)
 *   GET  /<code>/next?after=n → the relay only: the next picture after number n (waits up to 25 s;
 *                               204 when none came), its number in the X-Frame header
 */

export const CAMERA_LINK_PORT = 47820;
export const CAMERA_LINK_MAX_FRAME = 2_000_000;
export const CAMERA_LINK_PING = 'tariro-camera';
/** Letters and digits that cannot be mistaken for each other when typed from a screen. */
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** A pairing code, e.g. "K7QX4M" (random each time the link starts). */
export function newCameraLinkCode(random: () => number = Math.random): string {
  let s = '';
  for (let i = 0; i < 6; i++) s += CODE_CHARS[Math.floor(random() * CODE_CHARS.length)];
  return s;
}

export const isCameraLinkCode = (s: string) => /^[A-HJ-NP-Z2-9]{6}$/.test(s);

/** What the computer's QR code says: short enough for a small QR code ("192.168.1.20:47820/K7QX4M"). */
export const cameraLinkText = (host: string, port: number, code: string) => `${host}:${port}/${code}`;

export interface CameraLinkTarget {
  /** Where the pictures go, without a trailing slash: "http://192.168.1.20:47820" or "https://relay.example.org". */
  base: string;
  code: string;
}

/**
 * Read what the learner typed or scanned: "192.168.1.20:47820/K7QX4M", the same with http://, or a
 * relay's "https://relay.example.org/K7QX4M". Undefined when it is not a link.
 */
export function parseCameraLink(text: string): CameraLinkTarget | undefined {
  const t = text.trim();
  const m = /^(https?:\/\/)?([^\s/]+)(\/[^\s]*)?\/([A-Za-z0-9]{6})\/?$/.exec(t);
  if (!m) return undefined;
  const code = m[4]!.toUpperCase();
  if (!isCameraLinkCode(code)) return undefined;
  const scheme = m[1] ?? 'http://';
  return { base: `${scheme}${m[2]}${m[3] ?? ''}`, code };
}
