/**
 * The board as a 3D model that looks made: the PCB engine's glTF (the board body, the pads and the
 * parts' own 3D models) with the board's surfaces painted from its real layer drawings, in the way the
 * tariro-workbench-parts skill builds its boards:
 *
 * - one texture set per side, drawn from the copper, solder mask and silkscreen drawings: copper under
 *   the mask reads as a slightly lighter shade of the mask (not as metal), tracks and silkscreen are
 *   raised in the normal map, exposed pads are tin (or gold, or bare copper) with a metallic map, the
 *   mask has a faint grain and a satin finish, and the silkscreen is rougher than the mask;
 * - the board edge is FR-4, the pads and plated holes tinned metal;
 * - solder fillets with cut lead ends under each through-hole pad of a fitted part;
 * - parts with no 3D model of their own get Tariro's (ownBoard.ts); as a workbench part, a module
 *   whose pads sit in 2.54 mm rows (the ESP32 DevKitC) gets black pin sockets for the real one instead.
 *
 * With no engine (online, or a computer without it) the board is made here too: the same drawings,
 * cut and drilled by ownBoard.ts.
 *
 * The same model is shown in the PCB Designer's 3D view and exported (GLB, metres, Y up, front +Z, the
 * skill's output contract with `pin_*` anchors) as a part for the workbench.
 *
 * Frame: the engine's: metres, x right, y up from the board's bottom face, z = the editor's y (down
 * the screen), so 1 mm in the editor is 0.001 here.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pcbLayout as B, readBoard, type BoardBenchPin, type BoardFacts, type BoardFootprint, type PadFinish } from '@tariro-studio/core';
import { bareBoard, partBodies } from './ownBoard';

export interface BoardData {
  /** The engine's model; without one the board is made here. */
  glb?: Uint8Array;
  /** Layer drawings by canonical name (F.Cu, B.Cu, F.Mask, B.Mask, F.SilkS, B.SilkS). */
  layers: Record<string, string>;
  /** The .kicad_pcb text. */
  board: string;
}

export interface BoardModel {
  root: THREE.Group;
  /** Each part's node, named by its reference (R1, D2…). */
  partNodes: THREE.Object3D[];
  facts: BoardFacts | null;
  /** The board body: x/z its outline's extent, y from its bottom face to its top. */
  board: THREE.Box3;
  dispose(): void;
}

export interface BoardModelOptions {
  /** Texture density (pixels per millimetre) and the largest texture side. */
  pxPerMm?: number;
  maxTexture?: number;
  /** Textures to be written into a GLB (JPEG) rather than only shown. */
  forExport?: boolean;
}

type RGB = [number, number, number];

/** What a KiCad glTF material is, from its colour, metalness and transparency (when the mesh names do not say). */
export type BoardMaterialKind = 'mask' | 'silk' | 'metal' | 'copper' | 'substrate' | 'other';
export function classifyMaterial(m: { color: THREE.Color; metalness: number; opacity: number; transparent: boolean }): BoardMaterialKind {
  const { r, g, b } = m.color;
  const light = (r + g + b) / 3;
  if (m.metalness > 0.5) return 'metal';
  if (m.transparent && m.opacity < 0.99) return light > 0.85 ? 'silk' : 'mask';
  if (r > 0.55 && g > 0.3 && g < 0.6 && b < 0.3 && r > g && g > b) return 'copper';
  if (Math.abs(r - 0.42) < 0.12 && Math.abs(g - 0.45) < 0.12 && b < 0.4) return 'substrate';
  return 'other';
}

/** Whether a part's material is metal (leads, pins, shields): silvery grey or gold. */
export function looksMetal(c: THREE.Color): boolean {
  const hsl = { h: 0, s: 0, l: 0 };
  c.clone().convertLinearToSRGB().getHSL(hsl);
  if (hsl.s < 0.15 && hsl.l > 0.55) return true;
  return hsl.h > 30 / 360 && hsl.h < 55 / 360 && hsl.s > 0.35 && hsl.l > 0.55 && hsl.l < 0.8;
}

/** The board's own layers in the engine's glTF, by the mesh's name (`<board>_PCB`, `_pad`…). */
type BoardRole = 'body' | 'mask' | 'silk' | 'pad' | 'copper' | 'other';
function roleOf(meshName: string | undefined, mat: THREE.Material): BoardRole {
  const n = (meshName ?? '').toLowerCase();
  if (/_pcb$/.test(n)) return 'body';
  if (/_soldermask$/.test(n)) return 'mask';
  if (/_silkscreen$/.test(n)) return 'silk';
  if (/_pad$/.test(n)) return 'pad';
  if (/_copper$|_inner_copper|_tracks?$|_zones?$|_vias?$/.test(n)) return 'copper';
  if (!(mat instanceof THREE.MeshStandardMaterial)) return 'other';
  const k = classifyMaterial({ color: mat.color, metalness: mat.metalness, opacity: mat.opacity, transparent: mat.transparent });
  return k === 'substrate' ? 'body' : k === 'mask' ? 'mask' : k === 'silk' ? 'silk' : k === 'metal' ? 'pad' : k === 'copper' ? 'copper' : 'other';
}

// ───────────────────────── colours (sRGB 0–255, as the skill picks them from photos)

