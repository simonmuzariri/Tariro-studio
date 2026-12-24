import { describe, expect, it } from 'vitest';
import { protectWiring, pyResult } from '../src/main/services/freerouting.js';

describe('autorouter exchange', () => {
  it('protects only the existing wiring, not the rules or the network', () => {
    const dsn = '(pcb (structure (rule (type route))) (network (net A)) (wiring (wire (path F.Cu 250 0 0 1 1)(net A)(type route)) (via V 1 1 (net A)(type route))))';
    const out = protectWiring(dsn);
    expect(out.slice(0, out.indexOf('(wiring'))).toBe(dsn.slice(0, dsn.indexOf('(wiring')));
    expect(out.match(/\(type protect\)/g)).toHaveLength(2);
    expect(protectWiring('(pcb (network))')).toBe('(pcb (network))');
  });

  it('reads the Python program\'s answer among the engine\'s other output', () => {
    expect(pyResult<{ ok: boolean }>('Warning: x\n@@TARIRO@@{"ok": true}\n')).toEqual({ ok: true });
    expect(pyResult('nothing here')).toBeUndefined();
    expect(pyResult('@@TARIRO@@{broken')).toBeUndefined();
  });
});
