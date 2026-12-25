import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { schematicNetlist } from '@tariro-studio/core';
import { createTariroServer, PCB_FILE_MAX, Store } from '../src/index.js';

// A tiny component library, laid out as the engine writes them.
const libs = mkdtempSync(join(tmpdir(), 'tariro-libs-'));
mkdirSync(join(libs, 'symbols'));
mkdirSync(join(libs, 'footprints', 'Bits.pretty'), { recursive: true });
const sym = (name: string, about: string, more = '') => `\t(symbol "${name}"\n${more}\t\t(property "Reference" "U"\n\t\t\t(at 0 0 0)\n\t\t)\n\t\t(property "Description" "${about}"\n\t\t\t(at 0 0 0)\n\t\t)\n\t)\n`;
writeFileSync(join(libs, 'symbols', 'Bits.kicad_sym'), `(kicad_symbol_lib\n\t(version 20241209)\n${sym('Gate', 'A quick gate')}${sym('Gate2', 'Two gates', '\t\t(extends "Gate")\n')})\n`);
writeFileSync(join(libs, 'footprints', 'Bits.pretty', 'Pad.kicad_mod'), '(footprint "Pad" (layer "F.Cu") (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu")))\n');

let clock = Date.parse('2026-01-01T08:00:00Z');
const store = new Store();
const { server, online } = createTariroServer({ store, claude: async () => 'off', pcbLibraries: libs });
(online.pcb as unknown as { now: () => Date }).now = () => new Date(clock);
let base = '';
let ada = '';
let ben = '';
const call = async (method: string, path: string, body?: unknown, token = ada) => {
  const text = typeof body === 'string';
  const r = await fetch(`${base}/api/pcb${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': text ? 'application/octet-stream' : 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body !== undefined ? { body: text ? body : JSON.stringify(body) } : {}),
  });
  return { status: r.status, data: (r.status === 204 ? {} : await r.json()) as never as { [k: string]: never } & { error: string; text: string; rev: number; base: string; name: string } };
};
beforeAll(async () => {
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const n of ['ada-pcb', 'ben-pcb']) await store.createAccount(n, 'a-good-password');
  ada = (await store.signIn('ada-pcb', 'a-good-password')).token;
  ben = (await store.signIn('ben-pcb', 'a-good-password')).token;
});
afterAll(() => new Promise<void>((ok) => server.close(() => (store.close(), rmSync(libs, { recursive: true, force: true }), ok()))));

const make = async (name: string, folder = '', template = 'led-indicator') => {
  const r = await call('POST', '/projects', { name, folder, template });
  expect(r.status, r.data.error).toBe(201);
  return (r.data['project'] as { id: string }).id;
};

describe('PCB projects online', () => {
  it('are made from a template, listed, sorted into folders and deleted', async () => {
    const id = await make('Night light', 'Class work');
    const list = await call('GET', '');
    expect(list.data['folders']).toEqual(['Class work']);
    expect(list.data['projects']).toMatchObject([{ id, name: 'Night light', folder: 'Class work', hasSchematic: true, hasBoard: true }]);
    expect(list.data['recent']).toEqual([id]);
    expect((await call('POST', '/projects', { name: 'night LIGHT', folder: 'Class work', template: 'blank' })).status).toBe(409);
    expect((await call('POST', `/projects/${id}/move`, { folder: '' })).data['folder']).toBe('');
    expect((await call('DELETE', `/projects/${id}`)).status).toBe(204);
    expect((await call('GET', `/projects/${id}/files`)).status).toBe(404);
  });

  it('are private: signed out is refused, and someone else’s project does not exist', async () => {
    const id = await make('Mine');
    for (const [m, p, b] of [
      ['GET', `/projects/${id}/file?name=@board`],
      ['GET', `/projects/${id}/files`],
      ['GET', `/projects/${id}/snapshots`],
      ['GET', `/projects/${id}/footprint?id=Bits:Pad`],
      ['PUT', `/projects/${id}/file?name=@board&rev=1`, '(kicad_pcb)'],
      ['POST', `/projects/${id}/open`],
      ['POST', `/projects/${id}/move`, { folder: 'x' }],
      ['POST', `/projects/${id}/restore`, { at: 'x' }],
      ['POST', `/projects/${id}/starter-part`, { partId: 'led' }],
      ['DELETE', `/projects/${id}`],
    ] as Array<[string, string, unknown?]>) {
      expect((await call(m, p, b, ben)).status, `${m} ${p}`).toBe(404);
      expect((await call(m, p, b, '')).status, `${m} ${p}`).toBe(401);
    }
    expect((await call('GET', '', undefined, ben)).data['projects']).toEqual([]);
  });

  it('refuse a save made from an older revision, so two tabs never overwrite each other', async () => {
    const id = await make('Two tabs');
    const a = (await call('GET', `/projects/${id}/file?name=@schematic`)).data;
    const first = await call('PUT', `/projects/${id}/file?name=@schematic&rev=${a.rev}`, a.text.replace(/\(paper "[^"]+"\)/, '(paper "A2")'));
    expect(first).toMatchObject({ status: 200, data: { rev: a.rev + 1 } });
    const second = await call('PUT', `/projects/${id}/file?name=@schematic&rev=${a.rev}`, a.text);
    expect(second.status).toBe(409);
    expect(second.data.error).toMatch(/another tab/);
    expect((await call('GET', `/projects/${id}/file?name=@schematic`)).data.text).toContain('(paper "A2")');
  });

  it('keep a history: one copy for saves close together, and restoring can itself be undone', async () => {
    const id = await make('History');
    const f = `/projects/${id}/file?name=@schematic`;
    const a = (await call('GET', f)).data;
    const paper = (n: string) => a.text.replace(/\(paper "[^"]+"\)/, `(paper "${n}")`);
    let rev = a.rev;
    const save = async (n: string, minutes: number) => ((clock += minutes * 60_000), (rev = (await call('PUT', `${f}&rev=${rev}`, paper(n))).data.rev));
    await save('A5', 1);
    await save('A2', 1);
    expect(await save('A1', 6)).toBe(a.rev + 3);
    const snaps = (await call('GET', `/projects/${id}/snapshots`)).data as never as Array<{ at: string; files: string[] }>;
    expect(snaps).toHaveLength(2);
    expect(snaps[0]!.files).toContain(`${a.base}.kicad_pcb`);
    clock += 1000;
    expect((await call('POST', `/projects/${id}/restore`, { at: snaps[1]!.at })).status).toBe(200);
    expect((await call('GET', f)).data.text).toBe(a.text);
    const after = (await call('GET', `/projects/${id}/snapshots`)).data as never as Array<{ at: string }>;
    clock += 1000;
    await call('POST', `/projects/${id}/restore`, { at: after[0]!.at });
    expect((await call('GET', f)).data.text).toBe(paper('A1'));
  });

  it('take only design files, by safe names, that are what they say', async () => {
    const id = await make('Files');
    const put = (name: string, text: string) => call('PUT', `/projects/${id}/file?name=${encodeURIComponent(name)}&rev=0`, text);
    expect((await put('power/supply.kicad_sch', '(kicad_sch (version 1))')).status).toBe(200);
    for (const bad of ['../other.kicad_sch', '/etc/x.kicad_sch', 'a//b.kicad_sch', 'a\\b.kicad_sch', 'page.html', 'x.kicad_sch.js', '']) expect((await put(bad, '(kicad_sch)')).status, bad).toBe(400);
    expect((await put('b.kicad_sch', '<script>')).status).toBe(400);
    expect((await put('b.kicad_sch', '(kicad_sch (cut off')).status).toBe(400);
    expect((await put('b.kicad_pro', '{"a":')).status).toBe(400);
    expect((await put('big.kicad_sch', `(kicad_sch ${' '.repeat(PCB_FILE_MAX)})`)).status).toBe(413);
  });

  it('start from a zip’s project file, under a name that is free', async () => {
    const pro = { base: 'my board', pro: '{}', name: 'my board', folder: '' };
    expect((await call('POST', '/import', pro)).data).toMatchObject({ name: 'my board', hasBoard: false });
    expect((await call('POST', '/import', pro)).data).toMatchObject({ name: 'my board (2)' });
    expect((await call('POST', '/import', { ...pro, base: '../x' })).status).toBe(400);
  });
});

describe('parts online', () => {
  it('the libraries are searched and read, by exact library names only', async () => {
    expect((await call('GET', '/library?kind=symbol&q=two%20bits')).data['entries']).toEqual([{ lib: 'Bits', name: 'Gate2', description: 'Two gates' }]);
    // A plural finds its singular too.
    expect(((await call('GET', '/library?kind=symbol&q=gates%20bits')).data['entries'] as unknown as Array<{ name: string }>).map((e) => e.name)).toContain('Gate2');
    expect((await call('GET', '/library/symbol?library=Bits&name=Gate2')).data.text).toMatch(/symbol "Gate2"/);
    expect((await call('GET', '/library/footprint?library=Bits&name=Pad')).data.text).toMatch(/footprint "Pad"/);
    expect((await call('GET', '/library/footprint?library=Bits&name=..%2F..%2Fsymbols%2FBits')).status).toBe(404);
    expect((await call('GET', '/library/symbol?library=..%2Fsymbols%2FBits&name=Gate')).status).toBe(404);
    expect((await call('GET', '/library?kind=symbol', undefined, '')).status).toBe(401);
  });

  it('a starter part brings its symbol and footprint into the project', async () => {
    const id = await make('Starter', '', 'blank');
    const part = (await call('POST', `/projects/${id}/starter-part`, { partId: 'led' })).data as never as { libId: string; footprint: string; generated: boolean };
    expect(part.generated).toBe(true);
    const fp = await call('GET', `/projects/${id}/footprint?id=${encodeURIComponent(part.footprint)}`);
    expect(fp.data.text).toMatch(/^\(footprint/);
    expect((await call('GET', `/projects/${id}/footprint?id=Bits:Pad`)).data.text).toMatch(/"Pad"/);
    expect((await call('GET', `/projects/${id}/footprint?id=No:Such`)).status).toBe(404);
  });

  it('keep the other person’s version in the history when someone chooses their own, however recent it is', async () => {
    const id = await make('Keep mine');
    const f = `/projects/${id}/file?name=@schematic`;
    const a = (await call('GET', f)).data;
    const paper = (n: string) => a.text.replace(/\(paper "[^"]+"\)/, `(paper "${n}")`);
    clock += 1000;
    const theirs = (await call('PUT', `${f}&rev=${a.rev}`, paper('A2'))).data.rev;
    clock += 1000;
    expect((await call('PUT', `${f}&rev=${theirs}&keep=1`, paper('A5'))).status).toBe(200);
    const snaps = (await call('GET', `/projects/${id}/snapshots`)).data as never as Array<{ at: string }>;
    clock += 1000;
    await call('POST', `/projects/${id}/restore`, { at: snaps[0]!.at });
    expect((await call('GET', f)).data.text).toBe(paper('A2'));
  });

  it('a template’s connections can be read from what the server keeps', async () => {
    const id = await make('Connections', '', 'temperature-monitor');
    const root = (await call('GET', `/projects/${id}/file?name=@schematic`)).data;
    const net = await schematicNetlist(root.name, root.base, async (f) => (await call('GET', `/projects/${id}/file?name=${encodeURIComponent(f)}`)).data.text);
    expect(net.components.length).toBeGreaterThan(3);
    expect(net.nets.find((n) => n.name === 'GND')!.nodes.length).toBeGreaterThan(2);
  });
});