const FINISH: Record<PadFinish, RGB> = { tin: [198, 196, 190], gold: [214, 178, 98], copper: [204, 128, 84] };
const FINISH_ROUGH: Record<PadFinish, number> = { tin: 0.3, gold: 0.24, copper: 0.34 };
/** Bare laminate, where the mask leaves the board uncovered and there is no copper. */
const FR4: RGB = [186, 172, 120];
const SOLDER: RGB = [206, 206, 202];
const SOCKET: RGB = [24, 24, 26];

const lin = (c: RGB) => new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** Copper under the mask: the mask a little lighter there (+8 to +26 a channel), never metal. */
function underMask(m: RGB): RGB {
  const lift = m[0] + m[1] + m[2] < 120 ? [20, 20, 20] : [16, 24, 12];
  return [Math.min(255, m[0] + lift[0]!), Math.min(255, m[1] + lift[1]!), Math.min(255, m[2] + lift[2]!)];
}
/** Satin mask: deep colours stay glossier; bright ones (red, white) need more roughness or they wash out. */
const maskRoughness = (m: RGB) => (Math.max(...m) > 150 ? 0.6 : 0.5);

// ───────────────────────── painting the board from its layer drawings

interface Raster {
  w: number;
  h: number;
  /** 0–1 coverage per pixel. */
  a: Float32Array;
}

/** The viewBox (mm) of a layer drawing. */
function viewBoxOf(svg: string): { w: number; h: number } | null {
  const m = /viewBox="\s*([-\d.]+)[\s,]+([-\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)"/.exec(svg);
  return m ? { w: Number(m[3]), h: Number(m[4]) } : null;
}

async function rasterise(svg: string | undefined, w: number, h: number, blurPx = 0): Promise<Raster> {
  const a = new Float32Array(w * h);
  if (!svg) return { w, h, a };
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    if (blurPx > 0) g.filter = `blur(${blurPx}px)`;
    g.drawImage(img, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    for (let i = 0; i < w * h; i++) a[i] = d[i * 4 + 3]! / 255;
  } catch {
    // A drawing that cannot be read leaves that layer blank; the board still shows.
  } finally {
    URL.revokeObjectURL(url);
  }
  return { w, h, a };
}

/** Fine value noise (a hash per pixel, lightly smoothed): the mask's grain, never visible as blotches. */
function grain(w: number, h: number, seed: number): Float32Array {
  const out = new Float32Array(w * h);
  let s = seed >>> 0 || 1;
  for (let i = 0; i < out.length; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    out[i] = ((s >>> 0) / 4294967296) * 2 - 1;
  }
  // One box blur pass so single pixels do not sparkle.
  const sm = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let n = 0;
      let c = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          n += out[yy * w + xx]!;
          c++;
        }
      sm[y * w + x] = n / c;
    }
  return sm;
}

function canvasTexture(data: Uint8ClampedArray, w: number, h: number, colour: boolean, forExport: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')!.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  const t = new THREE.CanvasTexture(c);
  // glTF's convention: the first row of the image is v = 0.
  t.flipY = false;
  t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  if (forExport) t.userData['mimeType'] = 'image/jpeg';
  return t;
}

interface SideLook {
  mask: RGB;
  silk: RGB;
  finish: PadFinish;
}

/** One side's colour, normal and roughness/metalness (G/B) textures, from its three layer drawings. */
async function paintSide(layers: { cu?: string | undefined; mask?: string | undefined; silk?: string | undefined }, w: number, h: number, ppm: number, look: SideLook, seed: number, forExport: boolean) {
  const [cu, cuSoft, open, silkRaw] = await Promise.all([
    rasterise(layers.cu, w, h),
    // The mask flows over the copper's edges: the raised tracks are soft-shouldered.
    rasterise(layers.cu, w, h, Math.max(0.6, ppm * 0.07)),
    rasterise(layers.mask, w, h),
    rasterise(layers.silk, w, h),
  ]);
  const n = w * h;
  const noise = grain(w, h, seed);
  const height = new Float32Array(n);
  const colour = new Uint8ClampedArray(n * 4);
  const rm = new Uint8ClampedArray(n * 4);
  const cuM = underMask(look.mask);
  const fin = FINISH[look.finish];
  const mr = maskRoughness(look.mask);
  for (let i = 0; i < n; i++) {
    const c = cu.a[i]!;
    const m = open.a[i]!;
    // Silkscreen is never printed on pads (the fab clips it to the mask).
    const s = silkRaw.a[i]! * (1 - m);
    const g = noise[i]!;
    const masked = mix(look.mask, cuM, c);
    const bare = mix(FR4, fin, c);
    let col = mix(masked, bare, m);
    col = mix(col, look.silk, s);
    const k = 1 + g * (m > 0.5 ? 0.012 : 0.022);
    colour[i * 4] = col[0] * k;
    colour[i * 4 + 1] = col[1] * k;
    colour[i * 4 + 2] = col[2] * k;
    colour[i * 4 + 3] = 255;
    const roughMasked = mr - c * 0.06;
    const roughOpen = c > 0.5 ? FINISH_ROUGH[look.finish] : 0.8;
    let rough = roughMasked + (roughOpen - roughMasked) * m;
    rough += (0.86 - rough) * s;
    rough += g * 0.03;
    rm[i * 4] = 255;
    rm[i * 4 + 1] = Math.max(0.05, Math.min(1, rough)) * 255;
    rm[i * 4 + 2] = c * m * (1 - s) * 255;
    rm[i * 4 + 3] = 255;
    // Mask thickness, tracks under it, ink on top, solder on the pads.
    height[i] = 0.3 * (1 - m) + 0.5 * cuSoft.a[i]! * (1 - m) + 0.35 * s + 0.12 * c * m + g * 0.02;
  }
  // Normals from the height (glTF/OpenGL convention for v down the image: G = −dh/drow).
  const normal = new Uint8ClampedArray(n * 4);
  const strength = ppm * 0.09;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const hx = height[y * w + Math.min(w - 1, x + 1)]! - height[y * w + Math.max(0, x - 1)]!;
      const hy = height[Math.min(h - 1, y + 1) * w + x]! - height[Math.max(0, y - 1) * w + x]!;
      let nx = -hx * strength;
      let ny = -hy * strength;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      normal[i * 4] = (nx * 0.5 + 0.5) * 255;
      normal[i * 4 + 1] = (ny * 0.5 + 0.5) * 255;
      normal[i * 4 + 2] = (nz * 0.5 + 0.5) * 255;
      normal[i * 4 + 3] = 255;
    }
  return {
    map: canvasTexture(colour, w, h, true, forExport),
    normalMap: canvasTexture(normal, w, h, false, forExport),
    roughMetal: canvasTexture(rm, w, h, false, forExport),
    roughness: mr,
  };
}

