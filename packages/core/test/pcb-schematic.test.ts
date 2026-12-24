import { describe, expect, it } from 'vitest';
import {
  addJunction,
  addLabel,
  addNoConnect,
  addWire,
  annotate,
  buildView,
  connectivity,
  copyItems,
  deleteItems,
  generateKicadProject,
  generatedSymbol,
  hitTest,
  itemsInBox,
  mirrorItems,
  moveItems,
  nearestConnection,
  parseSchematic,
  pasteItems,
  PCB_CATALOGUE,
  placeSymbol,
  powerPortSymbol,
  rotateItems,
  schematicText,
  setItemText,
  setSymbolField,
  sheetContext,
  templateDesign,
  type ItemView,
  type SExpr,
} from '../src/index.js';

const part = (id: string) => PCB_CATALOGUE.find((p) => p.id === id)!;
const RES = generatedSymbol(part('resistor'), 'resistor');
const LED = generatedSymbol(part('led'), 'led');

function blank(): { root: SExpr[]; ctx: { project: string; path: string } } {
  const root = parseSchematic('(kicad_sch (version 20231120) (generator "t") (uuid "11111111-2222-3333-4444-555555555555") (paper "A4") (lib_symbols) (sheet_instances (path "/" (page "1"))))');
  return { root, ctx: sheetContext(root, 'test') };
}
const syms = (root: SExpr[], ctx: { project: string; path: string }) => buildView(root, ctx).items.filter((i) => i.kind === 'symbol');
const pinAt = (v: ItemView, n: string) => v.pins!.find((p) => p.number === n)!.at;

