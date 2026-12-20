/**
 * The board in 3D: KiCad's own glTF export of the .kicad_pcb (with the parts' 3D models), orbited
 * with the mouse.
 *
 * KiCad's export has plain flat materials and no lighting of its own, so the viewer gives it a
 * studio: image-based lighting (metal pads and leads reflect), filmic tone mapping, a soft shadow
 * under the board, and physically based materials for the solder mask (clear-coated), copper and
 * finish, silkscreen and the FR-4 edge. It draws only when something changes, which keeps a small
 * computer cool. Clicking a part names it (its reference designator).
 */
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export type View3D = 'top' | 'bottom' | 'iso';
export interface Board3DOptions {
  /** Show the parts' 3D models (off: inspect the bare board, copper and silkscreen). */
  parts: boolean;
}

/** What a KiCad glTF material is, from its colour, metalness and transparency. */
export type BoardMaterialKind = 'mask' | 'silk' | 'metal' | 'copper' | 'substrate' | 'other';

export function classifyMaterial(m: { color: THREE.Color; metalness: number; opacity: number; transparent: boolean }): BoardMaterialKind {
  const { r, g, b } = m.color;
  const light = (r + g + b) / 3;
  if (m.metalness > 0.5) return 'metal';
  if (m.transparent && m.opacity < 0.99) return light > 0.85 ? 'silk' : 'mask';
  // Bare copper (KiCad draws exposed copper orange-brown when there is no finish colour).
  if (r > 0.55 && g > 0.3 && g < 0.6 && b < 0.3 && r > g && g > b) return 'copper';
  // The FR-4 board body: a dull olive.
  if (Math.abs(r - 0.42) < 0.12 && Math.abs(g - 0.45) < 0.12 && b < 0.4) return 'substrate';
  return 'other';
}

/** The solder mask as it looks on a real board: KiCad's hue, deeper and richer than its export's flat colour. */
export function richMask(c: THREE.Color): THREE.Color {
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  return new THREE.Color().setHSL(hsl.h, Math.min(1, hsl.s * 1.3), hsl.l * 0.55);
}

/** Whether a part's material is metal (leads, pins, shields): silvery grey or gold. */
export function looksMetal(c: THREE.Color): boolean {
  const hsl = { h: 0, s: 0, l: 0 };
  c.clone().convertLinearToSRGB().getHSL(hsl);
  if (hsl.s < 0.15 && hsl.l > 0.55) return true;
  return hsl.h > 30 / 360 && hsl.h < 55 / 360 && hsl.s > 0.35 && hsl.l > 0.55 && hsl.l < 0.8;
}

/**
 * A better material for a board layer; the colour (mask colour, finish) stays KiCad's hue. Parts keep
 * their models' colours; when a model does not say whether a material is metal (glTF then means
 * "metal"), plastic and ceramic bodies are made dielectric and leads stay metal.
 */
