/**
 * The board in 3D, orbited with the mouse: the board painted from its real copper, mask and silkscreen
 * (boardModel.ts, the same model the workbench gets), with its parts' 3D models.
 *
 * The viewer gives it a studio: image-based lighting (tinned pads, leads and the satin mask reflect),
 * filmic tone mapping, a key light with a soft shadow, a fill and a rim. It draws only when something
 * changes, which keeps a small computer cool. Clicking a part names it (its reference designator).
 * When the board changes under it, the new one takes the old one's place and the view stays as it was.
 * It works in the page or in a window of its own (it listens to the window it is drawn in).
 */
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { buildBoardModel, type BoardData, type BoardModel } from './boardModel';

export { classifyMaterial, looksMetal, type BoardMaterialKind } from './boardModel';

export type View3D = 'top' | 'bottom' | 'iso';
export interface Board3DOptions {
  /** Show the parts' 3D models (off: inspect the bare board, copper and silkscreen). */
  parts: boolean;
}

const ALL: Board3DOptions = { parts: true };

export default function Board3D({ data, view, dark, options = ALL, pxPerMm = 18 }: { data: BoardData; view: View3D; dark: boolean; options?: Board3DOptions; /** How finely the board is painted: less for one redrawn as it is edited. */ pxPerMm?: number }) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<{ setView(v: View3D): void; setOptions(o: Board3DOptions): void; setDark(d: boolean): void; load(d: BoardData): void } | null>(null);
  const now = useRef({ view, options, pxPerMm });
  useEffect(() => {
    now.current = { view, options, pxPerMm };
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const win = el.ownerDocument.defaultView ?? window;
    /** Counts the boards asked for: only the last one asked for is shown. */
    let asked = 0;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(2, win.devicePixelRatio));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.6;
    pmrem.dispose();

    // A warm key that casts the shadow, a cool fill from the other side, a rim behind, a little from below for the back.
    const key = new THREE.DirectionalLight(0xfff6ea, 2.3);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0002;
    key.shadow.normalBias = 0.015;
    key.shadow.radius = 4;
    scene.add(key, key.target);
    const fill = new THREE.DirectionalLight(0xdfe8ff, 0.55);
    const rim = new THREE.DirectionalLight(0xffffff, 0.6);
    const under = new THREE.DirectionalLight(0xffffff, 0.35);
    scene.add(fill, rim, under);

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: dark ? 0.5 : 0.24 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    const camera = new THREE.PerspectiveCamera(30, 1, 0.001, 100);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    controls.screenSpacePanning = true;
    let size = 0.1;
    const centre = new THREE.Vector3();
    let model: BoardModel | null = null;

    let needs = true;
    const invalidate = () => {
      needs = true;
    };
    controls.addEventListener('change', invalidate);

    const setView = (v: View3D) => {
      // Further back in a window taller than it is wide, so the whole board is in it.
      const d = (size * 1.75) / Math.min(1, camera.aspect * 1.2);
      const dir = v === 'top' ? new THREE.Vector3(0, 1, 0.0001) : v === 'bottom' ? new THREE.Vector3(0, -1, 0.0001) : new THREE.Vector3(0.5, 0.9, 1).normalize();
      camera.position.copy(centre).addScaledVector(dir, d);
      camera.up.set(0, v === 'iso' ? 1 : 0, v === 'top' ? -1 : v === 'bottom' ? 1 : 0);
      controls.target.copy(centre);
      controls.update();
      // The shadow only makes sense under the board, seen from above.
      ground.visible = v !== 'bottom';
      invalidate();
    };
    const setOptions = (o: Board3DOptions) => {
      for (const n of model?.partNodes ?? []) n.visible = o.parts;
      invalidate();
    };
    const setDark = (d: boolean) => {
      (ground.material as THREE.ShadowMaterial).opacity = d ? 0.5 : 0.24;
      invalidate();
    };
    const load = (data: BoardData) => {
      const mine = ++asked;
      buildBoardModel(data, { pxPerMm: now.current.pxPerMm, maxTexture: Math.min(4096, renderer.capabilities.maxTextureSize) })
        .then(async (m) => {
          if (mine !== asked) return m.dispose();
          const first = !model;
          const box = new THREE.Box3().setFromObject(m.root);
          box.getCenter(centre);
          size = box.getSize(new THREE.Vector3()).length() || 0.1;
          camera.near = size / 400;
          camera.far = size * 60;
          camera.updateProjectionMatrix();
          controls.minDistance = size * 0.08;
          controls.maxDistance = size * 8;
          const aniso = renderer.capabilities.getMaxAnisotropy();
          m.root.traverse((o) => {
            const mesh = o as THREE.Mesh;
            if (!mesh.isMesh) return;
            for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
              const std = mat as THREE.MeshStandardMaterial;
              for (const t of [std.map, std.normalMap, std.roughnessMap]) if (t) t.anisotropy = aniso;
            }
          });
          // Ground just under the board; lights and the shadow camera fitted to it.
          ground.scale.setScalar(size * 6);
          ground.position.set(centre.x, box.min.y - size * 0.004, centre.z);
          key.position.copy(centre).add(new THREE.Vector3(size * 0.55, size * 1.6, size * 0.85));
          key.target.position.copy(centre);
          const sc = key.shadow.camera;
          sc.left = sc.bottom = -size;
          sc.right = sc.top = size;
          sc.near = size * 0.1;
          sc.far = size * 4;
          sc.updateProjectionMatrix();
          fill.position.copy(centre).add(new THREE.Vector3(-size, size * 0.6, -size * 0.4));
          rim.position.copy(centre).add(new THREE.Vector3(-size * 0.3, size * 0.5, -size * 1.4));
          under.position.copy(centre).add(new THREE.Vector3(0, -size * 2, size * 0.4));
          // The graphics card gets its programs ready beside the page's work, not in the middle of it.
          // Not for ever: where that takes long, the board is drawn all the same.
          await Promise.race([renderer.compileAsync(m.root, camera, scene).catch(() => undefined), new Promise((r) => setTimeout(r, 2500))]);
          if (mine !== asked) return m.dispose();
          if (model) {
            scene.remove(model.root);
            model.dispose();
          }
          model = m;
          scene.add(m.root);
          if (first) setView(now.current.view);
          setOptions(now.current.options);
          setError(null);
          setBusy(false);
        })
        .catch((e: unknown) => {
          if (mine !== asked) return;
          setBusy(false);
          setError(`The 3D model could not be read: ${e instanceof Error ? e.message : String(e)}`);
        });
    };
    api.current = { setView, setOptions, setDark, load };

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
      const hit = ray.intersectObject(model.root, true).find((h) => h.object.visible);
      const nodes = model.partNodes;
      let o: THREE.Object3D | null = hit?.object ?? null;
      while (o && !nodes.includes(o)) o = o.parent;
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
    const ro = new (win as unknown as typeof globalThis).ResizeObserver(resize);
    ro.observe(el);
    resize();
    let frame = 0;
    const loop = () => {
      frame = win.requestAnimationFrame(loop);
      // Damping keeps moving for a moment after the mouse lets go; update() reports it through 'change'.
      controls.update();
      if (!needs) return;
      needs = false;
      renderer.render(scene, camera);
    };
    loop();
    return () => {
      asked = -1;
      win.cancelAnimationFrame(frame);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      controls.dispose();
      model?.dispose();
      ground.geometry.dispose();
      (ground.material as THREE.Material).dispose();
      envTex.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      api.current = null;
    };
    // The studio is set up once; the board, view and options are put into it below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => api.current?.load(data), [data]);

  useEffect(() => api.current?.setView(view), [view]);
  useEffect(() => api.current?.setOptions(options), [options]);
  useEffect(() => api.current?.setDark(dark), [dark]);

  return (
    <div className={`pcb-3d${dark ? ' dark' : ''}`} ref={host} data-testid="pcb-3d-canvas" data-ready={busy || error ? undefined : 'yes'}>
      {busy && !error && <p className="pcb-3d-picked">Painting the board…</p>}
      {error && <p className="pcb-error">{error}</p>}
      {picked && (
        <p className="pcb-3d-picked" data-testid="pcb-3d-picked">
          {picked}
        </p>
      )}
    </div>
  );
}
