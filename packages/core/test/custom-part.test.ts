import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import {
  analyseLayout,
  bumpVersion,
  CircuitLayoutSchema,
  CircuitSimulator,
  compareVersions,
  CustomPartSchema,
  fixtureFootprint,
  fixturePinName,
  fixturePins,
  getBoard,
  libraryFile,
  measure,
  newCustomPart,
  newShape,
  nextVersion,
  parseCustomPart,
  partFromTemplate,
  partProblems,
  PART_TEMPLATES,
  publishManifest,
  publishStep,
  readPartsFile,
  decodeProject,
  dissolveGroup,
  encodeProject,
  groupPath,
  groupShapeIds,
  legPositions,
  CAR_MOUNTS,
  makeGroup,
  occupiedHoles,
  plugHoles,
  topGroupOf,
  PROJECT_FORMAT_VERSION,
  migrateProject,
  newProject,
  type CircuitLayout,
  type CustomPart,
} from '../src/index.js';

const fixed = () => 0.5;

describe('Part Creator: a part as data', () => {
  it('every template makes a valid part with no errors', () => {
    for (const key of Object.keys(PART_TEMPLATES)) {
      const p = partFromTemplate(key, fixed);
      expect(CustomPartSchema.safeParse(p).success, key).toBe(true);
      expect(partProblems(p).filter((x) => x.severity === 'error'), key).toEqual([]);
      expect(p.dimensions.every((d) => d > 0)).toBe(true);
    }
  });

  it('measures the box around its shapes, turned and scaled', () => {
    const box = newShape('box', 's1', { size: [40, 10, 20], position: [0, 5, 0] });
    expect(measure({ shapes: [box] })).toEqual([40, 10, 20]);
    expect(measure({ shapes: [{ ...box, rotation: [0, 90, 0] }] })).toEqual([20, 10, 40]);
    expect(measure({ shapes: [{ ...box, scale: [2, 1, 1] }] })).toEqual([80, 10, 20]);
    const two = [box, { ...box, id: 's2', position: [50, 5, 0] as [number, number, number] }];
    expect(measure({ shapes: two })[0]).toBe(90);
  });

  it('saves and reads back without losing anything (JSON round trip)', () => {
    const p = partFromTemplate('sensor-housing', fixed);
    const r = parseCustomPart(JSON.stringify(p));
    expect(r.ok && r.part).toEqual(p);
  });

  it('refuses a file that is not a part, a broken one, and one from a newer app', () => {
    expect(parseCustomPart('not json').ok).toBe(false);
    expect(parseCustomPart({ hello: 1 }).ok).toBe(false);
    const p = partFromTemplate('blank', fixed);
    const newer = parseCustomPart({ ...p, schemaVersion: 99 });
    expect(newer.ok === false && newer.message).toMatch(/newer Tariro Studio/);
    const broken = parseCustomPart({ ...p, shapes: [] });
    expect(broken.ok).toBe(false);
  });

  it('a behaviour must be wired to pins the part has, one job per pin', () => {
    const p = partFromTemplate('sensor-housing', fixed);
    expect(partProblems({ ...p, behaviour: { model: 'digital-sensor', vcc: 'VCC', gnd: 'GND', out: 'NOPE' } })[0]!.message).toMatch(/OUT pin/);
    expect(partProblems({ ...p, behaviour: { model: 'digital-sensor', vcc: 'VCC', gnd: 'VCC', out: 'OUT' } }).some((x) => /two jobs/.test(x.message))).toBe(true);
    expect(parseCustomPart({ ...p, behaviour: { model: 'light', anode: 'X', cathode: 'GND', colour: 'red' } }).ok).toBe(false);
  });

  it('reads one part or a library file of several, and reports the bad entries', () => {
    const a = partFromTemplate('wheel', fixed);
    const b = partFromTemplate('bracket', () => 0.25);
    const { parts, problems } = readPartsFile(libraryFile([a, b, { format: 'nope' } as unknown as CustomPart]));
    expect(parts.map((x) => x.id)).toEqual([a.id, b.id]);
    expect(problems).toHaveLength(1);
    expect(readPartsFile(JSON.stringify(a)).parts).toHaveLength(1);
  });
});

