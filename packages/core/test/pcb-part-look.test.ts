import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { designFromRequest, footprintFromFile, generateKicadProject, pcbLayout, LIBRARY_PARTS, LibraryIndex, PART_GROUPS, PCB_CATALOGUE, STARTER_PARTS, ohmsOf, partLook, pickerParts, pictureFootprint, resistorBandColours, threeFigureCode, type LibraryFolder } from '../src/index.js';

describe('what a part looks like', () => {
  it('reads the body and pins from the footprint name', () => {
    const dip = partLook('Package_DIP:DIP-8_W7.62mm', { value: 'NE555P' })!;
    expect(dip.kind).toBe('dip');
    expect(dip.pads).toHaveLength(8);
    expect(dip.pads.map((p) => [p.x, Math.round(p.y * 100) / 100])).toEqual([[0, 0], [0, 2.54], [0, 5.08], [0, 7.62], [7.62, 7.62], [7.62, 5.08], [7.62, 2.54], [7.62, 0]]);
    expect(dip.marking).toBe('NE555P');
    expect(partLook('Package_SO:SOIC-16_3.9x9.9mm_P1.27mm')).toMatchObject({ kind: 'gullwing', body: { x0: -1.95, y0: -4.95 } });
    expect(partLook('Resistor_SMD:R_0805_2012Metric')).toMatchObject({ kind: 'chip', tone: 'r' });
    expect(partLook('LED_THT:LED_D5.0mm', { value: 'Green LED' })).toMatchObject({ kind: 'led', tone: 'green' });
    expect(partLook('Connector_PinHeader_2.54mm:PinHeader_2x05_P2.54mm_Vertical')!.pads).toHaveLength(10);
  });
  it('gives nothing to parts with no body', () => {
    expect(partLook('MountingHole:MountingHole_3.2mm_M3')).toBeNull();
    expect(partLook('TestPoint:TestPoint_Pad_D1.5mm')).toBeNull();
    expect(partLook('Some:Unknown_Thing')).toBeNull();
  });
  it('follows the real pads and outline on a board', () => {
    const pads = [{ number: '1', x: 10, y: 5, w: 2, h: 2, hole: true }, { number: '2', x: 10, y: 15.16, w: 2, h: 2, hole: true }];
    expect(partLook('X:Strange', { pads, body: { x0: 8, y0: 4, x1: 12, y1: 16 } })).toMatchObject({ kind: 'block', body: { x0: 8, y1: 16 }, pads });
  });
  it('works out bands and printed codes', () => {
    expect(ohmsOf('4k7')).toBe(4700);
    expect(ohmsOf('220R')).toBe(220);
    expect(ohmsOf('1M')).toBe(1e6);
    expect(ohmsOf('LED')).toBeUndefined();
    const brown = resistorBandColours('10k')[0];
    expect(resistorBandColours('100')).toEqual([brown, resistorBandColours('10k')[1], brown, '#c9a24a']);
    expect(threeFigureCode('100n', 'c')).toBe('104');
    expect(threeFigureCode('10k', 'r')).toBe('103');
  });
  it('pictures a library symbol by its own footprint, or the package its description names', () => {
    expect(pictureFootprint({ lib: 'Timer', name: 'NE555D', description: 'Precision Timers, 555 compatible, SOIC-8' })).toMatch(/SOIC-8/);
    expect(pictureFootprint({ lib: 'Device', name: 'R_Small', description: 'Resistor' })).toMatch(/R_Axial/);
    expect(pictureFootprint({ lib: 'Connector', name: 'Conn_01x06_Socket', description: '' })).toMatch(/PinSocket_1x06/);
  });
});

