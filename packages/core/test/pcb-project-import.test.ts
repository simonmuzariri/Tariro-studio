import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { projectInFile } from '../src/index.js';

const zip = (files: Record<string, string>) => ({ name: 'x.zip', bytes: zipSync(Object.fromEntries(Object.entries(files).map(([n, t]) => [n, strToU8(t)]))) });

describe('a project file brought into an account', () => {
  it('takes the design files of the project in a zip, and nothing else', () => {
    const p = projectInFile(
      zip({
        'Lamp/Lamp.kicad_pro': '{"a":1}',
        'Lamp/Lamp.kicad_sch': '(kicad_sch)',
        'Lamp/sub/power.kicad_sch': '(kicad_sch)',
        'Lamp/tariro.pretty/led.kicad_mod': '(footprint)',
        'Lamp/fp-lib-table': '(fp_lib_table)',
        'Lamp/Lamp-backups/old.kicad_sch': 'old',
        'Lamp/notes.txt': 'x',
        '__MACOSX/Lamp/._Lamp.kicad_sch': 'x',
        'elsewhere.kicad_sch': '(kicad_sch)',
      }),
    );
    expect(p).toMatchObject({ name: 'Lamp', base: 'Lamp', pro: '{"a":1}' });
    expect(p.files.map(([n]) => n).sort()).toEqual(['Lamp.kicad_sch', 'fp-lib-table', 'sub/power.kicad_sch', 'tariro.pretty/led.kicad_mod']);
  });
  it('takes a board by itself, with a new project file', () => {
    const p = projectInFile({ name: 'My board.kicad_pcb', bytes: strToU8('(kicad_pcb)') });
    expect(p.base).toBe('My board');
    expect(JSON.parse(p.pro)).toBeTypeOf('object');
    expect(p.files).toEqual([['My board.kicad_pcb', '(kicad_pcb)']]);
  });
  it('says what is wrong with other files', () => {
    expect(() => projectInFile(zip({ 'readme.md': 'x' }))).toThrow(/no PCB project/);
    expect(() => projectInFile({ name: 'x.zip', bytes: strToU8('not a zip') })).toThrow(/could not be read/);
  });
});
