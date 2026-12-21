import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { designFromRequest } from '@tariro-studio/core';
import { KicadService, findKicad } from '../src/main/services/kicad.js';
import { PcbError, PcbProjectService, safeName, validateProjectFolder } from '../src/main/services/pcb-projects.js';

let userData: string;
let docs: string;
let svc: PcbProjectService;
const kicad = new KicadService({ editor: () => {} });

// Under the home folder: KiCad from Flathub can only see the home folder (not /tmp).
const scratch = join(homedir(), '.cache');
beforeEach(() => {
  mkdirSync(scratch, { recursive: true });
  userData = mkdtempSync(join(scratch, 'tariro-pcb-ud-'));
  docs = mkdtempSync(join(scratch, 'tariro-pcb-docs-'));
  svc = new PcbProjectService(docs, userData, kicad, { changed: () => {}, log: () => {} });
});
afterEach(() => {
  svc.close();
  rmSync(userData, { recursive: true, force: true });
  rmSync(docs, { recursive: true, force: true });
});

describe('PCB projects', () => {
  it('makes names safe and refuses empty ones', () => {
    expect(safeName('My board: v2/final')).toBe('My board- v2-final');
    expect(() => safeName('../..')).toThrow(PcbError);
    expect(() => safeName('   ')).toThrow(PcbError);
  });

  it('creates projects from templates into folders and lists them', () => {
    svc.createFolder('Robots');
    const { project } = svc.create('Blinky', 'Robots', 'led-indicator');
    expect(project.id).toBe('Robots/Blinky');
    expect(project.hasSchematic && project.hasBoard).toBe(true);
    const list = svc.list();
    expect(list.folders).toEqual(['Robots']);
    expect(list.projects.map((p) => p.id)).toEqual(['Robots/Blinky']);
    expect(svc.recent().map((p) => p.id)).toEqual(['Robots/Blinky']);
    expect(() => svc.create('Blinky', 'Robots', 'blank')).toThrow(/already exists/);
    // The first project reads the component libraries from disk, which is slow on a busy machine.
  }, 60_000);

  it('refuses ids that leave the projects folder', () => {
    for (const id of ['../x', '/etc', 'a/b/c', '..', 'ext:99']) expect(() => svc.resolve(id), id).toThrow(PcbError);
  });

  it('moves projects between folders', () => {
    svc.create('Board', '', 'blank');
    svc.createFolder('Archive');
    const moved = svc.move('Board', 'Archive');
    expect(moved.id).toBe('Archive/Board');
    expect(existsSync(join(svc.root, 'Board'))).toBe(false);
  });

  it('imports a KiCad project by copying it, skipping links', () => {
    const src = mkdtempSync(join(tmpdir(), 'tariro-kicad-src-'));
    try {
      writeFileSync(join(src, 'thing.kicad_pro'), '{}');
      writeFileSync(join(src, 'thing.kicad_sch'), '(kicad_sch (version 20231120))');
      symlinkSync('/etc/passwd', join(src, 'leak'));
      const p = svc.importProject(join(src, 'thing.kicad_pro'), '');
      expect(p.name).toBe('thing');
      expect(existsSync(join(p.path, 'leak'))).toBe(false);
      expect(existsSync(join(p.path, 'thing.kicad_sch'))).toBe(true);
    } finally {
      rmSync(src, { recursive: true, force: true });
    }
  });

  it('validates folders before import', () => {
    const src = mkdtempSync(join(tmpdir(), 'tariro-kicad-bad-'));
    try {
      writeFileSync(join(src, 'a.kicad_pro'), 'not json');
      expect(() => validateProjectFolder(src)).toThrow(/damaged/);
      writeFileSync(join(src, 'a.kicad_pro'), '{}');
      writeFileSync(join(src, 'a.kicad_pcb'), 'EESchema legacy');
      expect(() => validateProjectFolder(src)).toThrow(/not a PCB project file/);
      rmSync(join(src, 'a.kicad_pcb'));
      writeFileSync(join(src, 'b.kicad_pro'), '{}');
      expect(() => validateProjectFolder(src)).toThrow(/more than one/);
    } finally {
      rmSync(src, { recursive: true, force: true });
    }
  });

  it('opens projects elsewhere without copying, and removing only forgets them', () => {
    const src = mkdtempSync(join(tmpdir(), 'tariro-kicad-ext-'));
    try {
      writeFileSync(join(src, 'ext.kicad_pro'), '{}');
      const p = svc.openExternal(join(src, 'ext.kicad_pro'));
      expect(p.id).toBe('ext:0');
      expect(p.external).toBe(true);
      expect(svc.folderForTrash(p.id)).toBe('');
      expect(existsSync(join(src, 'ext.kicad_pro'))).toBe(true);
      expect(() => svc.resolve('ext:0')).toThrow();
    } finally {
      rmSync(src, { recursive: true, force: true });
    }
  });

  it('keeps snapshots of changed files and restores them', () => {
    const { project } = svc.create('Snap', '', 'led-indicator');
    const r = svc.resolve(project.id);
    const original = readFileSync(r.sch, 'utf8');
    svc.snapshot(r); // identical: no new snapshot
    expect(svc.snapshots(project.id)).toHaveLength(1);
    writeFileSync(r.sch, original.replace('LED indicator', 'Changed'));
    svc.snapshot(r);
    const snaps = svc.snapshots(project.id);
    expect(snaps).toHaveLength(2);
    svc.restore(project.id, snaps[1]!.at);
    expect(readFileSync(r.sch, 'utf8')).toBe(original);
    expect(() => svc.restore(project.id, '../../x')).toThrow();
  });

  it('zips the project for KiCad elsewhere, without fabrication outputs', () => {
    const { project } = svc.create('Zip me', '', 'blank');
    mkdirSync(join(project.path, 'fabrication'));
    writeFileSync(join(project.path, 'fabrication', 'x.gbr'), 'G04*');
    const z = svc.projectZip(project.id);
    expect(z.name).toBe('Zip-me.zip');
    expect(z.bytes.byteLength).toBeGreaterThan(100);
  });
});