describe('Part Creator: versions and the publishing workflow', () => {
  it('versions go up and compare', () => {
    expect(bumpVersion('1.2.3', 'patch')).toBe('1.2.4');
    expect(bumpVersion('1.2.3', 'minor')).toBe('1.3.0');
    expect(bumpVersion('1.2.3', 'major')).toBe('2.0.0');
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
  });

  it('submit → approve by a reviewer; a new version is private again', () => {
    const p = partFromTemplate('motor-mount', fixed);
    const sent = publishStep(p, 'submit', { at: 't1' });
    expect(sent.publish).toMatchObject({ state: 'submitted', version: '1.0.0', submittedAt: 't1' });
    expect(() => publishStep(sent, 'approve')).toThrow(/reviewer/);
    const ok = publishStep(sent, 'approve', { reviewer: 'mod', at: 't2' });
    expect(ok.publish).toMatchObject({ state: 'approved', reviewer: 'mod', reviewedAt: 't2' });
    expect(() => publishStep(ok, 'submit')).toThrow();
    const next = nextVersion(ok);
    expect(next.version).toBe('1.1.0');
    expect(next.publish?.state).toBe('private');
  });

  it('a rejected part can be fixed and sent again; a part with errors cannot be sent', () => {
    const p = partFromTemplate('enclosure', fixed);
    const no = publishStep(publishStep(p, 'submit'), 'reject', { reviewer: 'mod', notes: 'Add mounting holes' });
    expect(no.publish).toMatchObject({ state: 'rejected', notes: 'Add mounting holes' });
    expect(publishStep(no, 'submit').publish?.state).toBe('submitted');
    expect(() => publishStep({ ...p, behaviour: { model: 'sound', pos: 'X', neg: 'Y' } }, 'submit')).toThrow(/problems/);
  });

  it('the manifest a shared library would list: no geometry, a stable checksum', () => {
    const p = partFromTemplate('sensor-housing', fixed);
    const m = publishManifest(p);
    expect(m).toMatchObject({ id: p.id, version: '1.0.0', pins: 3, behaviour: 'digital-sensor' });
    expect(publishManifest(p).checksum).toBe(m.checksum);
    expect(publishManifest({ ...p, name: 'Other' }).checksum).not.toBe(m.checksum);
  });
});

