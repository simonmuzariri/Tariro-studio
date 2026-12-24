/**
 * The Tello's camera: after "streamon" it sends H.264 (Annex B: NAL units after 00 00 01 or
 * 00 00 00 01 start codes) in UDP packets to port 11111, 960 × 720 at about 30 frames a second,
 * with its SPS and PPS before each key frame. This splits that byte stream into whole frames for a
 * decoder (WebCodecs' VideoDecoder takes Annex B frames when given no "description").
 */

/** Where the Tello sends its video. */
export const TELLO_VIDEO_PORT = 11111;
export const TELLO_VIDEO_WIDTH = 960;
export const TELLO_VIDEO_HEIGHT = 720;
/** H.264 Main profile, level 4.0, as the Tello's stream (decoders also take its Baseline variants). */
export const TELLO_VIDEO_CODEC = 'avc1.4D4028';

export interface VideoFrameData {
  /** One frame, Annex B (start codes kept), parameter sets in front of a key frame. */
  data: Uint8Array;
  /** An IDR frame: decoding can start here. */
  key: boolean;
}

const nalType = (b: number) => b & 0x1f;

/**
 * The WebCodecs codec string ("avc1.PPCCLL") for a frame's stream, from its SPS (profile, its
 * constraint flags, level); undefined if the frame carries no SPS. Configuring the decoder from the
 * stream itself means any H.264 profile decodes, whatever the drone's firmware sends.
 */
export function avcCodecOf(frame: Uint8Array): string | undefined {
  for (let i = 0; i + 6 < frame.length; i++)
    if (frame[i] === 0 && frame[i + 1] === 0 && frame[i + 2] === 1 && (frame[i + 3]! & 0x1f) === 7) {
      const hex = (b: number) => b.toString(16).padStart(2, '0').toUpperCase();
      return `avc1.${hex(frame[i + 4]!)}${hex(frame[i + 5]!)}${hex(frame[i + 6]!)}`;
    }
  return undefined;
}

/** Feed packets as they come; get whole frames out. */
export class AnnexBFramer {
  private buf = new Uint8Array(0);
  /** NAL units (with their start codes) waiting for the slice that ends their frame. */
  private pending: Uint8Array[] = [];
  private pendingKey = false;

  push(packet: Uint8Array): VideoFrameData[] {
    const joined = new Uint8Array(this.buf.length + packet.length);
    joined.set(this.buf);
    joined.set(packet, this.buf.length);
    // Start codes in the buffer; the last NAL may not be complete yet, so it waits for the next packet.
    const starts: number[] = [];
    for (let i = 0; i + 2 < joined.length; i++) if (joined[i] === 0 && joined[i + 1] === 0 && joined[i + 2] === 1) starts.push(i > 0 && joined[i - 1] === 0 ? i - 1 : i);
    if (starts.length < 2) {
      this.buf = joined;
      return [];
    }
    const out: VideoFrameData[] = [];
    for (let k = 0; k + 1 < starts.length; k++) {
      const nal = joined.slice(starts[k], starts[k + 1]);
      const header = nal[nal[2] === 1 ? 3 : 4] ?? 0;
      const type = nalType(header);
      this.pending.push(nal);
      if (type === 5) this.pendingKey = true;
      // A coded slice ends a frame (the Tello sends one slice a frame).
      if (type === 1 || type === 5) {
        const size = this.pending.reduce((s, n) => s + n.length, 0);
        const data = new Uint8Array(size);
        let at = 0;
        for (const n of this.pending) {
          data.set(n, at);
          at += n.length;
        }
        out.push({ data, key: this.pendingKey });
        this.pending = [];
        this.pendingKey = false;
      }
    }
    this.buf = joined.slice(starts.at(-1));
    return out;
  }
}
