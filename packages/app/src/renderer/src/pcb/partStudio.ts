/** The hidden photo studio partPictures.ts uses: one renderer, the workbench's kind of light, two cameras. */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { LookBox, PartLook } from '@tariro-studio/core';
import { buildBody, disposeBody } from './partBodies';
import type { TopPicture } from './partPictures';

/** The picture's side for lists, and the most a board picture may be (pixels). */
const TILE = 224;
const MOST = 1024;
const PX_PER_MM = 30;

/** No graphics chip: the processor draws, so the pictures are made smaller to keep the screen moving. */
function drawsInSoftware(): boolean {
  const gl = new OffscreenCanvas(1, 1).getContext('webgl');
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  const name = gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}

/** `canvas` is the worker's own (partStudio.worker.ts); on a page the renderer makes one. */
export function openStudio(canvas?: OffscreenCanvas) {
  const weak = !!canvas && drawsInSoftware();
  const renderer = new THREE.WebGLRenderer({ ...(canvas ? { canvas } : {}), antialias: !weak, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  if (weak) scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f98, 1.5));
  else {
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture;
    scene.environmentIntensity = 0.62;
    pmrem.dispose();
  }
  /** Preparing a room for metal to mirror takes seconds without a graphics chip: there, metal is painted grey instead. */
  const bodyOf = async (look: PartLook) => {
    const body = await buildBody(look);
    if (weak)
      body.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (m?.isMeshStandardMaterial) m.metalness = Math.min(m.metalness, 0.15);
      });
    return body;
  };
  const key = new THREE.DirectionalLight(0xfff6ea, 2.4);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(weak ? 512 : 1024);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.03;
  key.shadow.radius = 5;
  const fill = new THREE.DirectionalLight(0xdfe8ff, 0.7);
  fill.position.set(6, 5, 4);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.ShadowMaterial({ opacity: 0.42 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(key, key.target, fill, floor);

  const lightFrom = (dir: THREE.Vector3, at: THREE.Vector3, r: number) => {
    key.position.copy(at).addScaledVector(dir.normalize(), r * 4);
    key.target.position.copy(at);
    const c = key.shadow.camera;
    c.left = c.bottom = -r * 1.5;
    c.right = c.top = r * 1.5;
    c.near = r * 0.5;
    c.far = r * 8;
    c.updateProjectionMatrix();
  };
  const copy = (w: number, h: number) => {
    const c = new OffscreenCanvas(w, h);
    c.getContext('2d')!.drawImage(renderer.domElement, 0, 0);
    return c;
  };

  return {
    /** A three-quarter view with nothing behind it. */
    async angled(look: PartLook): Promise<Blob> {
      const body = await bodyOf(look);
      scene.environmentRotation.set(0, 0, 0);
      scene.environmentIntensity = 0.62;
      fill.intensity = 0.7;
      renderer.toneMappingExposure = 1.12;
      scene.add(body);
      try {
        floor.visible = false;
        body.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(body);
        const at = box.getCenter(new THREE.Vector3());
        const r = box.getSize(new THREE.Vector3()).length() / 2;
        lightFrom(new THREE.Vector3(-2.4, 5, 3), at, r);
        const cam = new THREE.PerspectiveCamera(24, 1, r * 0.1, r * 30);
        // Long parts lie across the picture; parts with a printed face show it.
        const size = box.getSize(new THREE.Vector3());
        const dir = size.z > size.x * 1.15 ? new THREE.Vector3(1.5, 1.35, 0.85) : new THREE.Vector3(0.75, 1.1, 1.5);
        const toCam = dir.normalize();
        cam.position.copy(at).addScaledVector(toCam, r * 8);
        cam.lookAt(at);
        cam.updateMatrixWorld(true);
        // As close as it goes with every corner of its box in the picture.
        let widest = 0;
        for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
          const p = new THREE.Vector3(x, y, z).project(cam);
          widest = Math.max(widest, Math.abs(p.x), Math.abs(p.y));
        }
        cam.zoom = 0.94 / widest;
        cam.updateProjectionMatrix();
        renderer.setSize(TILE, TILE, false);
        renderer.setClearColor(0, 0);
        renderer.render(scene, cam);
        return await copy(TILE, TILE).convertToBlob({ type: 'image/png' });
      } finally {
        scene.remove(body);
        disposeBody(body);
      }
    },
    /** From straight above, to scale, turned as it is on the board and with its shadow on it. */
    async above(look: PartLook, angle: number): Promise<TopPicture> {
      const body = await bodyOf(look);
      // Seen from above, flat faces throw the room's ceiling lights straight back: turned over, black parts stay black.
      scene.environmentRotation.set(Math.PI, 0, 0);
      scene.environmentIntensity = 0.45;
      fill.intensity = 0.25;
      renderer.toneMappingExposure = 0.95;
      const holder = new THREE.Group();
      holder.add(body);
      holder.rotation.y = (angle * Math.PI) / 180;
      scene.add(holder);
      try {
        floor.visible = true;
        holder.updateMatrixWorld(true);
        const b = new THREE.Box3().setFromObject(holder);
        const reach = Math.min(4, Math.max(0.6, b.max.y * 0.45));
        const box: LookBox = { x0: b.min.x - 0.5, y0: b.min.z - 0.5, x1: b.max.x + reach, y1: b.max.z + reach };
        const w = box.x1 - box.x0;
        const h = box.y1 - box.y0;
        const s = Math.min(weak ? 14 : PX_PER_MM, (weak ? 448 : MOST) / Math.max(w, h));
        const at = new THREE.Vector3((box.x0 + box.x1) / 2, 0, (box.y0 + box.y1) / 2);
        lightFrom(new THREE.Vector3(-1.9, 5, -2.3), at, Math.max(w, h, b.max.y * 2));
        const cam = new THREE.OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, 0.1, 400);
        cam.position.set(at.x, 200, at.z);
        cam.up.set(0, 0, -1);
        cam.lookAt(at);
        const [pw, ph] = [Math.max(8, Math.round(w * s)), Math.max(8, Math.round(h * s))];
        renderer.setSize(pw, ph, false);
        renderer.setClearColor(0, 0);
        renderer.render(scene, cam);
        return { image: copy(pw, ph).transferToImageBitmap(), box };
      } finally {
        scene.remove(holder);
        disposeBody(body);
      }
    },
  };
}