describe('Part Creator: a custom part on the bench, in the simulator', () => {
  const uno = getBoard('arduino-uno');
  const bench = (def: CustomPart, wires: CircuitLayout['wires']): CircuitLayout => ({
    version: 1,
    board: true,
    parts: [],
    wires,
    fixtures: [{ id: 'cp-1', kind: 'custom', part: def.id, x: 120, z: 120, turn: 0 }],
    customParts: [def],
  });
  const W = (id: string, from: string, to: string) => ({ id, from, to, colour: '#1e88e5' });

  it('projects with custom parts pass the project schema; projects without them are unchanged', () => {
    const def = partFromTemplate('sensor-housing', fixed);
    expect(CircuitLayoutSchema.safeParse(bench(def, [W('w1', 'fx:cp-1:VCC', 'pin:5V')])).success).toBe(true);
    expect(CircuitLayoutSchema.safeParse({ version: 1, parts: [], wires: [] }).success).toBe(true);
  });

  it('a custom digital sensor: its OUT reads HIGH, and LOW while it detects', async () => {
    const def = partFromTemplate('sensor-housing', fixed);
    const layout = bench(def, [W('w1', 'fx:cp-1:VCC', 'pin:5V'), W('w2', 'fx:cp-1:GND', 'pin:GND'), W('w3', 'fx:cp-1:OUT', 'pin:7')]);
    expect(fixturePins(layout, layout.fixtures![0]!)).toEqual(['VCC', 'GND', 'OUT']);
    expect(fixturePinName(layout, layout.fixtures![0]!, 'OUT')).toBe('OUT');
    expect(fixtureFootprint(layout, layout.fixtures![0]!)).toEqual({ w: def.dimensions[0], d: def.dimensions[2] });
    const a = analyseLayout(layout, uno);
    expect(a.circuit.parts.find((p) => p.id === 'cp-1')).toMatchObject({ kind: 'ir-obstacle', label: def.name });
    const sim = new CircuitSimulator(a.circuit, uno);
    expect(await sim.digitalRead(7, false)).toBe(true);
    sim.setInput('cp-1', 0); // something in front of it
    expect(await sim.digitalRead(7, false)).toBe(false);
  });

  it('a custom light lights from a pin, and a custom analog sensor gives a voltage', async () => {
    const light = { ...newCustomPart('Lamp', 'actuator', [newShape('sphere', 'bulb')], fixed), pins: [
      { id: 'A', name: '+', role: 'power' as const, position: [0, 0, 0] as [number, number, number] },
      { id: 'K', name: '−', role: 'ground' as const, position: [2, 0, 0] as [number, number, number] },
    ], behaviour: { model: 'light' as const, anode: 'A', cathode: 'K', colour: 'green' as const, shape: 'bulb' } };
    expect(parseCustomPart(light).ok).toBe(true);
    // Through the board's own pin (the LED model limits the current the way a pin's output does).
    const layout = bench(light, [W('w1', 'fx:cp-1:A', 'pin:13'), W('w2', 'fx:cp-1:K', 'pin:GND')]);
    const sim = new CircuitSimulator(analyseLayout(layout, uno).circuit, uno);
    await sim.digitalWrite(13, true);
    expect(sim.getState().parts['cp-1']!.level).toBeGreaterThan(0);
    await sim.digitalWrite(13, false);
    expect(sim.getState().parts['cp-1']!.level).toBe(0);

    const knob = { ...newCustomPart('Slider', 'sensor', undefined, fixed), pins: ['V', 'G', 'O'].map((id, i) => ({ id, name: id, role: 'signal' as const, position: [i, 0, 0] as [number, number, number] })), behaviour: { model: 'analog-sensor' as const, vcc: 'V', gnd: 'G', out: 'O' } };
    const l2 = bench(knob, [W('w1', 'fx:cp-1:V', 'pin:5V'), W('w2', 'fx:cp-1:G', 'pin:GND'), W('w3', 'fx:cp-1:O', 'pin:A0')]);
    const s2 = new CircuitSimulator(analyseLayout(l2, uno).circuit, uno);
    s2.setInput('cp-1', 0.25);
    const low = await s2.analogRead(0);
    s2.setInput('cp-1', 0.75);
    expect(await s2.analogRead(0)).toBeGreaterThan(low + 300);
  });

  it('a part with no electronics adds nothing; a part missing from the project is reported, not a crash', () => {
    const plain = partFromTemplate('bracket', fixed);
    expect(analyseLayout(bench(plain, []), uno).circuit.parts.filter((p) => p.id === 'cp-1')).toEqual([]);
    const gone = { ...bench(plain, []), customParts: [] };
    expect(analyseLayout(gone, uno).problems.some((p) => /Part Creator/.test(p.message))).toBe(true);
  });
});

describe('Part Creator: projects that use custom parts', () => {
  it('a project with a custom part on the bench saves to a .tsp and opens again unchanged', () => {
    const def = partFromTemplate('wheel', fixed);
    const project = {
      ...newProject({ board: 'arduino-uno', workspace: {}, appVersion: '0.1.0' }),
      circuit: { version: 1 as const, parts: [], wires: [{ id: 'w1', from: 'fx:part-1:P', to: 'pin:9', colour: '#e53935' }], fixtures: [{ id: 'part-1', kind: 'custom' as const, part: def.id, x: -150, z: 150, turn: 0 }], customParts: [def] },
    };
    const back = decodeProject(encodeProject(project)).project;
    expect(back.circuit).toEqual(project.circuit);
  });

  it('projects from before custom parts still open (no customParts, kits as they were)', () => {
    const old = { ...newProject({ board: 'arduino-uno', workspace: {}, appVersion: '0.0.9' }), circuit: { version: 1, parts: [], wires: [{ id: 'w', from: 'fx:pca-1:GND', to: 'pin:GND', colour: '#212121' }], fixtures: [{ id: 'pca-1', kind: 'pca9685', x: 0, z: 0, turn: 0 }] } };
    expect(migrateProject(JSON.parse(JSON.stringify(old))).circuit?.fixtures?.[0]?.kind).toBe('pca9685');
  });
});

