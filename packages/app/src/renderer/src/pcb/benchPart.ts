/**
 * A board from the PCB Designer as a part for the workbench: its 3D model (boardModel.ts, written as a
 * GLB the part carries), its connector pins where a jumper wire's end goes, its mounting holes as
 * M3 fastening points, and its own parts wired as the simulator's parts (resistors, LEDs, buttons…),
 * so the board works on the bench as it would for real.
 *
 * A straight 2.54 mm header on the back of the board makes legs that push into the breadboard (the
 * part's frame then has those legs along x with their tips at y = 0, as every plugging part has).
 * Otherwise the board lies on the table and takes jumper wires.
 */
import * as THREE from 'three';
import { boardOnBench, parseCustomPart, PART_FORMAT, PART_SCHEMA_VERSION, slug, type BoardBench, type CustomPart, type PartMount, type PartPin } from '@tariro-studio/core';
import { buildBoardModel, exportBoardGlb, pinTips, type BoardData } from './boardModel';

/** The most an imported model may be (base64 characters, as a part's asset holds it). */
const MAX_ASSET_CHARS = 4_150_000;
/** Texture densities tried, finest first, until the model fits. */
const DENSITIES = [10, 7, 5, 3.5];

/** A part id that stays the same for one PCB project, so a new version replaces the old one in the library. */
export function boardPartId(project: { id: string; name: string }): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < project.id.length; i++) h = Math.imul(h ^ project.id.charCodeAt(i), 0x01000193) >>> 0;
  return `pcb-${slug(project.name)}-${h.toString(36).padStart(7, '0').slice(-6)}`;
}

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const nextVersion = (v: string) => {
  const [a = 1, b = 0] = v.split('.').map(Number);
  return `${a}.${b + 1}.0`;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface BoardPartResult {
  part: CustomPart;
  /** What the learner should know: parts not simulated, pins left out, the legs. */
  notes: string[];
}

/** Make (or make a new version of) the workbench part for a board. */
export async function boardBenchPart(project: { id: string; name: string }, data: BoardData, previous?: CustomPart): Promise<BoardPartResult> {
  let made: { glb: Uint8Array; frame: Frame; bench: BoardBench; mounts: PartMount[] } | undefined;
  for (const ppm of DENSITIES) {
    const model = await buildBoardModel(data, { pxPerMm: ppm, maxTexture: 2048, forExport: true });
    try {
      const bench: BoardBench = model.facts ? boardOnBench(model.facts) : { pins: [], elements: [], joins: [], simulated: [], notSimulated: [], pinsLeftOut: 0 };
      const tips = pinTips(model, bench.pins);
      const box = new THREE.Box3().setFromObject(model.root);
      const frame = frameFor(model.facts?.footprints ?? [], bench, tips, box, model.board);
      const origin = new THREE.Vector3((model.board.min.x + model.board.max.x) / 2, model.board.min.y, (model.board.min.z + model.board.max.z) / 2);
      const anchors = bench.pins.flatMap((p, i) => {
        const t = tips.get(p.id);
        return t ? [{ name: `pin_${p.id}`, at: t.at, extras: { pin: p.name, number: i + 1, kind: p.side === 'top' ? 'board_pin' : 'board_pin_down', net: p.net, direction: [t.dir.x, t.dir.y, t.dir.z] } }] : [];
      });
      const mounts = mountingHoles(model.facts?.footprints ?? [], model.board, frame);
      const glb = await exportBoardGlb(model, origin, anchors, {
        part: project.name,
        variant: 'PCB Designer',
        units: 'metres',
        origin: 'centre of the board outline, on the bottom face of the board',
        electrical: { simulated: bench.simulated, not_simulated: bench.notSimulated },
      });
      made = { glb, frame, bench, mounts };
      if (Math.ceil(glb.length / 3) * 4 <= MAX_ASSET_CHARS) break;
    } finally {
      model.dispose();
    }
  }
  if (!made) throw new Error('The board could not be made into a part.');
  const data64 = base64(made.glb);
  if (data64.length > MAX_ASSET_CHARS)
    throw new Error(`This board's 3D model is ${(made.glb.length / 1e6).toFixed(1)} MB; a workbench part can carry about 3 MB. Turn off the 3D models of the biggest parts (in the PCB editor, the footprint's 3D Models tab) and try again.`);

  const { frame, bench, mounts } = made;
  const pins: PartPin[] = bench.pins.flatMap((p) => {
    const at = frame.pins.get(p.id);
    return at ? [{ id: p.id, name: p.name, role: p.role, position: at }] : [];
  });
  const notes: string[] = [];
  if (bench.notSimulated.length) notes.push(`Not simulated on the bench: ${bench.notSimulated.join(', ')} (the simulator models resistors, LEDs, buttons, switches, potentiometers, buzzers, light sensors, batteries and motors).`);
  if (bench.pinsLeftOut) notes.push(`${bench.pinsLeftOut} connector pins were left out: a part has at most ${pins.length}.`);
  if (!pins.length) notes.push('The board has no connectors (J1, P1…) or test points, so there is nothing to wire it by. Add a pin header in the schematic to connect it.');
  if (frame.plug) notes.push(`${frame.plug.ref} on the back of the board pushes into the breadboard.`);
  const now = new Date().toISOString();
  const w = (made.frame.size[0] ?? 0).toFixed(0);
  const d = (made.frame.size[2] ?? 0).toFixed(0);
  const part: CustomPart = {
    format: PART_FORMAT,
    schemaVersion: PART_SCHEMA_VERSION,
    id: previous?.id ?? boardPartId(project),
    name: project.name.slice(0, 60) || 'My board',
    category: 'pcb',
    version: previous ? nextVersion(previous.version) : '1.0.0',
    description: [`A circuit board designed in the PCB Designer (${project.name}).`, bench.simulated.length ? `On the bench its ${bench.simulated.join(', ')} work as the real parts would.` : '', ...notes].filter(Boolean).join(' ').slice(0, 2000),
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
    dimensions: frame.dimensions,
    shapes: [
      {
        id: 'board',
        name: 'Circuit board',
        shape: 'mesh',
        size: frame.size,
        position: frame.position,
        rotation: [0, frame.turn, 0],
        scale: [1, 1, 1],
        colour: '#ffffff',
        material: 'pcb',
        opacity: 1,
        texture: 'none',
        asset: 'board',
      },
    ],
    assets: [{ id: 'board', name: `${slug(project.name)}.glb`, mime: 'model/gltf-binary', data: data64 }],
    pins,
    ...(frame.plug ? { plug: { pins: frame.plug.pins, depth: frame.plug.depth } } : {}),
    mounts,
    behaviour: bench.elements.length || bench.joins.length ? { model: 'circuit', parts: bench.elements, joins: bench.joins, board: project.name.slice(0, 120) } : { model: 'none' },
    properties: { Board: `${w} × ${d} mm`, 'PCB project': project.name.slice(0, 200), ...(bench.simulated.length ? { Simulated: bench.simulated.join(', ').slice(0, 200) } : {}) },
    publish: { state: 'private' },
  };
  const checked = parseCustomPart(part);
  if (!checked.ok) throw new Error(checked.message);
  return { part: checked.part, notes };
}

// ───────────────────────── the part's frame (mm, Y up, origin in the middle of its footprint on the table)

interface Frame {
  /** The model's box (mm) before turning, and where its centre goes and how far it turns (degrees about y). */
  size: [number, number, number];
  position: [number, number, number];
  turn: number;
  dimensions: [number, number, number];
  pins: Map<string, [number, number, number]>;
  /** Model frame (metres) → part frame (mm). */
  toPart(p: THREE.Vector3): [number, number, number];
  plug?: { ref: string; pins: string[]; depth: number };
}

function frameFor(footprints: ReadonlyArray<{ ref: string; lib: string; side: 'top' | 'bottom' }>, bench: BoardBench, tips: ReturnType<typeof pinTips>, box: THREE.Box3, board: THREE.Box3): Frame {
  const size = box.getSize(new THREE.Vector3()).multiplyScalar(1000);
  const centre = box.getCenter(new THREE.Vector3());
  // A straight 1×N header on the back of the board, 2.54 mm pitch: the board's legs.
  const header = footprints.find((f) => f.side === 'bottom' && /PinHeader_1x\d+_P2\.54mm_Vertical/.test(f.lib) && bench.pins.some((p) => p.ref === f.ref));
  const legs = header ? bench.pins.filter((p) => p.ref === header.ref && tips.has(p.id)) : [];
  let toPart: (p: THREE.Vector3) => [number, number, number];
  let turn = 0;
  let plug: Frame['plug'];
  if (header && legs.length >= 2) {
    const first = tips.get(legs[0]!.id)!.at;
    const last = tips.get(legs[legs.length - 1]!.id)!.at;
    const theta = Math.atan2(last.z - first.z, last.x - first.x);
    const mid = new THREE.Vector3().addVectors(first, last).multiplyScalar(0.5);
    const tipY = Math.min(...legs.map((p) => tips.get(p.id)!.at.y));
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    toPart = (p) => {
      const x = (p.x - mid.x) * 1000;
      const z = (p.z - mid.z) * 1000;
      return [r2(x * c + z * s), r2((p.y - tipY) * 1000), r2(-x * s + z * c)];
    };
    turn = r2((theta * 180) / Math.PI);
    // The legs below the header's plastic (2.54 mm) go into the holes.
    plug = { ref: header.ref, pins: legs.map((p) => p.id), depth: r2(Math.max(2, Math.min(8, (board.min.y - tipY) * 1000 - 2.54))) };
  } else toPart = (p) => [r2((p.x - centre.x) * 1000), r2((p.y - box.min.y) * 1000), r2((p.z - centre.z) * 1000)];
  const pins = new Map<string, [number, number, number]>();
  for (const [id, t] of tips) pins.set(id, toPart(t.at));
  const turned = Math.abs(Math.sin((turn * Math.PI) / 180)) > 0.7;
  return {
    size: [r2(size.x), r2(size.y), r2(size.z)],
    position: toPart(centre),
    turn,
    dimensions: [r2(turned ? size.z : size.x), r2(size.y), r2(turned ? size.x : size.z)],
    pins,
    toPart,
    ...(plug ? { plug } : {}),
  };
}

/** The board's mounting holes, as M3 (or M2) fastening points on its top face. */
function mountingHoles(footprints: ReadonlyArray<{ ref: string; lib: string; boardOnly: boolean; pads: ReadonlyArray<{ x: number; y: number; drill: number }> }>, board: THREE.Box3, frame: Frame): PartMount[] {
  const out: PartMount[] = [];
  for (const f of footprints) {
    if (!/MountingHole/i.test(f.lib) || out.length >= 32) continue;
    const pad = f.pads.find((p) => p.drill > 0) ?? f.pads[0];
    if (!pad) continue;
    const m2 = pad.drill > 0 && pad.drill < 2.8;
    const id = `hole-${slug(f.ref || String(out.length + 1))}`.slice(0, 40);
    if (out.some((m) => m.id === id)) continue;
    out.push({ id, name: `${f.ref || 'Hole'} (${m2 ? 'M2' : 'M3'})`.slice(0, 40), kind: m2 ? 'screw-m2' : 'screw-m3', position: frame.toPart(new THREE.Vector3(pad.x / 1000, board.max.y, pad.y / 1000)), normal: [0, 1, 0] });
  }
  return out;
}