// ───────────────────────── the board body: top, bottom and edge, with planar UVs

/**
 * The board body split into its top face, bottom face and edge (with the holes' walls), each a group of
 * its own, and the faces given planar UVs over the layer drawings' area.
 */
function splitBody(pieces: ReadonlyArray<{ geometry: THREE.BufferGeometry; matrix: THREE.Matrix4 }>, uv: (x: number, z: number) => [number, number], midY: number): THREE.BufferGeometry {
  const buckets: number[][] = [[], [], []];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  const e = new THREE.Vector3();
  for (const piece of pieces) {
    const g = (piece.geometry.index ? piece.geometry.toNonIndexed() : piece.geometry.clone()).applyMatrix4(piece.matrix);
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    for (let t = 0; t < pos.count / 3; t++) {
      a.fromBufferAttribute(pos, t * 3);
      b.fromBufferAttribute(pos, t * 3 + 1);
      c.fromBufferAttribute(pos, t * 3 + 2);
      nrm.subVectors(b, a).cross(e.subVectors(c, a));
      if (nrm.lengthSq() === 0) continue;
      nrm.normalize();
      // Flat faces are the top or the bottom by their height against the whole board's middle (the
      // engine splits the body into many pieces, and its winding is not to be trusted).
      const gi = Math.abs(nrm.y) > 0.8 ? ((a.y + b.y + c.y) / 3 > midY ? 0 : 1) : 2;
      // The top faces up and the bottom down, so neither is culled.
      const order = gi < 2 && nrm.y > 0 !== (gi === 0) ? [a, c, b] : [a, b, c];
      for (const v of order) buckets[gi]!.push(v.x, v.y, v.z);
    }
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  const P: number[] = [];
  const UV: number[] = [];
  let start = 0;
  buckets.forEach((list, gi) => {
    for (let i = 0; i < list.length; i += 3) {
      const x = list[i]!;
      const y = list[i + 1]!;
      const z = list[i + 2]!;
      P.push(x, y, z);
      if (gi < 2) UV.push(...uv(x, z));
      else UV.push((x + z) * 400, y * 400);
    }
    out.addGroup(start, list.length / 3, gi);
    start += list.length / 3;
  });
  out.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  // Flat faces and a sharp edge: per-face normals are right for a board.
  out.computeVertexNormals();
  return out;
}

/** A mesh's geometry moved by `matrix`, with only positions and normals, indexed (so many can be merged into one). */
function plainGeometry(src: THREE.BufferGeometry, matrix: THREE.Matrix4): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', (src.getAttribute('position') as THREE.BufferAttribute).clone());
  const n = src.getAttribute('normal');
  if (n instanceof THREE.BufferAttribute) g.setAttribute('normal', n.clone());
  const index = src.getIndex();
  g.setIndex(index ? Array.from(index.array as ArrayLike<number>) : Array.from({ length: g.getAttribute('position').count }, (_, i) => i));
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  g.applyMatrix4(matrix);
  return g;
}

/** After a mirroring transform (a negative scale), turn every triangle back to face outwards. */
function flipWinding(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const index = g.getIndex();
  if (index) {
    for (let i = 0; i < index.count; i += 3) {
      const t = index.getX(i + 1);
      index.setX(i + 1, index.getX(i + 2));
      index.setX(i + 2, t);
    }
    index.needsUpdate = true;
  }
  return g;
}

// ───────────────────────── solder fillets and sockets

/** A solder fillet (a concave cone) with the cut lead in it, pointing +y from y = 0 (mm). */
function filletGeometry(padR: number, leadR: number): THREE.BufferGeometry {
  const h = 0.45 + padR * 0.35;
  const pts: THREE.Vector2[] = [];
  const steps = 7;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    // Concave meniscus: wide and low at the pad, wetting up the lead.
    const r = leadR + (padR - leadR) * Math.pow(1 - t, 2.2);
    pts.push(new THREE.Vector2(r, h * t));
  }
  // The clipped lead end above the solder, with a little bevel.
  pts.push(new THREE.Vector2(leadR * 0.96, h + 0.7), new THREE.Vector2(leadR * 0.7, h + 0.82), new THREE.Vector2(0.001, h + 0.84));
  pts.unshift(new THREE.Vector2(0.001, 0), new THREE.Vector2(padR, 0));
  return new THREE.LatheGeometry(pts, 18);
}