describe('schematic model', () => {
  it('reads a generated project: parts, wires, labels and named nets', () => {
    const files = generateKicadProject(templateDesign('led-indicator', 'Blink')).files;
    const text = Object.entries(files).find(([n]) => n.endsWith('.kicad_sch'))![1];
    const root = parseSchematic(text);
    const ctx = sheetContext(root, 'Blink');
    const view = buildView(root, ctx);
    const parts = view.items.filter((i) => i.kind === 'symbol' && !i.power);
    expect(parts.length).toBeGreaterThanOrEqual(3);
    expect(parts.every((p) => p.ref && !p.ref.endsWith('?') && !p.missing)).toBe(true);
    const c = connectivity(view);
    // Every pin of a placed part is wired to a label, a power port or a no-connect flag.
    expect(c.danglingPins).toEqual([]);
    expect(c.nets.some((n) => n.name === 'GND' && n.pins.length >= 2)).toBe(true);
    // Written back and read again, the drawing is the same.
    const again = buildView(parseSchematic(schematicText(root)), ctx);
    expect(again.items.map((i) => [i.kind, i.uuid])).toEqual(view.items.map((i) => [i.kind, i.uuid]));
  });

  it('places parts with the next free reference and joins pins with a wire', () => {
    let { root } = blank();
    const { ctx } = blank();
    let r = placeSymbol(root, RES, 'tariro:resistor', { x: 50.8, y: 50.8 }, { ctx });
    root = r.root;
    r = placeSymbol(root, RES, 'tariro:resistor', { x: 76.2, y: 50.8 }, { ctx });
    root = r.root;
    const [r1, r2] = syms(root, ctx);
    expect([r1!.ref, r2!.ref]).toEqual(['R1', 'R2']);
    root = addWire(root, [pinAt(r1!, '2'), pinAt(r2!, '1')], 'wire', ctx).root;
    const c = connectivity(buildView(root, ctx));
    const net = c.nets.find((n) => n.pins.some((p) => p.ref === 'R1' && p.number === '2'))!;
    expect(net.pins.map((p) => `${p.ref}.${p.number}`).sort()).toEqual(['R1.2', 'R2.1']);
    expect(c.danglingPins).toHaveLength(2);
  });

  it('splits a wire and adds a junction where another wire ends on it (a T)', () => {
    let { root } = blank();
    const { ctx } = blank();
    root = addWire(root, [{ x: 25.4, y: 25.4 }, { x: 50.8, y: 25.4 }], 'wire', ctx).root;
    root = addWire(root, [{ x: 38.1, y: 38.1 }, { x: 38.1, y: 25.4 }], 'wire', ctx).root;
    const v = buildView(root, ctx);
    expect(v.items.filter((i) => i.kind === 'wire')).toHaveLength(3);
    expect(v.items.filter((i) => i.kind === 'junction').map((j) => j.at)).toEqual([{ x: 38.1, y: 25.4 }]);
    expect(connectivity(v).nets.filter((n) => n.wires.length)).toHaveLength(1);
    // Deleting the stem takes the junction away and joins the two halves again.
    const stem = v.items.find((i) => i.kind === 'wire' && i.a!.x === 38.1 && i.b!.x === 38.1)!;
    const after = buildView(deleteItems(root, [stem.uuid], ctx), ctx);
    expect(after.items.filter((i) => i.kind === 'junction')).toHaveLength(0);
    expect(after.items.filter((i) => i.kind === 'wire').map((w) => [w.a, w.b])).toEqual([[{ x: 25.4, y: 25.4 }, { x: 50.8, y: 25.4 }]]);
  });

  it('does not join wires that only cross', () => {
    let { root } = blank();
    const { ctx } = blank();
    root = addWire(root, [{ x: 25.4, y: 25.4 }, { x: 50.8, y: 25.4 }], 'wire', ctx).root;
    root = addWire(root, [{ x: 38.1, y: 12.7 }, { x: 38.1, y: 38.1 }], 'wire', ctx).root;
    const v = buildView(root, ctx);
    expect(v.items.filter((i) => i.kind === 'junction')).toHaveLength(0);
    expect(connectivity(v).nets.filter((n) => n.wires.length)).toHaveLength(2);
  });

  it('stretches wires when a part moves, so it stays connected', () => {
    let { root } = blank();
    const { ctx } = blank();
    root = placeSymbol(root, LED, 'tariro:led', { x: 50.8, y: 50.8 }, { ctx }).root;
    const led = syms(root, ctx)[0]!;
    const p1 = pinAt(led, '1');
    root = addWire(root, [p1, { x: p1.x - 10.16, y: p1.y }], 'wire', ctx).root;
    root = addLabel(root, 'label', 'K', { x: p1.x - 10.16, y: p1.y }, 0).root;
    root = placeSymbol(root, powerPortSymbol('GND'), 'power:GND', pinAt(led, '2'), { ctx }).root;
    root = moveItems(root, [led.uuid], 2.54, 5.08, ctx);
    const v = buildView(root, ctx);
    const moved = v.items.find((i) => i.kind === 'symbol')!;
    expect(moved.at).toEqual({ x: 53.34, y: 55.88 });
    const net = connectivity(v).nets.find((n) => n.name === 'K')!;
    expect(net.pins.map((p) => `${p.ref}.${p.number}`)).toEqual(['D1.1']);
    // The ground port on the other pin came along.
    expect(connectivity(v).nets.find((n) => n.name === 'GND')!.pins.map((p) => `${p.ref}.${p.number}`)).toEqual(['D1.2']);
  });

  it('rotates and flips parts the way KiCad stores them, and four turns come back', () => {
    let { root } = blank();
    const { ctx } = blank();
    root = placeSymbol(root, RES, 'tariro:resistor', { x: 50.8, y: 50.8 }, { ctx }).root;
    const id = syms(root, ctx)[0]!.uuid;
    const start = syms(root, ctx)[0]!.pins!.map((p) => p.at);
    let r = rotateItems(root, [id], ctx);
    expect(syms(r, ctx)[0]!.angle).toBe(90);
    for (let i = 0; i < 3; i++) r = rotateItems(r, [id], ctx);
    expect(syms(r, ctx)[0]!.angle).toBe(0);
    expect(syms(r, ctx)[0]!.pins!.map((p) => p.at)).toEqual(start);
    const flipped = mirrorItems(root, [id], 'y', ctx);
    expect(syms(flipped, ctx)[0]!.mirror).toBe('y');
    // The two-pin body is symmetrical: flipping swaps its pins' ends.
    expect(syms(flipped, ctx)[0]!.pins!.map((p) => p.at)).toEqual([...start].reverse());
    expect(syms(mirrorItems(flipped, [id], 'y', ctx), ctx)[0]!.mirror).toBeNull();
  });

  it('numbers new parts and renumbers on request', () => {
    let { root } = blank();
    const { ctx } = blank();
    for (const x of [76.2, 25.4, 50.8]) root = placeSymbol(root, RES, 'tariro:resistor', { x, y: 50.8 }, { ctx }).root;
    const id = syms(root, ctx).find((s) => s.ref === 'R1')!.uuid;
    root = setSymbolField(root, id, 'Reference', 'R?', ctx);
    expect(syms(root, ctx).map((s) => s.ref)).toEqual(['R?', 'R2', 'R3']);
    const a = annotate(root, ctx, 'new');
    expect(a.changed).toBe(1);
    expect(syms(a.root, ctx).map((s) => s.ref)).toEqual(['R1', 'R2', 'R3']);
    const all = annotate(root, ctx, 'all');
    // Left to right: x 25.4 → R1, 50.8 → R2, 76.2 → R3.
    expect(syms(all.root, ctx).map((s) => [s.at!.x, s.ref])).toEqual([
      [76.2, 'R3'],
      [25.4, 'R1'],
      [50.8, 'R2'],
    ]);
  });

  it('copies and pastes with new ids and free references', () => {
    let { root } = blank();
    const { ctx } = blank();
    root = placeSymbol(root, RES, 'tariro:resistor', { x: 50.8, y: 50.8 }, { ctx }).root;
    const ids = buildView(root, ctx).items.map((i) => i.uuid);
    const clip = copyItems(root, ids, ctx);
    const p = pasteItems(root, clip, { x: 101.6, y: 50.8 }, ctx);
    const parts = syms(p.root, ctx);
    expect(parts.map((s) => s.ref).sort()).toEqual(['R1', 'R2']);
    expect(new Set(buildView(p.root, ctx).items.map((i) => i.uuid)).size).toBe(buildView(p.root, ctx).items.length);
  });

  it('joins nets by label name and by power port value', () => {
    let { root } = blank();
    const { ctx } = blank();
    root = placeSymbol(root, RES, 'tariro:resistor', { x: 50.8, y: 50.8 }, { ctx }).root;
    root = placeSymbol(root, RES, 'tariro:resistor', { x: 101.6, y: 50.8 }, { ctx }).root;
    const [a, b] = syms(root, ctx);
    root = addLabel(root, 'label', 'SIG', pinAt(a!, '1'), 0).root;
    root = addLabel(root, 'label', 'SIG', pinAt(b!, '1'), 0).root;
    root = placeSymbol(root, powerPortSymbol('GND'), 'power:GND', pinAt(a!, '2'), { ctx }).root;
    root = placeSymbol(root, powerPortSymbol('GND'), 'power:GND', pinAt(b!, '2'), { ctx }).root;
    const c = connectivity(buildView(root, ctx));
    expect(c.nets.find((n) => n.name === 'SIG')!.pins.map((p) => p.ref).sort()).toEqual(['R1', 'R2']);
    expect(c.nets.find((n) => n.name === 'GND')!.pins.map((p) => p.ref).sort()).toEqual(['R1', 'R2']);
    expect(c.danglingPins).toEqual([]);
    // Power ports get their own numbering.
    expect(syms(root, ctx).filter((s) => s.power).map((s) => s.ref)).toEqual(['#PWR001', '#PWR002']);
  });

  it('picks, box-selects and finds connection points', () => {
    let { root } = blank();
    const { ctx } = blank();
    root = placeSymbol(root, RES, 'tariro:resistor', { x: 50.8, y: 50.8 }, { ctx }).root;
    root = addNoConnect(root, { x: 10.16, y: 10.16 }).root;
    const v = buildView(root, ctx);
    const r = v.items.find((i) => i.kind === 'symbol')!;
    expect(hitTest(v, { x: 50.8, y: 50.8 }, 0.5)?.uuid).toBe(r.uuid);
    expect(hitTest(v, { x: 10.16, y: 10.16 }, 0.5)?.kind).toBe('no_connect');
    expect(itemsInBox(v, { x0: 0, y0: 0, x1: 20, y1: 20 }, false).map((i) => i.kind)).toEqual(['no_connect']);
    const pin = pinAt(r, '1');
    expect(nearestConnection(v, { x: pin.x + 0.4, y: pin.y + 0.3 }, 1)).toEqual({ at: pin, kind: 'pin' });
  });

  it('keeps a user junction and edits label text', () => {
    let { root } = blank();
    const { ctx } = blank();
    root = addWire(root, [{ x: 25.4, y: 25.4 }, { x: 50.8, y: 25.4 }], 'wire', ctx).root;
    const j = addJunction(root, { x: 38.1, y: 25.4 }, ctx);
    expect(buildView(j.root, ctx).items.filter((i) => i.kind === 'wire')).toHaveLength(2);
    const l = addLabel(j.root, 'global_label', 'SDA', { x: 50.8, y: 25.4 }, 0, 'input');
    const t = setItemText(l.root, l.id, 'SCL');
    expect(buildView(t, ctx).byUuid.get(l.id)!.text).toBe('SCL');
    expect(buildView(t, ctx).byUuid.get(l.id)!.shape).toBe('input');
  });
});
