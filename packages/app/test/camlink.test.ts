import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CAMERA_LINK_PING } from '@tariro-studio/core';
import { CamLink } from '../src/main/services/camlink.js';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
let link: CamLink | undefined;
let relay: ChildProcess | undefined;

afterEach(() => {
  link?.stop();
  relay?.kill();
  link = relay = undefined;
});

const until = async (ok: () => boolean) => {
  for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 50));
  expect(ok()).toBe(true);
};

describe('phone-camera link', () => {
  it('takes pictures from a phone on the network that knows the code, and nothing else', async () => {
    const frames: Uint8Array[] = [];
    const states: string[] = [];
    link = new CamLink({ frame: (d) => frames.push(d), state: (s) => states.push(s.message) }, 18920);
    const r = await link.start();
    if ('error' in r) throw new Error(r.error);
    const base = `http://127.0.0.1:${r.port}`;
    expect(await (await fetch(`${base}/${r.code}/ping`)).text()).toBe(CAMERA_LINK_PING);
    expect((await fetch(`${base}/WRONG2/ping`)).status).toBe(404);
    expect((await fetch(`${base}/${r.code}/frame`, { method: 'POST', body: new Uint8Array([1, 2, 3]) })).status).toBe(400);
    expect((await fetch(`${base}/${r.code}/frame`, { method: 'POST', body: JPEG })).status).toBe(204);
    expect(frames).toHaveLength(1);
    expect([...frames[0]!]).toEqual([...JPEG]);
    expect(states[0]).toContain('linked');
    // Preflight from the phone's web view.
    const pre = await fetch(`${base}/${r.code}/frame`, { method: 'OPTIONS' });
    expect(pre.headers.get('access-control-allow-origin')).toBe('*');
    link.stop();
    await expect(fetch(`${base}/${r.code}/ping`)).rejects.toThrow();
  });

  it('passes pictures through the relay server', async () => {
    relay = spawn(process.execPath, [join(import.meta.dirname, '../../../scripts/camera-relay.mjs')], { env: { ...process.env, PORT: '18930' }, stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise<void>((ok) => relay!.stdout!.once('data', () => ok()));
    const frames: Uint8Array[] = [];
    link = new CamLink({ frame: (d) => frames.push(d), state: () => {} });
    const relayed = await link.relay('http://127.0.0.1:18930', 'K7QX4M');
    expect(relayed.ok).toBe(true);
    // The phone sends to the relay; the computer gets each new picture.
    for (const n of [1, 2]) {
      const body = new Uint8Array([...JPEG.slice(0, 4), n, 0xff, 0xd9]);
      expect((await fetch('http://127.0.0.1:18930/K7QX4M/frame', { method: 'POST', body })).status).toBe(204);
      await until(() => frames.length >= n);
      expect(frames[n - 1]![4]).toBe(n);
    }
    expect((await link.relay('http://127.0.0.1:1', 'K7QX4M')).ok).toBe(false);
  });
});