/** Pads in straight rows 2.54 mm apart (a module's or socket's two rows), each row's pads in order. */
function padRows(fp: BoardFootprint): BoardFootprint['pads'][] {
  const pads = fp.pads.filter((p) => p.kind === 'thru_hole');
  const rows: BoardFootprint['pads'][] = [];
  for (const axis of ['x', 'y'] as const) {
    const other = axis === 'x' ? 'y' : 'x';
    const lines = new Map<number, BoardFootprint['pads']>();
    for (const p of pads) {
      const key = Math.round(p[other] * 10);
      lines.set(key, [...(lines.get(key) ?? []), p]);
    }
    for (const line of lines.values()) {
      if (line.length < 3) continue;
      line.sort((a, b) => a[axis] - b[axis]);
      const evenly = line.every((p, i) => i === 0 || Math.abs(p[axis] - line[i - 1]![axis] - 2.54) < 0.05);
      if (evenly) rows.push(line);
    }
  }
  return rows;
}

/** A black 2.54 mm pin socket over a row of pads (mm, on the board's top at y = 0), with an opening per pin. */
function socketGeometry(row: BoardFootprint['pads']): { body: THREE.BufferGeometry; holes: THREE.BufferGeometry } {
  const first = row[0]!;
  const last = row[row.length - 1]!;
  const along = new THREE.Vector2(last.x - first.x, last.y - first.y);
  const len = along.length() + 2.54;
  const angle = Math.atan2(along.y, along.x);
  const H = 8.5;
  const body = new THREE.BoxGeometry(len, H, 2.54);
  body.translate(0, H / 2, 0);
  const holes: THREE.BufferGeometry[] = [];
  for (let i = 0; i < row.length; i++) {
    const hole = new THREE.PlaneGeometry(1.05, 1.05);
    hole.rotateX(-Math.PI / 2);
    hole.translate(-len / 2 + 1.27 + i * 2.54, H + 0.02, 0);
    holes.push(hole);
  }
  const place = new THREE.Matrix4().makeRotationY(-angle).setPosition((first.x + last.x) / 2, 0, (first.y + last.y) / 2);
  body.applyMatrix4(place);
  const merged = mergeGeometries(holes)!;
  merged.applyMatrix4(place);
  for (const h of holes) h.dispose();
  return { body, holes: merged };
}

// ───────────────────────── parts' own materials

/**
 * A part's material: its model's colour kept; plastic and ceramic made dielectric when the model does
 * not say (glTF then means metal). Metal-coloured meshes are metal only when they are thin (leads, pins):
 * a fat gold-beige body is a resistor's paint, not brass.
 */
function partMaterial(src: THREE.MeshStandardMaterial, metalGiven: boolean, thin: boolean): THREE.Material {
  const m = src.clone();
  if (!metalGiven) {
    const hsl = { h: 0, s: 0, l: 0 };
    m.color.clone().convertLinearToSRGB().getHSL(hsl);
    const silver = hsl.s < 0.15;
    const metal = looksMetal(m.color) && (thin || silver);
    m.metalness = metal ? 1 : 0;
    m.roughness = metal ? 0.3 : 0.48;
  }
  m.envMapIntensity = 0.9;
  return m;
}

/** Smooth shading on curved part bodies, sharp at real edges (the skill's 38° crease), indexed again to stay small. */
function creased(g: THREE.BufferGeometry): THREE.BufferGeometry {
  if (!g.getAttribute('position') || g.getAttribute('position').count > 200_000) return g;
  // three's crease helper matches corners to 0.01 units: in metres that is a whole centimetre, which
  // makes every face of a small part flat. Work in millimetres (as the parts skill does), then scale back.
  const big = g.clone().scale(1000, 1000, 1000);
  const c = toCreasedNormals(big, (38 * Math.PI) / 180);
  big.dispose();
  for (const name of Object.keys(c.attributes)) if (name !== 'position' && name !== 'normal') c.deleteAttribute(name);
  const out = mergeVertices(c, 1e-4);
  c.dispose();
  out.scale(0.001, 0.001, 0.001);
  return out;
}

/** Names of the glTF materials that state their metalness (the rest default to metal in glTF). */
function materialsWithMetalness(glb: Uint8Array): Set<string> {
  try {
    const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
    const len = view.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + len))) as { materials?: Array<{ name?: string; pbrMetallicRoughness?: { metallicFactor?: number } }> };
    return new Set((json.materials ?? []).filter((m) => m.pbrMetallicRoughness?.metallicFactor !== undefined).map((m) => m.name ?? ''));
  } catch {
    return new Set();
  }
}

// ───────────────────────── building it

async function engineScene(glb: Uint8Array) {
  const buffer = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer;
  const gltf = await new GLTFLoader().parseAsync(buffer, '');
  const json = gltf.parser.json as { meshes?: Array<{ name?: string }> };
  const meshName = (o: THREE.Object3D): string | undefined => {
    const assoc = gltf.parser.associations.get(o) as { meshes?: number } | undefined;
    return assoc?.meshes !== undefined ? json.meshes?.[assoc.meshes]?.name : undefined;
  };
  return { scene: gltf.scene as THREE.Group, metalGiven: materialsWithMetalness(glb), meshName };
}