// ── with KiCad installed: the real engine on generated projects ──
const installed = findKicad();
describe.skipIf(!installed || installed.major < 8)('with KiCad', () => {
  it(
    'a generated assistant design passes ERC, shows only unrouted connections in DRC, and exports fabrication files',
    async () => {
      const proposal = designFromRequest('Design a PCB for an ESP32-based temperature monitoring system with an OLED display and temperature sensor')!;
      const { project } = svc.createFromDesign(proposal.design, '');

      const erc = await svc.check(project.id, 'erc');
      expect(erc.violations.filter((v) => v.severity === 'error'), JSON.stringify(erc.violations, null, 1)).toEqual([]);

      const drc = await svc.check(project.id, 'drc');
      const blocking = drc.violations.filter((v) => v.severity === 'error' && v.type !== 'unconnected_items');
      expect(blocking, JSON.stringify(blocking, null, 1)).toEqual([]);
      expect(drc.unconnected).toBeGreaterThan(0); // tracks are left to route
      expect(drc.parity).toBe(0); // the board matches the schematic

      const { netlist, review } = await svc.netlist(project.id);
      expect(netlist.components.map((c) => c.ref)).toEqual(expect.arrayContaining(['U1', 'U2', 'DS1', 'R1']));
      expect(review.filter((f) => f.severity === 'error')).toEqual([]);

      const svgs = await svc.preview(project.id, 'schematic');
      expect(svgs[0]).toContain('<svg');
      expect((await svc.preview(project.id, 'board-front'))[0]).toContain('<svg');

      const fab = await svc.exportFiles(project.id, 'fabrication');
      expect(fab.files.some((f) => f.endsWith('-gerbers.zip'))).toBe(true);
      const gerbers = readdirSync(join(project.path, 'fabrication', 'gerbers'));
      expect(gerbers.some((f) => /Edge_Cuts/.test(f))).toBe(true);
      expect(gerbers.some((f) => /\.drl$/.test(f))).toBe(true);
      const bom = readdirSync(join(project.path, 'fabrication')).find((f) => f.endsWith('-bom.csv'))!;
      expect(readFileSync(join(project.path, 'fabrication', bom), 'utf8')).toContain('DS18B20');

    },
    1_200_000,
  );

  it(
    'the 3D model comes with the drawings the board is painted from, and the board itself',
    async () => {
      const { project } = svc.create('LED board', '', 'led-indicator');
      const model = await svc.model3d(project.id);
      expect(new TextDecoder().decode(model.glb.slice(0, 4))).toBe('glTF');
      // Copper, mask and silkscreen on both sides, each a drawing of the board's area.
      for (const layer of ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask', 'F.SilkS', 'B.SilkS']) expect(model.layers[layer], layer).toMatch(/<svg[\s\S]*viewBox=/);
      expect(model.layers['F.Cu']).toContain('<path');
      expect(model.board).toContain('(kicad_pcb');
    },
    600_000,
  );
});
