/**
 * 3D models in and out of the Part Creator, with three.js's own loaders and exporters:
 * - out: a part as GLB or glTF (metres, as glTF expects) or OBJ (millimetres);
 * - in: a GLB, a glTF with its data inside it, or an OBJ, kept in the part as a GLB.
 */
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { slug, type CustomPart, type PartAsset } from '@tariro-studio/core';
import { buildPartObject } from '../bench/customPartModel';

export type ExportFormat = 'glb' | 'gltf' | 'obj';
/** The largest model a part keeps (decoded). */
export const MAX_MODEL_BYTES = 3_000_000;

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** The part's model, without its pin markers, in a file other programs (and 3D printers' slicers) open. */
export async function exportModel(def: CustomPart, format: ExportFormat): Promise<{ fileName: string; bytes: Uint8Array }> {
  const obj = buildPartObject(def);
  await obj.ready;
  for (const pin of obj.pins.values()) pin.removeFromParent();
  const name = `${slug(def.name)}-${def.version}`;
  try {
    if (format === 'obj') {
      obj.group.updateMatrixWorld(true);
      const text = new OBJExporter().parse(obj.group);
      return { fileName: `${name}.obj`, bytes: new TextEncoder().encode(`# ${def.name} ${def.version} (Tariro Studio Part Creator), millimetres\n${text}`) };
    }
    // glTF is in metres.
    const root = new THREE.Group();
    root.name = def.name;
    root.scale.setScalar(0.001);
    root.add(obj.group);
    root.updateMatrixWorld(true);
    const out = await new GLTFExporter().parseAsync(root, { binary: format === 'glb' });
    const bytes = out instanceof ArrayBuffer ? new Uint8Array(out) : new TextEncoder().encode(JSON.stringify(out));
    return { fileName: `${name}.${format}`, bytes };
  } finally {
    obj.dispose();
  }
}

/** Read a model file into a part's asset (as GLB) and its size (mm). */
export async function importModel(file: { name: string; bytes: Uint8Array }, id: string): Promise<{ asset: PartAsset; size: [number, number, number] }> {
  const ext = file.name.split('.').pop()?.toLowerCase();
  let scene: THREE.Object3D;
  let toMm = 1000;
  try {
    if (ext === 'glb' || ext === 'gltf') {
      const buffer = ext === 'glb' ? file.bytes.slice().buffer : new TextDecoder().decode(file.bytes);
      if (ext === 'gltf' && /"uri"\s*:\s*"(?!data:)/.test(buffer as string)) throw new Error('This glTF keeps its data in other files. Export it as a single GLB file (or a glTF with embedded data) and import that.');
      const gltf = await new GLTFLoader().parseAsync(buffer as ArrayBuffer | string, '');
      scene = gltf.scene;
    } else if (ext === 'obj') {
      scene = new OBJLoader().parse(new TextDecoder().decode(file.bytes));
      toMm = 1;
    } else throw new Error('Import a GLB, glTF or OBJ model.');
  } catch (e) {
    throw e instanceof Error && /GLB|glTF|OBJ/.test(e.message) ? e : new Error(`This model could not be read (${e instanceof Error ? e.message : String(e)}).`);
  }
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  if (box.isEmpty()) throw new Error('This model has nothing in it to show.');
  const raw = box.getSize(new THREE.Vector3());
  // An OBJ in metres (a model under 2 units across) is taken as metres.
  if (toMm === 1 && Math.max(raw.x, raw.y, raw.z) < 2) toMm = 1000;
  const mm = raw.multiplyScalar(toMm);
  const size = [mm.x, mm.y, mm.z].map((v) => Math.min(2000, Math.max(0.5, Math.round(v * 10) / 10))) as [number, number, number];
  const glb = await new GLTFExporter().parseAsync(scene, { binary: true });
  const bytes = new Uint8Array(glb as ArrayBuffer);
  if (bytes.length > MAX_MODEL_BYTES) throw new Error(`This model is ${(bytes.length / 1e6).toFixed(1)} MB; a part can carry up to ${MAX_MODEL_BYTES / 1e6} MB. Simplify it (fewer polygons, smaller textures) and import it again.`);
  return { asset: { id, name: file.name.slice(0, 120), mime: 'model/gltf-binary', data: toBase64(bytes) }, size };
}

/** An image for a texture (PNG or JPEG), kept in the part. */
export async function importImage(file: { name: string; bytes: Uint8Array }, id: string): Promise<PartAsset> {
  const ext = file.name.split('.').pop()?.toLowerCase();
  const mime = ext === 'png' ? 'image/png' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : undefined;
  if (!mime) throw new Error('Use a PNG or JPEG image for a texture.');
  if (file.bytes.length > 1_500_000) throw new Error('This image is too big for a texture (1.5 MB at most). Make it smaller and try again.');
  return { id, name: file.name.slice(0, 120), mime, data: toBase64(file.bytes) };
}

/** Pick a file from the device (the system's file picker). */
export function pickFile(accept: string): Promise<{ name: string; bytes: Uint8Array } | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = async () => {
      const f = input.files?.[0];
      resolve(f ? { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) } : null);
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}
