/**
 * Checking a design: reading KiCad's netlist and its ERC/DRC reports, and the Electronics
 * Assistant's own design review (rules KiCad's checks do not cover: an LED without a resistor, a
 * 1-Wire bus without its pull-up, 5 V on a 3.3 V-only pin…).
 *
 * The review is a set of heuristics over the netlist: it catches common mistakes and says what it
 * looked at. It is never a statement that a circuit is safe or works.
 */
import { atomAt, child, children, isList, parseSExpr } from './sexpr.js';

// ───────────────────────── netlist ─────────────────────────

export interface NetlistComponent {
  ref: string;
  value: string;
  footprint: string;
  /** "Library:Symbol". */
  libId: string;
  description: string;
  /** The symbol's link ("/<sheet uuids>/<symbol uuid>"), sheet name and file, for the board. */
  path?: string;
  /** A part drawn as several units: every unit's link (the board may name any of them). */
  paths?: string[];
  sheetname?: string;
  sheetfile?: string;
}
export interface NetlistNode {
  ref: string;
  pin: string;
  pinfunction: string;
  pintype: string;
}
export interface Netlist {
  components: NetlistComponent[];
  /** `name` without the sheet path's leading "/"; `fullName` as the board names the net. */
  nets: Array<{ name: string; fullName?: string; nodes: NetlistNode[] }>;
}

/**
 * A pin's name as people write it. KiCad 10's netlist adds the pin number when a part has several
 * pins of one name ("GND_1", "DQ_2"), and keeps its text markup ("V_{DD}").
 */
export function cleanPinName(name: string, pin: string): string {
  const base = pin && name.endsWith(`_${pin}`) ? name.slice(0, -pin.length - 1) : name;
  return base.replace(/[_^]\{([^}]*)\}/g, '$1').replace(/~\{([^}]*)\}/g, '$1');
}

