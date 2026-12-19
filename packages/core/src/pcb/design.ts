/**
 * A circuit design as the Electronics Assistant and the "new project" templates describe it: parts
 * from the catalogue, the nets joining their pins, and the board. `generateKicadProject` turns it
 * into real KiCad files; from then on the KiCad files are the project, edited in KiCad.
 */
import { z } from 'zod';
import { findPins, pcbPart, type CataloguePart, type CataloguePin } from './catalogue.js';

const Ref = z.string().regex(/^[A-Z]{1,4}[0-9]{1,4}$/, 'a reference like R1 or U2');
/** "R1.1" (pin number) or "U1.GND" (pin name). */
const PinRef = z.string().regex(/^[A-Z]{1,4}[0-9]{1,4}\.[A-Za-z0-9_+~-]{1,24}$/);
/** KiCad net names: no spaces or quotes. */
export const NetName = z.string().regex(/^[A-Za-z0-9_+\-./]{1,40}$/, 'a net name without spaces');

export const CircuitDesignSchema = z.object({
  name: z.string().min(1).max(80),
  description: z.string().max(2000).optional(),
  parts: z.array(z.object({ ref: Ref, part: z.string().min(1).max(64), value: z.string().max(40).optional() })).max(200),
  nets: z.array(z.object({ name: NetName, pins: z.array(PinRef).min(1).max(200) })).max(400),
  board: z.object({
    /** mm; absent: sized to fit the parts. */
    width: z.number().min(10).max(500).optional(),
    height: z.number().min(10).max(500).optional(),
    layers: z.union([z.literal(2), z.literal(4)]),
    groundPlane: z.boolean(),
    mountingHoles: z.boolean(),
  }),
  /** What the design assumes or leaves to the user (shown with it and written into the schematic). */
  notes: z.array(z.string().max(400)).max(40).optional(),
});
export type CircuitDesign = z.infer<typeof CircuitDesignSchema>;

/** Nets that are power rails: drawn with KiCad power symbols rather than labels. */
export const POWER_NETS = ['GND', '+3V3', '+5V', '+12V', 'VBUS', '+VIN'] as const;
export const isPowerNet = (n: string): boolean => (POWER_NETS as readonly string[]).includes(n);

export interface ResolvedPart {
  ref: string;
  part: CataloguePart;
  value: string;
}
export interface ResolvedNode {
  ref: string;
  pin: CataloguePin;
}
export interface ResolvedDesign {
  design: CircuitDesign;
  parts: ResolvedPart[];
  nets: Array<{ name: string; nodes: ResolvedNode[] }>;
  /** For each "REF.pinNumber", its net. */
  netOf: Map<string, string>;
}

export class DesignError extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join(' '));
    this.name = 'DesignError';
  }
}

/** Check a design against the catalogue and resolve every pin; throws DesignError listing every problem. */
export function resolveDesign(input: unknown): ResolvedDesign {
  const parsed = CircuitDesignSchema.safeParse(input);
  if (!parsed.success) throw new DesignError([z.prettifyError(parsed.error)]);
  const design = parsed.data;
  const problems: string[] = [];
  const parts: ResolvedPart[] = [];
  const byRef = new Map<string, ResolvedPart>();
  for (const p of design.parts) {
    const part = pcbPart(p.part);
    if (!part) problems.push(`${p.ref}: "${p.part}" is not in the component catalogue.`);
    else if (byRef.has(p.ref)) problems.push(`${p.ref} is used twice.`);
    else {
      const r = { ref: p.ref, part, value: p.value ?? part.value };
      parts.push(r);
      byRef.set(p.ref, r);
    }
  }
  const netOf = new Map<string, string>();
  const nets: ResolvedDesign['nets'] = [];
  const names = new Set<string>();
  for (const n of design.nets) {
    if (names.has(n.name)) problems.push(`The net ${n.name} is listed twice; put all its pins in one list.`);
    names.add(n.name);
    const nodes: ResolvedNode[] = [];
    for (const ref of n.pins) {
      const dot = ref.indexOf('.');
      const r = byRef.get(ref.slice(0, dot));
      if (!r) {
        problems.push(`${ref} (net ${n.name}): there is no part ${ref.slice(0, dot)}.`);
        continue;
      }
      const found = findPins(r.part, ref.slice(dot + 1));
      if (!found.length) problems.push(`${ref} (net ${n.name}): ${r.part.name} has no pin "${ref.slice(dot + 1)}".`);
      for (const pin of found) {
        const key = `${r.ref}.${pin.number}`;
        const already = netOf.get(key);
        if (already && already !== n.name) problems.push(`${r.ref} pin ${pin.number} (${pin.name}) is on two nets: ${already} and ${n.name}.`);
        else if (!already) {
          netOf.set(key, n.name);
          nodes.push({ ref: r.ref, pin });
        }
      }
    }
    nets.push({ name: n.name, nodes });
  }
  if (problems.length) throw new DesignError(problems);
  return { design, parts, nets, netOf };
}
