import { describe, expect, it } from 'vitest';
import {
  assessReadiness,
  designRuleProblems,
  isReady,
  NO_CAPABILITIES,
  orderProblems,
  ordersOpen,
  parseBoardStats,
  readDesignRules,
  readinessText,
  rulesFromCapabilities,
  writeDesignRules,
  type BoardInfo,
  type ManufacturingCapabilities,
  type OrderSpec,
} from '../src/index.js';

const STATS = JSON.stringify({
  board: { has_outline: true, width: '76.0000 mm', height: '80.0000 mm', min_track_width: '0.2500 mm', min_track_clearance: '0.3000 mm', min_drill_diameter: '0.7500 mm', board_thickness: '1.6000 mm' },
  pads: { through_hole: 49, smd: 2, npth: 4 },
  vias: { through: 3, blind: 0, buried: 0, micro: 0 },
  components: { total: { front: 9, back: 1 } },
  drill_holes: [
    { count: 42, x_size: '1.0000 mm', y_size: '1.0000 mm', plated: true },
    { count: 4, x_size: '3.2000 mm', y_size: '3.2000 mm', plated: false },
    { count: 1, x_size: '0.8000 mm', y_size: '2.0000 mm', plated: true },
  ],
});
const board = (): BoardInfo => parseBoardStats(STATS, ['F.Cu', 'B.Cu'], 23);
const goodDrc = { ruleErrors: 0, unconnected: 0, parity: 0, outlineErrors: 0, violationTypes: [] };
const OUTPUTS = ['b-F_Cu.gbr', 'b-B_Cu.gbr', 'b-F_Mask.gbr', 'b-B_Mask.gbr', 'b-F_Silkscreen.gbr', 'b-Edge_Cuts.gbr', 'b-PTH.drl', 'b-NPTH.drl'];

const CAPS: ManufacturingCapabilities = {
  ...NO_CAPABILITIES,
  open: true,
  layers: [1, 2, 4],
  thicknessMm: [1.6],
  copperOz: [1],
  maskColours: ['Green'],
  silkColours: ['White'],
  finishes: ['HASL'],
  delivery: ['Courier'],
  destinations: ['Zimbabwe'],
  minTrackMm: 0.15,
  minClearanceMm: 0.15,
  minDrillMm: 0.3,
  minViaDiameterMm: 0.6,
  minEdgeClearanceMm: 0.3,
  maxWidthMm: 100,
  maxHeightMm: 100,
  minQuantity: 5,
  maxQuantity: 500,
};

describe('board facts', () => {
  it('reads KiCad board statistics', () => {
    const b = board();
    expect(b).toMatchObject({ hasOutline: true, widthMm: 76, heightMm: 80, thicknessMm: 1.6, minTrackMm: 0.25, minClearanceMm: 0.3, minDrillMm: 0.75, tracks: 23 });
    expect(b.pads).toEqual({ tht: 49, smd: 2, npth: 4 });
    expect(b.vias.through).toBe(3);
    expect(b.drills).toHaveLength(3);
    expect(b.drills[2]).toMatchObject({ diameterMm: 0.8, slot: true });
  });
});

describe('readiness gate', () => {
  it('is ready only when every required check passes', () => {
    const checks = assessReadiness({ board: board(), drc: goodDrc, hasSchematic: true, rules: null, outputs: OUTPUTS });
    expect(checks.filter((c) => c.required).every((c) => c.status === 'pass')).toBe(true);
    expect(isReady(checks)).toBe(true);
  });

  it('is never ready with unrouted connections, DRC errors, a parity mismatch or a missing outline', () => {
    for (const drc of [
      { ...goodDrc, unconnected: 2 },
      { ...goodDrc, ruleErrors: 1, violationTypes: ['clearance'] },
      { ...goodDrc, parity: 1 },
      { ...goodDrc, outlineErrors: 1 },
    ]) {
      expect(isReady(assessReadiness({ board: board(), drc, hasSchematic: true, rules: null, outputs: OUTPUTS }))).toBe(false);
    }
    expect(isReady(assessReadiness({ board: { ...board(), hasOutline: false }, drc: goodDrc, hasSchematic: true, rules: null, outputs: OUTPUTS }))).toBe(false);
  });

  it('is never ready when a check could not run or files are missing', () => {
    expect(isReady(assessReadiness({ board: board(), drc: null, hasSchematic: true, rules: null, outputs: OUTPUTS }))).toBe(false);
    expect(isReady(assessReadiness({ board: null, drc: goodDrc, hasSchematic: true, rules: null, outputs: OUTPUTS }))).toBe(false);
    expect(isReady(assessReadiness({ board: board(), drc: goodDrc, hasSchematic: true, rules: null, outputs: null, outputError: 'failed' }))).toBe(false);
    const noBack = assessReadiness({ board: board(), drc: goodDrc, hasSchematic: true, rules: null, outputs: OUTPUTS.filter((f) => !f.includes('B_Cu')) });
    expect(noBack.find((c) => c.id === 'outputs')).toMatchObject({ status: 'fail' });
  });

  it('refuses odd multilayer counts and checks the manufacturer\'s limits when known', () => {
    const three = assessReadiness({ board: { ...board(), copperLayers: ['F.Cu', 'In1.Cu', 'B.Cu'] }, drc: goodDrc, hasSchematic: true, rules: null, outputs: OUTPUTS });
    expect(three.find((c) => c.id === 'layers')?.status).toBe('fail');
    const tooThin = assessReadiness({ board: { ...board(), minTrackMm: 0.1 }, drc: goodDrc, hasSchematic: true, rules: null, outputs: OUTPUTS, capabilities: CAPS });
    expect(tooThin.find((c) => c.id === 'limits')?.status).toBe('fail');
    const noCaps = assessReadiness({ board: board(), drc: goodDrc, hasSchematic: true, rules: null, outputs: OUTPUTS, capabilities: NO_CAPABILITIES });
    expect(noCaps.find((c) => c.id === 'limits')).toMatchObject({ status: 'skip', required: false });
  });

  it('writes a plain report that says NOT READY when it is not', () => {
    const checks = assessReadiness({ board: board(), drc: { ...goodDrc, unconnected: 1 }, hasSchematic: true, rules: null, outputs: OUTPUTS });
    const text = readinessText('demo', { ready: isReady(checks), checks, board: board(), generatedAt: '2026-12-20T00:00:00Z' });
    expect(text).toContain('RESULT: NOT READY');
    expect(text).toContain('[FAIL] Unrouted connections');
  });
});