describe('the part picker', () => {
  it('has every starter part that goes on a schematic, and a look for every part', () => {
    expect(STARTER_PARTS.map((p) => p.starter).sort()).toEqual(PCB_CATALOGUE.filter((p) => !p.mechanical).map((p) => p.id).sort());
    for (const p of pickerParts(true)) {
      expect(PART_GROUPS).toContain(p.group);
      const look = partLook(p.footprint, { value: p.value });
      expect(look, p.name).not.toBeNull();
      expect(look!.kind, p.name).not.toBe('block');
    }
    expect(new Set(pickerParts(true).map((p) => p.id)).size).toBe(pickerParts(true).length);
  });

  const root = join(homedir(), '.local/share/flatpak/runtime');
  const find = (what: string, sub: string) => {
    const base = join(root, `org.kicad.KiCad.Library.${what}/x86_64/stable`);
    const hash = existsSync(base) ? readdirSync(base)[0] : undefined;
    return hash ? join(base, hash, 'files', sub) : '';
  };
  const symbols = find('Symbols', 'symbols');
  const footprints = find('Footprints', 'footprints');
  it.runIf(existsSync(symbols) && existsSync(footprints))('names symbols and footprints the libraries have', () => {
    for (const p of LIBRARY_PARTS) {
      const [l, n] = p.symbol!.split(':') as [string, string];
      expect(readFileSync(join(symbols, `${l}.kicad_sym`), 'utf8').includes(`(symbol "${n}"`), p.symbol).toBe(true);
      const [fl, fn] = p.footprint.split(':') as [string, string];
      expect(existsSync(join(footprints, `${fl}.pretty`, `${fn}.kicad_mod`)), p.footprint).toBe(true);
    }
  });
});

describe('library search', () => {
  const text = `(kicad_symbol_lib
\t(symbol "LM358_Extra"
\t\t(property "Description" "Low-Power, Dual Operational Amplifiers, DIP-8")
\t)
\t(symbol "LM358"
\t\t(property "Footprint" "Package_DIP:DIP-8_W7.62mm")
\t\t(property "Description" "Low-Power, Dual Operational Amplifiers, DIP-8")
\t\t(property "ki_keywords" "dual opamp")
\t)
\t(symbol "C_Polarized"
\t\t(property "Description" "Polarized capacitor")
\t)
)`;
  const folder: LibraryFolder = { list: () => ['Parts.kicad_sym'], read: () => text, readLater: () => Promise.resolve(text) };
  const names = async (q: string) => (await new LibraryIndex(folder, null).search('symbol', '', q)).entries.map((e) => e.name);
  it('puts the closest name first and knows other words for things', async () => {
    expect(await names('lm358')).toEqual(['LM358', 'LM358_Extra']);
    expect(await names('op-amp')).toContain('LM358_Extra');
    expect(await names('caps')).toEqual(['C_Polarized']);
    expect(await names('banana')).toEqual([]);
  });
  it('tells which footprint a symbol names, and keeps its keywords to itself', async () => {
    const [first] = (await new LibraryIndex(folder, null).search('symbol', '', 'lm358')).entries;
    expect(first).toEqual({ lib: 'Parts', name: 'LM358', description: 'Low-Power, Dual Operational Amplifiers, DIP-8', footprint: 'Package_DIP:DIP-8_W7.62mm' });
  });
});

describe('footprints Tariro drew itself', () => {
  it('look like the standard ones they stand for', () => {
    expect(partLook('tariro:led', { value: 'LED' })?.kind).toBe('led');
    expect(partLook('tariro:mounting-hole', { value: 'MountingHole' })).toBeNull();
  });
});

describe('a starter board leaves room for whole modules', () => {
  it('keeps the display clear of the board beside it', () => {
    const { design } = designFromRequest('ESP32 temperature monitor with an OLED display')!;
    // The display plugs into a plain four-pin header, as in the component libraries.
    const header = `(footprint "PinHeader_1x04_P2.54mm_Vertical" (layer "F.Cu") (property "Reference" "REF**" (at 0 0) (layer "F.SilkS")) ${[1, 2, 3, 4].map((n) => `(pad "${n}" thru_hole circle (at 0 ${(n - 1) * 2.54}) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask"))`).join(' ')})`;
    const { files } = generateKicadProject(design, { symbol: () => undefined, footprint: (_lib, name) => (name.startsWith('PinHeader_1x04') ? footprintFromFile(header) : undefined) });
    const view = pcbLayout.buildBoardView(pcbLayout.parseBoard(Object.entries(files).find(([n]) => n.endsWith('.kicad_pcb'))![1]));
    const at = (ref: string) => view.footprints.find((f) => f.ref.startsWith(ref))!;
    const [esp, oled] = [at('U'), at('DS')];
    expect(oled.lib).toBe('Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical');
    const screen = partLook(oled.lib, { value: 'SSD1306 OLED' })!.body;
    const [left, right, top] = [oled.at.x + screen.x0, oled.at.x + screen.x1, oled.at.y + screen.y0];
    expect(left >= esp.box.x1 || right <= esp.box.x0 || top >= esp.box.y1).toBe(true);
  });
});
