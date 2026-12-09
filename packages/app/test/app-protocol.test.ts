import { describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';

// app-protocol imports electron; only the pure path resolver is under test here.
vi.mock('electron', () => ({ net: {}, protocol: {} }));
const { resolveInside, widenConnectSrc } = await import('../src/main/app-protocol.js');

const root = join('/opt', 'tariro', 'renderer');

describe('resolveInside', () => {
  it('maps / to index.html', () => {
    expect(resolveInside(root, '/')).toBe(join(root, 'index.html'));
  });

  it('resolves nested assets', () => {
    expect(resolveInside(root, '/assets/index-abc.js')).toBe(join(root, 'assets', 'index-abc.js'));
  });

  it('refuses path traversal, including encoded forms', () => {
    expect(resolveInside(root, '/../main/index.js')).toBeNull();
    expect(resolveInside(root, '/%2e%2e/%2e%2e/etc/passwd')).toBeNull();
    expect(resolveInside(root, '/assets/../../secret')).toBeNull();
  });
});

describe('widenConnectSrc: the page may open a socket to the chosen Tariro Online server only', () => {
  const html = `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'self' blob:; object-src 'none'">`;
  it('leaves the policy alone with no server', () => {
    expect(widenConnectSrc(html, null)).toBe(html);
  });
  it('adds that server’s ws/wss origin and nothing else', () => {
    expect(widenConnectSrc(html, 'https://tariro.example.org')).toContain("connect-src 'self' blob: wss://tariro.example.org;");
    expect(widenConnectSrc(html, 'http://192.168.1.20:8787')).toContain("connect-src 'self' blob: ws://192.168.1.20:8787;");
    expect(widenConnectSrc(html, 'https://tariro.example.org')).not.toMatch(/https:\/\/tariro/);
  });
  it('ignores an origin that is not http(s)', () => {
    expect(widenConnectSrc(html, 'file:///etc')).toBe(html);
  });
});