export async function buildBoardModel(data: BoardData, opts: BoardModelOptions = {}): Promise<BoardModel> {
  let facts: BoardFacts | null;
  try {
    facts = readBoard(data.board);
  } catch {
    facts = null;
  }
  const view = B.buildBoardView(B.parseBoard(data.board));
  const { scene, metalGiven, meshName } = data.glb ? await engineScene(data.glb) : { scene: bareBoard(view), metalGiven: new Set<string>(), meshName: (o: THREE.Object3D) => o.name };
  scene.updateMatrixWorld(true);
  const refs = new Set((facts?.footprints ?? []).map((f) => f.ref));
  const partNodes: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if (o !== scene && (refs.has(o.name) || (!refs.size && /^[A-Z]{1,4}\d+[A-Z]?$/.test(o.name)))) partNodes.push(o);
  });
  const partSet = new Set(partNodes);
  const inPart = (o: THREE.Object3D) => {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (partSet.has(p)) return true;
    return false;
  };

  const root = new THREE.Group();
  root.name = 'board';
  const owned: { geometries: THREE.BufferGeometry[]; materials: THREE.Material[]; textures: THREE.Texture[] } = { geometries: [], materials: [], textures: [] };

  // The board's own meshes, by what they are.
  const body: THREE.Mesh[] = [];
  const pads: THREE.Mesh[] = [];
  const drop: THREE.Mesh[] = [];
  let maskTint: THREE.Color | null = null;
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || inPart(m)) return;
    const mat = Array.isArray(m.material) ? m.material[0]! : m.material;
    const role = roleOf(meshName(m), mat);
    if (role === 'body') body.push(m);
    else if (role === 'pad') pads.push(m);
    else if (role === 'mask' || role === 'silk' || role === 'copper') {
      if (role === 'mask' && !maskTint && mat instanceof THREE.MeshStandardMaterial) maskTint = mat.color.clone();
      drop.push(m);
    }
  });

  // The board's extent: from its body (the outline, cut with its holes).
  const boardBox = new THREE.Box3();
  for (const m of body) boardBox.expandByObject(m);
  if (boardBox.isEmpty()) boardBox.setFromObject(scene);
  const top = boardBox.max.y;
  const bottom = boardBox.min.y;
  const centreMm = { x: ((boardBox.min.x + boardBox.max.x) / 2) * 1000, z: ((boardBox.min.z + boardBox.max.z) / 2) * 1000 };

  // The layer drawings cover the board outline's box exactly; centre them on the body.
  const vb = Object.values(data.layers).map(viewBoxOf).find((v): v is { w: number; h: number } => !!v) ?? { w: (boardBox.max.x - boardBox.min.x) * 1000, h: (boardBox.max.z - boardBox.min.z) * 1000 };
  const ox = centreMm.x - vb.w / 2;
  const oz = centreMm.z - vb.h / 2;
  const maxTex = opts.maxTexture ?? 3072;
  const ppm = Math.max(2, Math.min(opts.pxPerMm ?? 16, maxTex / Math.max(vb.w, vb.h)));
  const tw = Math.max(8, Math.round(vb.w * ppm));
  const th = Math.max(8, Math.round(vb.h * ppm));
  const uv = (x: number, z: number): [number, number] => [(x * 1000 - ox) / vb.w, (z * 1000 - oz) / vb.h];

  const srgb = (c: THREE.Color): RGB => {
    const s = c.clone().convertLinearToSRGB();
    return [s.r * 255, s.g * 255, s.b * 255];
  };
  const defaultMask: RGB = maskTint ? mix(srgb(maskTint as THREE.Color), [24, 96, 58], 0.5) : [24, 96, 58];
  const look = facts?.look;
  const sides = {
    top: { mask: look?.mask.top ?? defaultMask, silk: look?.silk.top ?? ([240, 240, 234] as RGB), finish: look?.finish ?? 'tin' },
    bottom: { mask: look?.mask.bottom ?? defaultMask, silk: look?.silk.bottom ?? ([240, 240, 234] as RGB), finish: look?.finish ?? 'tin' },
  } satisfies Record<string, SideLook>;
  const [topTex, bottomTex] = await Promise.all([
    paintSide({ cu: data.layers['F.Cu'], mask: data.layers['F.Mask'], silk: data.layers['F.SilkS'] }, tw, th, ppm, sides.top, 0x9e3779b9, !!opts.forExport),
    paintSide({ cu: data.layers['B.Cu'], mask: data.layers['B.Mask'], silk: data.layers['B.SilkS'] }, tw, th, ppm, sides.bottom, 0x85ebca6b, !!opts.forExport),
  ]);
  const faceMaterial = (t: typeof topTex, name: string) => {
    const m = new THREE.MeshPhysicalMaterial({
      name,
      map: t.map,
      normalMap: t.normalMap,
      normalScale: new THREE.Vector2(1, 1),
      roughnessMap: t.roughMetal,
      metalnessMap: t.roughMetal,
      roughness: 1,
      metalness: 1,
      clearcoat: 0.22,
      clearcoatRoughness: 0.45,
      envMapIntensity: 0.85,
    });
    owned.textures.push(t.map, t.normalMap, t.roughMetal);
    return m;
  };
  const topMat = faceMaterial(topTex, 'board_top');
  const bottomMat = faceMaterial(bottomTex, 'board_bottom');
  const edgeMat = new THREE.MeshStandardMaterial({ name: 'board_edge_fr4', color: lin(mix(sides.top.mask, FR4, 0.6)), roughness: 0.72, metalness: 0, side: THREE.DoubleSide });
  owned.materials.push(topMat, bottomMat, edgeMat);

  const boardGroup = new THREE.Group();
  boardGroup.name = 'pcb';
  if (body.length) {
    const geo = splitBody(
      body.map((m) => ({ geometry: m.geometry, matrix: m.matrixWorld })),
      uv,
      (top + bottom) / 2,
    );
    owned.geometries.push(geo);
    const mesh = new THREE.Mesh(geo, [topMat, bottomMat, edgeMat]);
    mesh.name = 'pcb_board';
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    boardGroup.add(mesh);
  }
  // Pads and plated holes: tinned (or gold) metal, a hair proud of the painted pads; one mesh.
  const finish = sides.top.finish;
  const padMat = new THREE.MeshStandardMaterial({ name: 'pad_finish', color: lin(FINISH[finish]), metalness: 1, roughness: FINISH_ROUGH[finish], side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  owned.materials.push(padMat);
  if (pads.length) {
    const parts = pads.map((m) => plainGeometry(m.geometry, m.matrixWorld));
    const geo = mergeGeometries(parts)!;
    for (const g of parts) g.dispose();
    owned.geometries.push(geo);
    const mesh = new THREE.Mesh(geo, padMat);
    mesh.name = 'pads';
    mesh.receiveShadow = true;
    boardGroup.add(mesh);
  }
  root.add(boardGroup);

  // The parts, with their models' materials made physical.
  const swapped = new Map<string, THREE.Material>();
  const originals = new Set<THREE.Material>();
  const size = new THREE.Vector3();
  const scale = new THREE.Vector3();
  for (const node of partNodes) {
    if (partNodes.some((p) => p !== node && isAncestor(p, node))) continue;
    // One mesh per material for each part (the engine writes one per CAD face: thousands on a busy board).
    const inverse = node.matrixWorld.clone().invert();
    const byMaterial = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const keep: THREE.Mesh[] = [];
    node.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.computeBoundingBox();
      m.geometry.boundingBox!.getSize(size).multiply(m.getWorldScale(scale));
      const thin = Math.min(size.x, size.y, size.z) < 0.0013;
      if (Array.isArray(m.material) || !(m.material instanceof THREE.MeshStandardMaterial)) {
        keep.push(m);
        return;
      }
      const mat = m.material;
      originals.add(mat);
      const key = `${mat.uuid}|${thin}`;
      let u = swapped.get(key);
      if (!u) {
        u = partMaterial(mat, metalGiven.has(mat.name), thin);
        swapped.set(key, u);
        owned.materials.push(u);
      }
      const rel = inverse.clone().multiply(m.matrixWorld);
      byMaterial.set(u, [...(byMaterial.get(u) ?? []), plainGeometry(m.geometry, rel)]);
    });
    const world = node.matrixWorld.clone();
    const kept = keep.map((m) => ({ m, rel: inverse.clone().multiply(m.matrixWorld) }));
    for (const child of [...node.children]) node.remove(child);
    node.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    for (const { m, rel } of kept) {
      rel.decompose(m.position, m.quaternion, m.scale);
      node.add(m);
    }
    let i = 0;
    for (const [mat, list] of byMaterial) {
      const merged = mergeGeometries(list)!;
      for (const g of list) g.dispose();
      // Faceted models (VRML exports, a face per mesh) get smooth curves and sharp edges.
      const geo = creased(merged);
      if (geo !== merged) merged.dispose();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = `${node.name}_${(mat.name || 'body').replace(/[^A-Za-z0-9_]/g, '_')}_${i++}`;
      mesh.castShadow = mesh.receiveShadow = true;
      node.add(mesh);
    }
    node.removeFromParent();
    world.decompose(node.position, node.quaternion, node.scale);
    root.add(node);
  }
  for (const mat of originals) mat.dispose();

  // Parts the engine has no model for get Tariro's own; on the workbench a module's place is its sockets.
  const engineFitted = new Set(partNodes.map((p) => p.name));
  const socketed = new Set(opts.forExport ? (facts?.footprints ?? []).filter((f) => !engineFitted.has(f.ref) && !f.boardOnly && !f.hasModel && padRows(f).length > 1).map((f) => f.ref) : []);
  const boardOnly = new Set((facts?.footprints ?? []).filter((f) => f.boardOnly).map((f) => f.ref));
  for (const g of await partBodies(view, (f) => !engineFitted.has(f.ref) && !socketed.has(f.ref) && !boardOnly.has(f.ref))) {
    // Seated on the board as it is here, whatever thickness the file says.
    g.position.y = g.position.y > 0 ? top : bottom;
    root.add(g);
    partNodes.push(g);
  }

  const fitted = new Set(partNodes.map((p) => p.name));
  if (facts) {
    // Solder under every through-hole pad of a fitted part, on the side away from the part.
    const fillets: THREE.BufferGeometry[] = [];
    const plastic = new THREE.MeshStandardMaterial({ name: 'socket_pbt', color: lin(SOCKET), roughness: 0.5, metalness: 0 });
    const dark = new THREE.MeshStandardMaterial({ name: 'socket_opening', color: 0x030303, roughness: 0.9, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    let socketsUsed = false;
    for (const fp of facts.footprints) {
      const modelled = fitted.has(fp.ref);
      const rows = !modelled && !fp.boardOnly && !fp.hasModel ? padRows(fp) : [];
      if (!modelled && !rows.length) continue;
      const under = fp.side === 'top';
      for (const p of fp.pads) {
        if (p.kind !== 'thru_hole' || p.drill <= 0) continue;
        const padR = Math.max(p.drill / 2 + 0.2, Math.min(p.size[0], p.size[1]) / 2) * 0.94;
        const leadR = Math.max(0.22, Math.min(p.drill / 2 - 0.08, 0.5));
        const f = filletGeometry(padR, leadR);
        f.scale(0.001, under ? -0.001 : 0.001, 0.001);
        if (under) flipWinding(f);
        f.translate(p.x / 1000, under ? bottom : top, p.y / 1000);
        fillets.push(f);
      }
      if (!rows.length) continue;
      // A module with no model of its own plugs into black pin sockets, one per row of its pads.
      const group = new THREE.Group();
      group.name = fp.ref;
      for (const row of rows) {
        const s = socketGeometry(row);
        for (const g of [s.body, s.holes]) {
          g.scale(0.001, under ? 0.001 : -0.001, 0.001);
          if (!under) flipWinding(g);
          g.translate(0, under ? top : bottom, 0);
          owned.geometries.push(g);
        }
        const bodyMesh = new THREE.Mesh(s.body, plastic);
        bodyMesh.name = 'socket_body';
        bodyMesh.castShadow = bodyMesh.receiveShadow = true;
        const holes = new THREE.Mesh(s.holes, dark);
        holes.name = 'socket_openings';
        group.add(bodyMesh, holes);
      }
      socketsUsed = true;
      root.add(group);
      partNodes.push(group);
    }
    if (socketsUsed) owned.materials.push(plastic, dark);
    else {
      plastic.dispose();
      dark.dispose();
    }
    if (fillets.length) {
      const geo = mergeGeometries(fillets)!;
      for (const f of fillets) f.dispose();
      const mat = new THREE.MeshStandardMaterial({ name: 'solder', color: lin(SOLDER), metalness: 1, roughness: 0.2 });
      owned.geometries.push(geo);
      owned.materials.push(mat);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = 'solder_fillets';
      mesh.castShadow = mesh.receiveShadow = true;
      boardGroup.add(mesh);
    }
  }
  // The engine's own board meshes are all redrawn above: let them go.
  void drop;
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || inPart(m)) return;
    m.geometry.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mat.dispose();
  });

  return {
    root,
    partNodes,
    facts,
    board: boardBox,
    dispose: () => {
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry.dispose();
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mat.dispose();
      });
      for (const g of owned.geometries) g.dispose();
      for (const m of owned.materials) m.dispose();
      for (const t of owned.textures) t.dispose();
    },
  };
}

