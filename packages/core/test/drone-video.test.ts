/** Splitting the Tello's H.264 byte stream into whole frames, however the UDP packets cut it. */
import { describe, expect, it } from 'vitest';
import { AnnexBFramer, avcCodecOf } from '../src/index.js';

const nal = (type: number, size: number, long = true) => [...(long ? [0, 0, 0, 1] : [0, 0, 1]), 0x60 | type, ...Array.from({ length: size }, (_, i) => (i % 250) + 2)];
// SPS, PPS, IDR slice; then two P slices; then SPS, PPS, IDR again (a stream as the Tello sends it).
const stream = new Uint8Array([...nal(7, 10), ...nal(8, 4), ...nal(5, 3000), ...nal(1, 900, false), ...nal(1, 700), ...nal(7, 10), ...nal(8, 4), ...nal(5, 2500), ...nal(1, 10)]);

function frames(packetSize: number) {
  const f = new AnnexBFramer();
  const out = [];
  for (let i = 0; i < stream.length; i += packetSize) out.push(...f.push(stream.slice(i, i + packetSize)));
  return out;
}

describe('Tello video framing', () => {
  it('reads the codec (profile and level) from the stream\u2019s SPS', () => {
    expect(avcCodecOf(new Uint8Array([0, 0, 0, 1, 0x67, 0x4d, 0x40, 0x28, 1, 2]))).toBe('avc1.4D4028');
    expect(avcCodecOf(new Uint8Array([0, 0, 1, 0x65, 1, 2, 3, 4]))).toBeUndefined();
  });

  it('gives each frame whole, parameter sets with the key frame, in any packet size', () => {
    for (const size of [1460, 100, 7, 5000]) {
      const out = frames(size);
      // The last slice waits for the next start code; the four before it are whole.
      expect(out.map((f) => f.key)).toEqual([true, false, false, true]);
      expect(out[0]!.data.length).toBe(15 + 9 + 3005); // start code + header + payload, for each
      expect([...out[0]!.data.slice(0, 5)]).toEqual([0, 0, 0, 1, 0x67]);
      expect(out[1]!.data.length).toBe(904);
    }
  });
});