describe('Part Creator: older apps and projects with custom parts', () => {
  const json = (bytes: Uint8Array) => JSON.parse(strFromU8(unzipSync(bytes)['project.json']!)) as { formatVersion: number };
  const withPart = () => {
    const def = partFromTemplate('bracket', fixed);
    return { ...newProject({ board: 'arduino-uno', workspace: {}, appVersion: '0.1.0' }), circuit: { version: 1 as const, parts: [], wires: [], fixtures: [{ id: 'part-1', kind: 'custom' as const, part: def.id, x: 0, z: 0, turn: 0 }], customParts: [def] } };
  };

  it('a project with custom parts is written as format 2; every other project stays format 1', () => {
    expect(json(encodeProject(withPart())).formatVersion).toBe(2);
    expect(json(encodeProject(newProject({ board: 'arduino-uno', workspace: {}, appVersion: '0.1.0' }))).formatVersion).toBe(1);
    // In memory it is still version 1, and it opens again.
    expect(decodeProject(encodeProject(withPart())).project.formatVersion).toBe(PROJECT_FORMAT_VERSION);
  });

  it('an app that reads only format 1 is told the project is newer, not damaged', () => {
    // What the app before custom parts checked first (its PROJECT_FORMAT_VERSION was 1).
    const raw = json(encodeProject(withPart()));
    expect(raw.formatVersion > 1).toBe(true);
  });

  it('a file from an even newer app is refused with the newer-version message', () => {
    const p = withPart();
    const bytes = zipSync({ 'project.json': strToU8(JSON.stringify({ ...p, formatVersion: 3 })) });
    expect(() => decodeProject(bytes)).toThrow(/newer version/);
  });
});

describe('Part Creator: nested groups', () => {
  const base = () => {
    const p = partFromTemplate('blank', fixed);
    return { ...p, shapes: ['a', 'b', 'c', 'd'].map((id, i) => ({ ...newShape('box', id), position: [i * 40, 5, 0] as [number, number, number] })) };
  };

  it('a group of groups: grouping a whole group nests it, and clicking a shape picks the outermost group', () => {
    let p = makeGroup(base(), ['a', 'b'], 'g1', 'Wheels');
    p = makeGroup(p, ['a', 'b', 'c'], 'g2', 'Axle');
    expect(p.groups).toEqual([{ id: 'g1', name: 'Wheels', parent: 'g2' }, { id: 'g2', name: 'Axle' }]);
    expect(p.shapes.find((s) => s.id === 'c')?.group).toBe('g2');
    expect(groupPath(p, 'g1')).toEqual(['g2', 'g1']);
    expect(topGroupOf(p, 'a')).toBe('g2');
    expect(groupShapeIds(p, 'g2').sort()).toEqual(['a', 'b', 'c']);
    expect(partProblems(p).filter((x) => x.severity === 'error')).toEqual([]);
  });

  it('ungrouping takes one level off; the group inside stays whole', () => {
    let p = makeGroup(makeGroup(base(), ['a', 'b'], 'g1', 'Inner'), ['a', 'b', 'c'], 'g2', 'Outer');
    p = dissolveGroup(p, 'g2');
    expect(p.groups).toEqual([{ id: 'g1', name: 'Inner' }]);
    expect(p.shapes.find((s) => s.id === 'c')?.group).toBeUndefined();
    expect(topGroupOf(p, 'a')).toBe('g1');
  });

  it('a group inside itself, or a missing parent, is an error', () => {
    const p = { ...base(), groups: [{ id: 'g1', name: 'A', parent: 'g2' }, { id: 'g2', name: 'B', parent: 'g1' }] };
    expect(partProblems(p).some((x) => /circle/.test(x.message))).toBe(true);
    expect(partProblems({ ...base(), groups: [{ id: 'g1', name: 'A', parent: 'nope' }] }).some((x) => /does not exist/.test(x.message))).toBe(true);
  });
});