function isAncestor(a: THREE.Object3D, b: THREE.Object3D): boolean {
  for (let p = b.parent; p; p = p.parent) if (p === a) return true;
  return false;
}

// ───────────────────────── pins for the workbench

export interface PinTip {
  /** Where a jumper wire's end goes (metres, the model's frame). */
  at: THREE.Vector3;
  /** The way the pin points. */
  dir: THREE.Vector3;
}

/**
 * Where each connector pin's tip is: at the top of a straight header (or under the board for one on
 * the back), at the open end of a right-angle header or terminal block, or on the pad itself for a
 * connector with no 3D model.
 */
export function pinTips(model: BoardModel, pins: readonly BoardBenchPin[]): Map<string, PinTip> {
  const out = new Map<string, PinTip>();
  const top = model.board.max.y;
  const bottom = model.board.min.y;
  const boxes = new Map<string, THREE.Box3>();
  const boxOf = (ref: string) => {
    if (boxes.has(ref)) return boxes.get(ref);
    const node = model.partNodes.find((n) => n.name === ref);
    const box = node ? new THREE.Box3().setFromObject(node) : undefined;
    boxes.set(ref, box!);
    return box;
  };
  for (const p of pins) {
    const fp = model.facts?.footprints.find((f) => f.ref === p.ref);
    const at = new THREE.Vector3(p.x / 1000, p.side === 'top' ? top : bottom, p.y / 1000);
    const up = new THREE.Vector3(0, p.side === 'top' ? 1 : -1, 0);
    const box = boxOf(p.ref);
    if (!box || box.isEmpty()) {
      out.set(p.id, { at: at.add(up.clone().multiplyScalar(0.0002)), dir: up });
      continue;
    }
    const horizontal = /Horizontal|Angled|45-Degree|_RA_|Right/i.test(fp?.lib ?? '');
    if (!horizontal) {
      out.set(p.id, { at: new THREE.Vector3(at.x, p.side === 'top' ? box.max.y : box.min.y, at.z), dir: up });
      continue;
    }
    // A right-angle connector: its pins leave along the axis its body reaches furthest from its pads.
    const padsOf = fp?.pads.filter((q) => q.kind !== 'np_thru_hole') ?? [];
    const cx = padsOf.reduce((n, q) => n + q.x, 0) / Math.max(1, padsOf.length) / 1000;
    const cz = padsOf.reduce((n, q) => n + q.y, 0) / Math.max(1, padsOf.length) / 1000;
    const reach = [
      { d: new THREE.Vector3(1, 0, 0), r: box.max.x - cx },
      { d: new THREE.Vector3(-1, 0, 0), r: cx - box.min.x },
      { d: new THREE.Vector3(0, 0, 1), r: box.max.z - cz },
      { d: new THREE.Vector3(0, 0, -1), r: cz - box.min.z },
    ].sort((a, b) => b.r - a.r)[0]!;
    const tip = at.clone();
    if (reach.d.x) tip.x = reach.d.x > 0 ? box.max.x : box.min.x;
    else tip.z = reach.d.z > 0 ? box.max.z : box.min.z;
    tip.y = p.side === 'top' ? top + Math.min(0.0025, (box.max.y - top) / 2) : bottom - Math.min(0.0025, (bottom - box.min.y) / 2);
    out.set(p.id, { at: tip, dir: reach.d });
  }
  return out;
}