/** Parse `kicad-cli sch export netlist --format kicadsexpr` output. */
export function parseNetlist(text: string): Netlist {
  const [root] = parseSExpr(text);
  if (!isList(root) || atomAt(root, 0) !== 'export') throw new Error('Not a netlist this can read.');
  const components: NetlistComponent[] = [];
  for (const c of children(child(root, 'components') ?? [], 'comp')) {
    const lib = child(c, 'libsource');
    const propDesc = children(c, 'property').find((p) => atomAt(child(p, 'name'), 1) === 'Description');
    const sp = child(c, 'sheetpath');
    const stamps = atomAt(child(c, 'tstamps'), 1) ?? atomAt(child(c, 'tstamp'), 1);
    const prop = (n: string) => atomAt(child(children(c, 'property').find((p) => atomAt(child(p, 'name'), 1) === n) ?? [], 'value'), 1);
    const sheetStamps = atomAt(child(sp ?? [], 'tstamps'), 1) ?? '/';
    const sheetPath = sheetStamps.endsWith('/') ? sheetStamps : `${sheetStamps}/`;
    // One id for each unit, as separate strings (older files: one string with spaces).
    const units = (child(c, 'tstamps') ?? []).slice(1).flatMap((u) => (isList(u) ? [] : u.atom.split(/\s+/).filter(Boolean)));
    components.push({
      ...(stamps ? { path: `${sheetPath}${stamps.split(/\s+/)[0]}` } : {}),
      ...(units.length > 1 ? { paths: units.map((u) => `${sheetPath}${u}`) } : {}),
      ...(prop('Sheetname') !== undefined ? { sheetname: prop('Sheetname')! } : sp ? { sheetname: atomAt(child(sp, 'names'), 1) ?? '/' } : {}),
      ...(prop('Sheetfile') !== undefined ? { sheetfile: prop('Sheetfile')! } : {}),
      ref: atomAt(child(c, 'ref'), 1) ?? '',
      value: atomAt(child(c, 'value'), 1) ?? '',
      footprint: atomAt(child(c, 'footprint'), 1) ?? '',
      libId: `${atomAt(child(lib ?? [], 'lib'), 1) ?? ''}:${atomAt(child(lib ?? [], 'part'), 1) ?? ''}`,
      description: atomAt(child(c, 'description'), 1) ?? atomAt(child(propDesc ?? [], 'value'), 1) ?? atomAt(child(lib ?? [], 'description'), 1) ?? '',
    });
  }
  const nets: Netlist['nets'] = [];
  for (const n of children(child(root, 'nets') ?? [], 'net')) {
    nets.push({
      name: (atomAt(child(n, 'name'), 1) ?? '').replace(/^\//, ''),
      fullName: atomAt(child(n, 'name'), 1) ?? '',
      nodes: children(n, 'node').map((d) => ({
        ref: atomAt(child(d, 'ref'), 1) ?? '',
        pin: atomAt(child(d, 'pin'), 1) ?? '',
        pinfunction: cleanPinName(atomAt(child(d, 'pinfunction'), 1) ?? '', atomAt(child(d, 'pin'), 1) ?? ''),
        pintype: atomAt(child(d, 'pintype'), 1) ?? '',
      })),
    });
  }
  return { components, nets };
}

// ───────────────────────── KiCad ERC / DRC reports ─────────────────────────

export interface CheckItem {
  description: string;
  x?: number;
  y?: number;
  /** The item's id in the design file (a symbol, wire, label, footprint, track…). */
  uuid?: string;
}
export interface Violation {
  /** KiCad's violation type, e.g. "pin_not_connected", "clearance". */
  type: string;
  severity: 'error' | 'warning' | 'info' | 'exclusion';
  description: string;
  items: CheckItem[];
  /** What it means and what to do, in plain words. */
  explanation: string;
  /** ERC: the sheet it is on, as KiCad's uuid path ("/<root uuid>[/<sheet uuid>…]"). */
  sheet?: string;
}
export interface CheckReport {
  kind: 'erc' | 'drc';
  violations: Violation[];
  errors: number;
  warnings: number;
  /** DRC: connections still to route. */
  unconnected: number;
  /** DRC: schematic and board disagree. */
  parity: number;
  /** Errors from the rules themselves (not unrouted connections or schematic differences). */
  ruleErrors: number;
}

const ExplainMap: Record<string, string> = {
  // ERC
  pin_not_connected: 'A pin is not connected to anything. Wire it to its net, or place a no-connect flag (X) on it if it is meant to stay unused.',
  pin_not_driven: 'An input pin is connected only to other inputs or passive pins, so nothing sets its level. Check it is wired to a signal source.',
  power_pin_not_driven: 'A power input pin is on a net with no visible power source. If the power comes from a connector or a module, add a PWR_FLAG symbol on that net.',
  pin_to_pin: 'Two pins whose types should not be joined are on the same net (e.g. two outputs). Check this connection is intended.',
  unconnected_wire_endpoint: 'A wire ends without reaching a pin, label or another wire.',
  label_dangling: 'A label is not attached to a wire or pin, so it connects nothing.',
  multiple_net_names: 'A net has two different labels; it will take only one name. Remove the extra label.',
  wire_dangling: 'A wire is connected at one end only.',
  lib_symbol_issues: 'The symbol is not found in the configured symbol libraries (or differs from the library). The copy in the schematic still works; this is usually only a warning.',
  lib_symbol_mismatch: 'The symbol in the schematic differs from the library version. Use "Update symbols from library" if you want the library version.',
  footprint_link_issues: 'The footprint named on a symbol cannot be found in the footprint libraries.',
  endpoint_off_grid: 'A wire or pin end is off the connection grid, which can make connections unreliable to edit.',
  similar_labels: 'Two labels differ only in letter case. They are different nets: check this is intended.',
  global_label_dangling: 'A global label connects to nothing on this sheet.',
  no_connect_connected: 'A pin marked "no connect" is in fact connected to something.',
  no_connect_dangling: 'A no-connect flag is not on any pin.',
  power_pin_not_driven_by_power_out: 'A power input is not fed by a power output. Add a PWR_FLAG if the supply comes from a connector.',
  simulation_model_issue: 'A part has no or an invalid simulation model. This only matters for SPICE simulation.',
  // DRC
  clearance: 'Two copper items of different nets are closer than the minimum clearance. Move the track or footprint, or reduce the track width.',
  unconnected_items: 'Pads that belong to the same net are not yet joined by copper. Route the remaining ratsnest lines (or let the ground pour join them).',
  shorting_items: 'Copper of two different nets touches: this is a short circuit. Move or delete the item.',
  tracks_crossing: 'Two tracks of different nets cross on the same layer (a short). Route one on the other layer with vias.',
  track_width: 'A track is narrower than the board\'s minimum track width.',
  hole_clearance: 'A hole is too close to another hole or copper.',
  hole_to_hole: 'Two drilled holes are too close for the manufacturer to drill reliably.',
  copper_edge_clearance: 'Copper is too close to the board edge; it may be cut or exposed. Keep at least 0.3–0.5 mm from Edge.Cuts.',
  courtyards_overlap: 'Two footprints\' courtyards overlap: the parts would collide when assembled. Move them apart.',
  missing_courtyard: 'A footprint has no courtyard, so overlaps cannot be checked.',
  silk_overlap: 'Silkscreen texts or lines overlap each other.',
  silk_over_copper: 'Silkscreen is printed over an exposed pad; the manufacturer will clip it.',
  silk_edge_clearance: 'Silkscreen is too close to the board edge.',
  solder_mask_bridge: 'The solder mask between pads of different nets is too thin to manufacture, so solder could bridge them.',
  annular_width: 'The copper ring around a hole is too thin for reliable manufacture.',
  drill_out_of_range: 'A hole is smaller or larger than the allowed drill sizes.',
  via_diameter: 'A via is smaller than the minimum via diameter.',
  invalid_outline: 'The board outline (Edge.Cuts) is not one closed shape. Close the outline.',
  isolated_copper: 'A piece of copper fill is not connected to its net. It can usually be removed.',
  starved_thermal: 'A pad\'s connection to the copper pour has too few spokes to be reliable.',
  zones_intersect: 'Two copper zones on the same layer overlap.',
  lib_footprint_issues: 'The footprint is not found in the configured footprint libraries. The copy on the board still works.',
  lib_footprint_mismatch: 'The footprint on the board differs from the library version.',
  footprint_type_mismatch: 'The footprint\'s type (SMD or through-hole) does not match its pads.',
  text_height: 'Text is smaller than the manufacturer\'s minimum.',
  text_thickness: 'Text strokes are thinner than the manufacturer\'s minimum.',
  padstack: 'A pad\'s shape or drill is invalid.',
  extra_footprint: 'A footprint on the board has no symbol in the schematic. Run "Update PCB from schematic" or delete it.',
  missing_footprint: 'A symbol in the schematic has no footprint on the board. Run "Update PCB from schematic".',
  net_conflict: 'A pad\'s net on the board differs from the schematic. Run "Update PCB from schematic".',
  footprint_symbol_mismatch: 'A footprint differs from what its schematic symbol asks for.',
  duplicate_footprints: 'Two footprints have the same reference.',
};

/** The plain-words explanation of a KiCad ERC/DRC violation type. */
export function explainViolation(type: string): string {
  return ExplainMap[type] ?? 'The item is highlighted when you open the file in the editor.';
}

interface RawViolation {
  type?: string;
  severity?: string;
  description?: string;
  items?: Array<{ description?: string; pos?: { x?: number; y?: number }; uuid?: string }>;
}

/** Parse the JSON report from `kicad-cli sch erc --format json` or `kicad-cli pcb drc --format json`. */
export function parseCheckReport(kind: 'erc' | 'drc', json: string): CheckReport {
  const raw = JSON.parse(json) as { sheets?: Array<{ uuid_path?: string; violations?: RawViolation[] }>; violations?: RawViolation[]; unconnected_items?: RawViolation[]; schematic_parity?: RawViolation[] };
  const toViolation = (v: RawViolation, sheet?: string): Violation => {
    const type = v.type ?? 'unknown';
    const severity = (['error', 'warning', 'info', 'exclusion'] as const).find((s) => s === v.severity) ?? 'warning';
    return {
      type,
      severity,
      description: v.description ?? type,
      items: (v.items ?? []).map((i) => ({ description: i.description ?? '', ...(i.pos?.x !== undefined ? { x: i.pos.x } : {}), ...(i.pos?.y !== undefined ? { y: i.pos.y } : {}), ...(typeof i.uuid === 'string' ? { uuid: i.uuid } : {}) })),
      explanation: explainViolation(type),
      ...(sheet ? { sheet } : {}),
    };
  };
  const violations: Violation[] = [];
  if (kind === 'erc') for (const s of raw.sheets ?? []) violations.push(...(s.violations ?? []).map((v) => toViolation(v, s.uuid_path)));
  else violations.push(...(raw.violations ?? []).map((v) => toViolation(v)));
  const unconnected = (raw.unconnected_items ?? []).map((v) => toViolation(v));
  const parity = (raw.schematic_parity ?? []).map((v) => toViolation(v));
  const all = [...violations, ...unconnected, ...parity];
  return {
    kind,
    violations: all,
    errors: all.filter((v) => v.severity === 'error').length,
    warnings: all.filter((v) => v.severity === 'warning').length,
    unconnected: unconnected.length,
    parity: parity.length,
    ruleErrors: violations.filter((v) => v.severity === 'error').length,
  };
}

// ───────────────────────── design review ─────────────────────────

export interface ReviewFinding {
  severity: 'error' | 'warning' | 'info';
  /** Short id of the rule, for tests and filtering. */
  rule: string;
  message: string;
  refs: string[];
}

const is = (c: NetlistComponent | undefined, re: RegExp) => !!c && (re.test(c.libId) || re.test(c.value));
const LED = /(^|:)LED|^LED/i;
const RES = /(^|:)R(_|$)|^Device:R/;
const CAP = /(^|:)C(_|$)|C_Polarized|CP(_|$)|^Device:C/;
const ESP32 = /ESP32/i;
const REGULATOR = /AMS1117|Regulator_Linear|LM7805|LM1117|78\d\d/i;
const ONE_WIRE = /DS18B20/i;
const MOSFET = /MOSFET|2N7000|IRL|Q_NMOS|Transistor_FET/i;
const INDUCTIVE = /relay|motor|solenoid/i;
const POWER_NAME = /^(GND|VCC|VDD|\+?\d+V\d*|\+3V3|\+5V|VBUS|\+VIN|VIN)$/i;
const isGround = (n: string) => /^(GND|GNDD|GNDA|VSS|0V)$/i.test(n);
const is5V = (n: string) => /^(\+5V|VBUS|5V|\+VIN|VIN|\+12V)$/i.test(n);

/**
 * Review a netlist for common mistakes. Each finding says what was found; no finding does not mean
 * the circuit is correct.
 */
export function reviewDesign(net: Netlist): ReviewFinding[] {
  const out: ReviewFinding[] = [];
  const comp = new Map(net.components.map((c) => [c.ref, c]));
  // KiCad puts each unused pin on its own "unconnected-(…)" net: those pins connect to nothing.
  const netsOf = (ref: string) => net.nets.filter((n) => !/^unconnected-/i.test(n.name) && n.nodes.some((d) => d.ref === ref));
  const netOfPin = (ref: string, pinOrName: string) => net.nets.find((n) => n.nodes.some((d) => d.ref === ref && (d.pin === pinOrName || d.pinfunction === pinOrName)));
  const others = (n: { nodes: NetlistNode[] }, ref: string) => n.nodes.filter((d) => d.ref !== ref);

  if (!net.nets.some((n) => isGround(n.name))) out.push({ severity: 'error', rule: 'no-ground', message: 'There is no GND net. Every circuit needs a common ground.', refs: [] });

  for (const n of net.nets) {
    if (n.nodes.length === 1 && !/^unconnected-/i.test(n.name)) {
      const d = n.nodes[0]!;
      out.push({ severity: 'warning', rule: 'single-pin-net', message: `The net ${n.name || '(unnamed)'} reaches only ${d.ref} pin ${d.pin}${d.pinfunction ? ` (${d.pinfunction})` : ''}: it connects to nothing else.`, refs: [d.ref] });
    }
  }

  for (const c of net.components) {
    // An LED needs something limiting its current on one of its two nets.
    if (is(c, LED)) {
      const ns = netsOf(c.ref);
      const limited = ns.some((n) => others(n, c.ref).some((d) => is(comp.get(d.ref), RES)));
      if (!limited && ns.length) out.push({ severity: 'error', rule: 'led-resistor', message: `${c.ref} (LED) has no series resistor. Without one it draws too much current and can burn out the LED or the pin driving it. Add 220–1k Ω in series.`, refs: [c.ref] });
    }
    // The DS18B20's data line needs a pull-up.
    if (is(c, ONE_WIRE)) {
      const dq = netOfPin(c.ref, 'DQ') ?? netOfPin(c.ref, '2');
      if (dq && !others(dq, c.ref).some((d) => is(comp.get(d.ref), RES))) out.push({ severity: 'error', rule: 'onewire-pullup', message: `${c.ref} (DS18B20): its DQ line has no pull-up resistor. Add 4.7 kΩ from DQ to VDD, or the sensor cannot answer.`, refs: [c.ref] });
    }
    // A linear regulator is stable only with capacitors on its input and output.
    if (is(c, REGULATOR)) {
      for (const [pin, label] of [
        ['VI', 'input'],
        ['VO', 'output'],
      ] as const) {
        const n = netOfPin(c.ref, pin);
        if (n && !others(n, c.ref).some((d) => is(comp.get(d.ref), CAP))) out.push({ severity: 'warning', rule: 'regulator-caps', message: `${c.ref} (${c.value}) has no capacitor on its ${label}. Linear regulators like this need about 10 µF on input and output to stay stable.`, refs: [c.ref] });
      }
    }
    // A MOSFET gate should not float while the microcontroller boots.
    if (is(c, MOSFET)) {
      const g = netOfPin(c.ref, 'G');
      if (g && !others(g, c.ref).some((d) => is(comp.get(d.ref), RES))) out.push({ severity: 'info', rule: 'gate-pulldown', message: `${c.ref}: the MOSFET's gate has no resistor. A 10 kΩ pull-down to GND keeps the load off while the microcontroller starts.`, refs: [c.ref] });
    }
    if (INDUCTIVE.test(`${c.value} ${c.description}`)) {
      const ns = netsOf(c.ref);
      const diode = ns.some((n) => others(n, c.ref).some((d) => /(^|:)D(_|$)|1N4\d\d\d|Diode/i.test(comp.get(d.ref)?.libId ?? '')));
      if (!diode) out.push({ severity: 'warning', rule: 'flyback', message: `${c.ref} (${c.value}) is an inductive load with no diode across it. Add a flyback diode (e.g. 1N4007) to protect the switching transistor.`, refs: [c.ref] });
    }
    if (is(c, ESP32)) {
      for (const n of netsOf(c.ref)) {
        const mine = n.nodes.filter((d) => d.ref === c.ref);
        for (const d of mine) {
          const name = d.pinfunction;
          // 3.3 V I/O.
          if (is5V(n.name) && /^(IO|GPIO|SENSOR_|TXD|RXD|EN$)/.test(name)) out.push({ severity: 'error', rule: 'esp32-5v', message: `${c.ref} pin ${name} is on ${n.name}. ESP32 I/O pins are 3.3 V only: 5 V can damage the chip. Use a level shifter or a divider.`, refs: [c.ref] });
          // Input-only pins driving something.
          if (/^(IO3[4-9]|SENSOR_V[PN])$/.test(name) && others(n, c.ref).some((o) => is(comp.get(o.ref), LED) || /^(B|G)$/.test(o.pinfunction) || is(comp.get(o.ref), RES))) {
            const drivesLoad = others(n, c.ref).some((o) => is(comp.get(o.ref), LED) || /^(B|G)$/.test(o.pinfunction));
            if (drivesLoad) out.push({ severity: 'error', rule: 'esp32-input-only', message: `${c.ref} pin ${name} is input-only: it cannot drive ${others(n, c.ref).map((o) => o.ref).join(', ')}. Use another GPIO.`, refs: [c.ref] });
          }
          if (/^(SD[0-3]|CMD|CLK)$/.test(name)) out.push({ severity: 'error', rule: 'esp32-flash-pins', message: `${c.ref} pin ${name} is connected to the module's flash memory. Using it stops the ESP32 from running; choose another pin.`, refs: [c.ref] });
          if (/^IO(0|2|12|15)$/.test(name) && !POWER_NAME.test(n.name)) out.push({ severity: 'info', rule: 'esp32-strapping', message: `${c.ref} ${name} is a strapping pin read at reset. Make sure what is connected (${others(n, c.ref).map((o) => o.ref).join(', ') || 'nothing'}) does not pull it the wrong way while booting.`, refs: [c.ref] });
        }
      }
    }
  }

  // I²C buses: say where the pull-ups are expected to be.
  for (const n of net.nets) {
    if (!/(^|[^A-Z])(SDA|SCL)([^A-Z]|$)/i.test(n.name)) continue;
    if (!n.nodes.some((d) => is(comp.get(d.ref), RES))) out.push({ severity: 'info', rule: 'i2c-pullup', message: `The I²C line ${n.name} has no pull-up resistor on this board. That is fine if a connected module has its own (most breakout boards do); otherwise add 4.7 kΩ to 3.3 V.`, refs: n.nodes.map((d) => d.ref) });
  }

  // Power inputs left unconnected.
  for (const n of net.nets) {
    if (!/^unconnected-/i.test(n.name)) continue;
    for (const d of n.nodes) if (d.pintype.startsWith('power_in')) out.push({ severity: 'error', rule: 'power-pin-open', message: `${d.ref} pin ${d.pinfunction || d.pin} is a power pin but is not connected.`, refs: [d.ref] });
  }
  return out;
}

/** A plain description of what a net connects, for "explain this connection". */
export function describeNet(net: Netlist, name: string): string | undefined {
  const n = net.nets.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (!n) return undefined;
  const comp = new Map(net.components.map((c) => [c.ref, c]));
  const parts = n.nodes.map((d) => `${d.ref} (${comp.get(d.ref)?.value ?? '?'}) pin ${d.pin}${d.pinfunction ? ` ${d.pinfunction}` : ''}`);
  const role = isGround(n.name) ? 'the common ground (0 V) every part returns its current through' : POWER_NAME.test(n.name) ? `a supply rail (${n.name})` : /SDA|SCL/i.test(n.name) ? 'part of an I²C bus (SDA carries data, SCL the clock)' : 'a signal';
  return `${n.name} is ${role}. It joins ${parts.length} pin${parts.length === 1 ? '' : 's'}: ${parts.join('; ')}.`;
}

