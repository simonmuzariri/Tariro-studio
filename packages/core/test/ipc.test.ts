import { describe, expect, it } from 'vitest';
import { channels, dispatch, IpcValidationError, ipcContract, type HandlerMap } from '../src/ipc.js';

const info = {
  name: 'Tariro Studio',
  version: '0.1.0',
  platform: 'linux' as const,
  arch: 'x64',
  versions: { electron: '44.10.1', chrome: '1', node: '24' },
};

const handlers: HandlerMap = {
  'app:version': () => '0.1.0',
  'app:info': () => info,
};

describe('ipc contract', () => {
  it('lists every channel exactly once', () => {
    expect(new Set(channels).size).toBe(channels.length);
    expect(channels.sort()).toEqual(Object.keys(ipcContract).sort());
  });

  it('dispatches a valid call and returns the validated result', async () => {
    await expect(dispatch('app:version', handlers['app:version'], [])).resolves.toBe('0.1.0');
    await expect(dispatch('app:info', handlers['app:info'], [])).resolves.toEqual(info);
  });

  it('rejects unexpected arguments before running the handler', async () => {
    let ran = false;
    const spy = () => {
      ran = true;
      return '0.1.0';
    };
    await expect(dispatch('app:version', spy, ['extra'])).rejects.toBeInstanceOf(IpcValidationError);
    expect(ran).toBe(false);
  });

  it('rejects a handler result that breaks the contract', async () => {
    const bad = (() => ({ ...info, platform: 'plan9' })) as unknown as HandlerMap['app:info'];
    const err = await dispatch('app:info', bad, []).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(IpcValidationError);
    expect((err as IpcValidationError).direction).toBe('result');
  });

  it('rejects an empty version string', async () => {
    await expect(dispatch('app:version', () => '', [])).rejects.toBeInstanceOf(IpcValidationError);
  });
});

describe('the shared parts library channel (the main process fetches for the page)', () => {
  const args = ipcContract['library:request'].args;
  const ok = (a: unknown[]) => args.safeParse(a).success;
  it('takes http(s) library addresses and the library’s /api/ paths', () => {
    expect(ok(['http://127.0.0.1:8787', 'GET', '/api/parts?q=wheel&category=', null, null])).toBe(true);
    expect(ok(['https://parts.example.org', 'POST', '/api/sessions', '{"name":"a"}', 'token'])).toBe(true);
  });
  it('refuses other schemes, other paths, other methods and oversized bodies', () => {
    expect(ok(['file:///etc', 'GET', '/api/health', null, null])).toBe(false);
    expect(ok(['javascript:alert(1)', 'GET', '/api/health', null, null])).toBe(false);
    expect(ok(['http://127.0.0.1:8787', 'GET', '/admin', null, null])).toBe(false);
    expect(ok(['http://127.0.0.1:8787', 'GET', '//evil.example/api/x', null, null])).toBe(false);
    expect(ok(['http://127.0.0.1:8787', 'GET', '/api/x\nHost: evil', null, null])).toBe(false);
    expect(ok(['http://127.0.0.1:8787', 'PUT', '/api/parts', null, null])).toBe(false);
    expect(ok(['http://127.0.0.1:8787', 'POST', '/api/parts', 'x'.repeat(9 * 1024 * 1024 + 1), null])).toBe(false);
  });
});

describe('the Tariro Online channel (the main process fetches for the desktop page)', () => {
  const args = ipcContract['online:request'].args;
  const ok = (a: unknown[]) => args.safeParse(a).success;
  it('takes http(s) server addresses, the /api/ paths, JSON text or project bytes', () => {
    expect(ok(['https://tariro.example.org', 'GET', '/api/health', null, null, false])).toBe(true);
    expect(ok(['http://192.168.1.20:8787', 'POST', '/api/sessions', '{"name":"a"}', null, false])).toBe(true);
    expect(ok(['https://tariro.example.org', 'PUT', '/api/projects/7', new Uint8Array(10), 'token', false])).toBe(true);
    expect(ok(['https://tariro.example.org', 'GET', '/api/projects/7', null, 'token', true])).toBe(true);
  });
  it('refuses other schemes, other paths, other methods and oversized bodies', () => {
    expect(ok(['file:///etc', 'GET', '/api/health', null, null, false])).toBe(false);
    expect(ok(['https://tariro.example.org', 'GET', '/admin', null, null, false])).toBe(false);
    expect(ok(['https://tariro.example.org', 'GET', '//evil.example/api/x', null, null, false])).toBe(false);
    expect(ok(['https://tariro.example.org', 'PATCH', '/api/projects/7', null, null, false])).toBe(false);
    expect(ok(['https://tariro.example.org', 'POST', '/api/projects', new Uint8Array(50 * 1024 * 1024 + 1), null, false])).toBe(false);
    expect(ok(['https://tariro.example.org', 'GET', '/api/health', null, null, 'yes'])).toBe(false);
  });
});