function upgrade(src: THREE.MeshStandardMaterial, board: boolean, mask: THREE.Color | null, metalGiven: boolean): THREE.Material {
  if (!board) {
    const m = src.clone();
    if (!metalGiven) {
      const metal = looksMetal(m.color);
      m.metalness = metal ? 1 : 0;
      m.roughness = metal ? 0.32 : 0.5;
    }
    m.envMapIntensity = 0.9;
    return m;
  }
  const kind = classifyMaterial({ color: src.color, metalness: src.metalness, opacity: src.opacity, transparent: src.transparent });
  const color = src.color.clone();
  switch (kind) {
    case 'mask':
      // Solder mask: an opaque satin lacquer (real mask hides the board under it).
      return new THREE.MeshPhysicalMaterial({ color: richMask(color), roughness: 0.5, metalness: 0, clearcoat: 0.4, clearcoatRoughness: 0.35, envMapIntensity: 0.7 });
    case 'silk':
      return new THREE.MeshStandardMaterial({ color: new THREE.Color(0xf2f2ec), roughness: 0.9, metalness: 0, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 });
    case 'metal':
    case 'copper': {
      // KiCad's yellow is its copper colour: tracks and pours, which on a real board lie under the
      // mask and show as slightly raised, lighter lines. Grey is the pad finish (HASL); gold stays gold (ENIG).
      const yellow = kind === 'copper' || (color.r > 0.5 && color.g > 0.45 && color.b < 0.1);
      if (yellow && mask) {
        return new THREE.MeshPhysicalMaterial({
          color: richMask(mask).lerp(new THREE.Color(0.5, 0.6, 0.2), 0.12).multiplyScalar(1.45),
          roughness: 0.45,
          metalness: 0,
          clearcoat: 0.45,
          clearcoatRoughness: 0.3,
          envMapIntensity: 0.7,
          polygonOffset: true,
          polygonOffsetFactor: -3,
          polygonOffsetUnits: -3,
        });
      }
      return new THREE.MeshStandardMaterial({ color: yellow ? new THREE.Color(0.85, 0.52, 0.32) : color, metalness: 1, roughness: 0.3, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    }
    case 'substrate':
      return new THREE.MeshStandardMaterial({ color: new THREE.Color(0.6, 0.57, 0.38), roughness: 0.8, metalness: 0 });
    default:
      return src.clone();
  }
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

export default function Board3D({ glb, view, dark, options = { parts: true } }: { glb: Uint8Array; view: View3D; dark: boolean; options?: Board3DOptions }) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<{ setView(v: View3D): void; setOptions(o: Board3DOptions): void; setDark(d: boolean): void } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.5;
    pmrem.dispose();

    // A key light that casts the board's shadow, a soft fill from the other side, and a little from below for the back.
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0002;
    key.shadow.normalBias = 0.02;
    scene.add(key, key.target);
    const fill = new THREE.DirectionalLight(0xdfe8ff, 0.5);
    scene.add(fill);
    const under = new THREE.DirectionalLight(0xffffff, 0.35);
    scene.add(under);

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: dark ? 0.45 : 0.22 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    const camera = new THREE.PerspectiveCamera(32, 1, 0.001, 100);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    controls.screenSpacePanning = true;
    let size = 0.1;
    const centre = new THREE.Vector3();
    let model: THREE.Object3D | null = null;
    const partNodes: THREE.Object3D[] = [];
    const materials: THREE.Material[] = [];

    let needs = true;
    const invalidate = () => {
      needs = true;
    };
    controls.addEventListener('change', invalidate);

    const setView = (v: View3D) => {
      const d = size * 1.75;
      const dir = v === 'top' ? new THREE.Vector3(0, 1, 0.0001) : v === 'bottom' ? new THREE.Vector3(0, -1, 0.0001) : new THREE.Vector3(0.55, 0.85, 1).normalize();
      camera.position.copy(centre).addScaledVector(dir, d);
      camera.up.set(0, v === 'iso' ? 1 : 0, v === 'top' ? -1 : v === 'bottom' ? 1 : 0);
      controls.target.copy(centre);
      controls.update();
      // The shadow only makes sense under the board, seen from above.
      ground.visible = v !== 'bottom';
      invalidate();
    };
    const setOptions = (o: Board3DOptions) => {
      for (const n of partNodes) n.visible = o.parts;
      invalidate();
    };
    const setDark = (d: boolean) => {
      (ground.material as THREE.ShadowMaterial).opacity = d ? 0.45 : 0.22;
      invalidate();
    };
    api.current = { setView, setOptions, setDark };

    const buffer = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer;
    const metalGiven = materialsWithMetalness(glb);
    new GLTFLoader().parse(
      buffer,
      '',
      (gltf) => {
        model = gltf.scene;
        // KiCad names each part's node by its reference (R1, U2…); board layers are unnamed.
        model.traverse((o) => {
          if (o !== model && /^[A-Z]{1,4}\d+[A-Z]?$/.test(o.name)) partNodes.push(o);
        });
        const inPart = (o: THREE.Object3D) => {
          for (let p: THREE.Object3D | null = o; p; p = p.parent) if (partNodes.includes(p)) return true;
          return false;
        };
        // The board's mask colour (KiCad: a translucent coloured face), to tint the copper under it.
        let maskColour: THREE.Color | null = null;
        model.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh || inPart(m) || maskColour) return;
          for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
            if (mat instanceof THREE.MeshStandardMaterial && classifyMaterial({ color: mat.color, metalness: mat.metalness, opacity: mat.opacity, transparent: mat.transparent }) === 'mask') maskColour = mat.color.clone();
          }
        });
        const swapped = new Map<string, THREE.Material>();
        const originals = new Set<THREE.Material>();
        model.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          const board = !inPart(m);
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          const next = mats.map((mat) => {
            if (!(mat instanceof THREE.MeshStandardMaterial)) return mat;
            originals.add(mat);
            const key = `${mat.uuid}|${board}`;
            let u = swapped.get(key);
            if (!u) {
              u = upgrade(mat, board, maskColour, metalGiven.has(mat.name));
              swapped.set(key, u);
              materials.push(u);
            }
            return u;
          });
          m.material = Array.isArray(m.material) ? next : next[0]!;
          // Mask and silkscreen are flat faces on the board: they take shadows but cast none.
          m.receiveShadow = true;
          m.castShadow = !(board && next.every((x) => x.polygonOffset || x instanceof THREE.MeshPhysicalMaterial));
        });
        for (const o of originals) o.dispose();
        scene.add(model);

        const box = new THREE.Box3().setFromObject(model);
        box.getCenter(centre);
        const dims = box.getSize(new THREE.Vector3());
        size = dims.length() || 0.1;
        camera.near = size / 400;
        camera.far = size * 60;
        camera.updateProjectionMatrix();
        controls.minDistance = size * 0.15;
        controls.maxDistance = size * 8;

        // Ground just under the board; light and shadow camera fitted to it.
        ground.scale.setScalar(size * 6);
        ground.position.set(centre.x, box.min.y - size * 0.012, centre.z);
        key.position.copy(centre).add(new THREE.Vector3(size * 0.6, size * 1.6, size * 0.9));
        key.target.position.copy(centre);
        const sc = key.shadow.camera;
        sc.left = sc.bottom = -size;
        sc.right = sc.top = size;
        sc.near = size * 0.1;
        sc.far = size * 4;
        sc.updateProjectionMatrix();
        fill.position.copy(centre).add(new THREE.Vector3(-size, size * 0.6, -size * 0.6));
        under.position.copy(centre).add(new THREE.Vector3(0, -size * 2, size * 0.4));
        setView(view);
        setOptions(options);
      },
      (e) => setError(`The 3D model could not be read: ${e instanceof Error ? e.message : String(e)}`),
    );

    // Click a part to see its reference designator.
    const ray = new THREE.Raycaster();
    let down: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      down = { x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent) => {
      if (!down || !model || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
      const r = renderer.domElement.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      const hit = ray.intersectObject(model, true).find((h) => h.object.visible);
      let o: THREE.Object3D | null = hit?.object ?? null;
      while (o && !partNodes.includes(o)) o = o.parent;
      setPicked(o ? o.name : null);
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);

    const resize = () => {
      const w = el.clientWidth || 1;
      const h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      invalidate();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    let frame = 0;
    const loop = () => {
      frame = requestAnimationFrame(loop);
      // Damping keeps moving for a moment after the mouse lets go; update() reports it through 'change'.
      controls.update();
      if (!needs) return;
      needs = false;
      renderer.render(scene, camera);
    };
    loop();
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      controls.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mat.dispose();
        }
      });
      for (const m of materials) m.dispose();
      envTex.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      api.current = null;
    };
    // The view and options are applied separately below; a new model rebuilds the scene.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [glb]);

  useEffect(() => api.current?.setView(view), [view]);
  useEffect(() => api.current?.setOptions(options), [options]);
  useEffect(() => api.current?.setDark(dark), [dark]);

  return (
    <div className={`pcb-3d${dark ? ' dark' : ''}`} ref={host} data-testid="pcb-3d-canvas">
      {error && <p className="pcb-error">{error}</p>}
      {picked && (
        <p className="pcb-3d-picked" data-testid="pcb-3d-picked">
          {picked}
        </p>
      )}
    </div>
  );
}