// ───────────────────────── writing it as a GLB

/**
 * Smaller meshes for the file (glTF's KHR_mesh_quantization, which three's loader reads natively):
 * positions as 16-bit integers over each mesh's own box, with the mesh's transform scaling them back
 * (one scale for all three axes, so normals stay true), normals as 16-bit, small indices as 16-bit.
 * Changes the model in place: only for a model that is about to be written and thrown away.
 */
function quantize(root: THREE.Object3D): void {
  const done = new Map<THREE.BufferGeometry, { geo: THREE.BufferGeometry; centre: THREE.Vector3; half: number }>();
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
  });
  for (const m of meshes) {
    const src = m.geometry;
    const pos = src.getAttribute('position');
    if (!(pos instanceof THREE.BufferAttribute) || pos.normalized) continue;
    let q = done.get(src);
    if (!q) {
      src.computeBoundingBox();
      const box = src.boundingBox!;
      const centre = box.getCenter(new THREE.Vector3());
      const half = Math.max(1e-9, ...box.getSize(new THREE.Vector3()).toArray()) / 2;
      const geo = new THREE.BufferGeometry();
      const P = new Int16Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        P[i * 3] = Math.round(((pos.getX(i) - centre.x) / half) * 32767);
        P[i * 3 + 1] = Math.round(((pos.getY(i) - centre.y) / half) * 32767);
        P[i * 3 + 2] = Math.round(((pos.getZ(i) - centre.z) / half) * 32767);
      }
      geo.setAttribute('position', new THREE.BufferAttribute(P, 3, true));
      const nrm = src.getAttribute('normal');
      if (nrm instanceof THREE.BufferAttribute) {
        const N = new Int16Array(nrm.count * 3);
        const v = new THREE.Vector3();
        for (let i = 0; i < nrm.count; i++) {
          v.fromBufferAttribute(nrm, i).normalize();
          N[i * 3] = Math.round(v.x * 32767);
          N[i * 3 + 1] = Math.round(v.y * 32767);
          N[i * 3 + 2] = Math.round(v.z * 32767);
        }
        geo.setAttribute('normal', new THREE.BufferAttribute(N, 3, true));
      }
      for (const [name, a] of Object.entries(src.attributes)) if (name !== 'position' && name !== 'normal') geo.setAttribute(name, a);
      const index = src.getIndex();
      if (index) geo.setIndex(pos.count < 65536 ? new THREE.BufferAttribute(Uint16Array.from(index.array as ArrayLike<number>), 1) : index);
      for (const g of src.groups) geo.addGroup(g.start, g.count, g.materialIndex);
      q = { geo, centre, half };
      done.set(src, q);
    }
    m.geometry = q.geo;
    m.updateMatrix();
    const local = m.matrix.clone().multiply(new THREE.Matrix4().compose(q.centre, new THREE.Quaternion(), new THREE.Vector3(q.half, q.half, q.half)));
    local.decompose(m.position, m.quaternion, m.scale);
    m.updateMatrix();
  }
  for (const src of done.keys()) src.dispose();
}