describe('Part Creator: breadboard legs, fastening, active-high sensors', () => {
  const uno = getBoard('arduino-uno');
  const W = (id: string, from: string, to: string) => ({ id, from, to, colour: '#1e88e5' });
  const led = () => {
    const p = newCustomPart('Indicator', 'actuator', [newShape('sphere', 'bulb')], fixed);
    const legs = legPositions(2);
    return { ...p, pins: [{ id: 'A', name: '+', role: 'power' as const, position: legs[0]! }, { id: 'K', name: '−', role: 'ground' as const, position: legs[1]! }], plug: { pins: ['A', 'K'] }, behaviour: { model: 'light' as const, anode: 'A', cathode: 'K', colour: 'red' as const } };
  };

  it('legs sit 2.54 mm apart, centred', () => {
    expect(legPositions(3)).toEqual([[-2.54, 0, 0], [0, 0, 0], [2.54, 0, 0]]);
  });

  it('a part pushed into the breadboard is connected through the holes its legs are in', async () => {
    const def = led();
    expect(parseCustomPart(def).ok).toBe(true);
    const holes = plugHoles(def, 'bb:e10', 30)!;
    expect(holes).toEqual(['bb:e10', 'bb:e11']);
    expect(plugHoles(def, 'bb:e30', 30)).toBeUndefined(); // the second leg would hang off
    // Wires to the same strips (column 10 and 11, rows a–e), not to the part.
    const layout: CircuitLayout = { version: 1, board: true, breadboard: true, parts: [], wires: [W('w1', 'pin:13', 'bb:a10'), W('w2', 'pin:GND', 'bb:a11')], fixtures: [{ id: 'part-1', kind: 'custom', part: def.id, x: 0, z: 0, turn: 0, holes }], customParts: [def] };
    expect(CircuitLayoutSchema.safeParse(layout).success).toBe(true);
    expect(occupiedHoles(layout).has('bb:e11')).toBe(true);
    const sim = new CircuitSimulator(analyseLayout(layout, uno).circuit, uno);
    await sim.digitalWrite(13, true);
    expect(sim.getState().parts['part-1']!.level).toBeGreaterThan(0);
  });

  it('a chip-like part straddles the centre channel: half its legs in row e, the rest back along row f', async () => {
    const p = newCustomPart('Two-sided LED', 'actuator', [newShape('box', 'body')], fixed);
    const legs = legPositions(4, true);
    expect(legs).toEqual([[-1.27, 0, -3.81], [1.27, 0, -3.81], [1.27, 0, 3.81], [-1.27, 0, 3.81]]);
    const def = { ...p, pins: ['A', 'X', 'Y', 'K'].map((id, i) => ({ id, name: id, role: 'signal' as const, position: legs[i]! })), plug: { pins: ['A', 'X', 'Y', 'K'], straddle: true }, behaviour: { model: 'light' as const, anode: 'A', cathode: 'K', colour: 'green' as const } };
    expect(parseCustomPart(def).ok).toBe(true);
    const holes = plugHoles(def, 'bb:c10', 30)!;
    expect(holes).toEqual(['bb:e10', 'bb:e11', 'bb:f11', 'bb:f10']);
    expect(plugHoles(def, 'bb:e30', 30)).toBeUndefined();
    expect(partProblems({ ...def, plug: { pins: ['A', 'X', 'Y'], straddle: true } }).some((x) => /even number/.test(x.message))).toBe(true);
    // A on e10 and K on f10 are on different sides of the channel: wired to a10 (pin 13) and j10 (GND) it lights.
    const layout: CircuitLayout = { version: 1, board: true, breadboard: true, parts: [], wires: [W('w1', 'pin:13', 'bb:a10'), W('w2', 'pin:GND', 'bb:j10')], fixtures: [{ id: 'part-1', kind: 'custom', part: def.id, x: 0, z: 0, turn: 0, holes }], customParts: [def] };
    const sim = new CircuitSimulator(analyseLayout(layout, uno).circuit, uno);
    await sim.digitalWrite(13, true);
    expect(sim.getState().parts['part-1']!.level).toBeGreaterThan(0);
  });

  it('the robot car has attachment points a part can be fastened to', () => {
    expect(CAR_MOUNTS.map((m) => m.id)).toEqual(['deck-front', 'deck-rear', 'bumper', 'left', 'right']);
    const def = partFromTemplate('sensor-housing', fixed);
    const layout: CircuitLayout = { version: 1, parts: [{ id: 'car-1', kind: 'chassis', row: 0, col: 1, rotation: 0 }], wires: [], fixtures: [{ id: 'part-1', kind: 'custom', part: def.id, x: 0, z: 0, turn: 0, attachedTo: { fixture: 'car-1', mount: 'bumper', own: 'hole-1' } }], customParts: [def] };
    expect(CircuitLayoutSchema.safeParse(layout).success).toBe(true);
  });

  it('a resistor in a hole a part already uses is reported', () => {
    const def = led();
    const layout: CircuitLayout = { version: 1, breadboard: true, parts: [{ id: 'r1', kind: 'resistor', row: 4, col: 10, rotation: 0 }], wires: [], fixtures: [{ id: 'part-1', kind: 'custom', part: def.id, x: 0, z: 0, turn: 0, holes: ['bb:e10', 'bb:e11'] }], customParts: [def] };
    expect(analyseLayout(layout, uno).problems.some((p) => /same hole/.test(p.message))).toBe(true);
  });

  it('fastening one part to another is kept in the project', () => {
    const plate = partFromTemplate('chassis', fixed);
    const bracket = partFromTemplate('bracket', () => 0.3);
    const layout: CircuitLayout = {
      version: 1,
      parts: [],
      wires: [],
      fixtures: [
        { id: 'part-1', kind: 'custom', part: plate.id, x: 0, z: 0, turn: 0 },
        { id: 'part-2', kind: 'custom', part: bracket.id, x: 0, z: 0, turn: 0, attachedTo: { fixture: 'part-1', mount: 'board', own: 'foot' } },
      ],
      customParts: [plate, bracket],
    };
    expect(CircuitLayoutSchema.parse(layout).fixtures![1]!.attachedTo).toEqual({ fixture: 'part-1', mount: 'board', own: 'foot' });
  });

  it('an active-high sensor’s OUT goes HIGH while it detects', async () => {
    const def = partFromTemplate('sensor-housing', fixed);
    const high = { ...def, behaviour: { model: 'digital-sensor' as const, vcc: 'VCC', gnd: 'GND', out: 'OUT', activeHigh: true } };
    const layout: CircuitLayout = { version: 1, board: true, parts: [], wires: [W('w1', 'fx:cp-1:VCC', 'pin:5V'), W('w2', 'fx:cp-1:GND', 'pin:GND'), W('w3', 'fx:cp-1:OUT', 'pin:7')], fixtures: [{ id: 'cp-1', kind: 'custom', part: high.id, x: 0, z: 0, turn: 0 }], customParts: [high] };
    const sim = new CircuitSimulator(analyseLayout(layout, uno).circuit, uno);
    expect(await sim.digitalRead(7, false)).toBe(false);
    sim.setInput('cp-1', 0);
    expect(await sim.digitalRead(7, false)).toBe(true);
    expect(sim.getState().parts['cp-1']!.level).toBe(1); // its light: detecting
  });
});
