import { describe, expect, it } from 'vitest';
import { cameraLinkText, isCameraLinkCode, newCameraLinkCode, parseCameraLink, qrMatrix } from '../src/index.js';

describe('phone-camera link', () => {
  it('makes codes that are easy to type and reads links back', () => {
    for (let i = 0; i < 50; i++) expect(isCameraLinkCode(newCameraLinkCode())).toBe(true);
    const text = cameraLinkText('192.168.100.200', 47820, 'K7QX4M');
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(32); // fits the QR code
    expect(qrMatrix(text).length).toBe(25);
    expect(parseCameraLink(text)).toEqual({ base: 'http://192.168.100.200:47820', code: 'K7QX4M' });
    expect(parseCameraLink(' http://10.0.0.5:47820/k7qx4m ')).toEqual({ base: 'http://10.0.0.5:47820', code: 'K7QX4M' });
    expect(parseCameraLink('https://relay.example.org/cam/K7QX4M')).toEqual({ base: 'https://relay.example.org/cam', code: 'K7QX4M' });
    expect(parseCameraLink('hello')).toBeUndefined();
    // Longer links (the browser page over HTTPS) use bigger QR codes.
    expect(qrMatrix('https://192.168.100.200:47821/K7QX4M').length).toBe(29);
    expect(qrMatrix('x'.repeat(60)).length).toBe(33);
    expect(() => qrMatrix('x'.repeat(90))).toThrow();
    expect(parseCameraLink('10.0.0.5:47820/K7QX40')).toBeUndefined(); // 0 is not used in codes
  });
});