describe('design rules', () => {
  const PRO = JSON.stringify({ board: { design_settings: { rules: { min_clearance: 0.2, min_track_width: 0.2 } } }, net_settings: { classes: [{ name: 'Default', clearance: 0.2, track_width: 0.25, via_diameter: 0.8, via_drill: 0.4 }] }, meta: { version: 3 } });

  it('reads rules with KiCad\'s defaults for what is left out, and writes them back keeping the rest', () => {
    const r = readDesignRules(PRO);
    expect(r).toMatchObject({ minClearanceMm: 0.2, minTrackMm: 0.2, minHoleMm: 0.3, edgeClearanceMm: 0.5 });
    expect(r.netclass).toMatchObject({ trackMm: 0.25, viaDiameterMm: 0.8, viaDrillMm: 0.4 });
    const next = writeDesignRules(PRO, { ...r, minTrackMm: 0.15, netclass: { ...r.netclass, trackMm: 0.3 } });
    const again = readDesignRules(next);
    expect(again.minTrackMm).toBe(0.15);
    expect(again.netclass.trackMm).toBe(0.3);
    expect((JSON.parse(next) as { meta: unknown }).meta).toEqual({ version: 3 });
  });

  it('finds contradictions', () => {
    const r = readDesignRules(PRO);
    expect(designRuleProblems(r)).toEqual([]);
    expect(designRuleProblems({ ...r, netclass: { ...r.netclass, viaDrillMm: 0.9 } }).length).toBeGreaterThan(0);
    expect(designRuleProblems({ ...r, minTrackMm: 0.3 })[0]).toMatch(/track width/);
  });

  it('applies the manufacturer\'s minimums without making the rules contradict', () => {
    const r = rulesFromCapabilities(CAPS, readDesignRules(PRO))!;
    expect(r.minTrackMm).toBe(0.15);
    expect(r.minHoleMm).toBe(0.3);
    expect(designRuleProblems(r)).toEqual([]);
    expect(rulesFromCapabilities(NO_CAPABILITIES, readDesignRules(PRO))).toBeNull();
  });
});

describe('orders', () => {
  const spec: OrderSpec = {
    projectName: 'demo',
    widthMm: 76,
    heightMm: 80,
    quantity: 10,
    layers: 2,
    thicknessMm: 1.6,
    copperOz: 1,
    maskColour: 'Green',
    silkColour: 'White',
    finish: 'HASL',
    minTrackMm: 0.25,
    minDrillMm: 0.75,
    delivery: 'Courier',
    shipTo: { name: 'A Person', line1: '1 Road', line2: '', city: 'Harare', region: '', postcode: '', country: 'Zimbabwe', phone: '' },
    notes: '',
  };

  it('stays closed until the capabilities are filled in', () => {
    expect(ordersOpen(NO_CAPABILITIES).open).toBe(false);
    expect(ordersOpen({ ...CAPS, finishes: [] }).reason).toMatch(/surface finishes/);
    expect(ordersOpen(CAPS).open).toBe(true);
    expect(orderProblems(spec, NO_CAPABILITIES)).toHaveLength(1);
  });

  it('accepts only what is offered', () => {
    expect(orderProblems(spec, CAPS)).toEqual([]);
    expect(orderProblems({ ...spec, layers: 6 }, CAPS)[0]).toMatch(/6-layer/);
    expect(orderProblems({ ...spec, maskColour: 'Purple', quantity: 2 }, CAPS)).toHaveLength(2);
    expect(orderProblems({ ...spec, shipTo: { ...spec.shipTo, country: 'Mars' } }, CAPS)[0]).toMatch(/ship to Mars/);
    expect(orderProblems({ ...spec, widthMm: 150 }, CAPS)[0]).toMatch(/wider/);
  });
});