/**
 * The model as a binary glTF, with `pin_*` anchors and the skill's scene extras. The file's origin is
 * `origin` (metres, the model's frame): the board's centre on its bottom face, as `extras.origin` says.
 */
export async function exportBoardGlb(model: BoardModel, origin: THREE.Vector3, anchors: Array<{ name: string; at: THREE.Vector3; extras: Record<string, unknown> }>, extras: Record<string, unknown>): Promise<Uint8Array> {
  const scene = new THREE.Group();
  scene.name = String(extras['part'] ?? 'board');
  scene.userData = extras;
  const holder = new THREE.Group();
  holder.name = 'board_frame';
  holder.position.copy(origin).negate();
  const parent = model.root.parent;
  holder.add(model.root);
  scene.add(holder);
  for (const a of anchors) {
    const o = new THREE.Object3D();
    o.name = a.name;
    o.position.copy(a.at).sub(origin);
    o.userData = a.extras;
    scene.add(o);
  }
  quantize(model.root);
  try {
    const out = (await new GLTFExporter().parseAsync(scene, { binary: true, onlyVisible: true, maxTextureSize: 4096 })) as ArrayBuffer;
    return new Uint8Array(out);
  } finally {
    holder.remove(model.root);
    parent?.add(model.root);
  }
}
