/** The board in 3D: KiCad's own glTF export of the .kicad_pcb (with the parts' 3D models), orbited with the mouse. */
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type View3D = 'top' | 'bottom' | 'iso';

export default function Board3D({ glb, view, dark }: { glb: Uint8Array; view: View3D; dark: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<{ setView(v: View3D): void } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x445066, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(1, 2, 1.5);
    scene.add(sun);
    const under = new THREE.DirectionalLight(0xffffff, 1.2);
    under.position.set(-1, -2, -1);
    scene.add(under);
    const camera = new THREE.PerspectiveCamera(35, 1, 0.001, 100);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    let size = 0.1;
    const centre = new THREE.Vector3();

    const setView = (v: View3D) => {
      const d = size * 1.9;
      const dir = v === 'top' ? new THREE.Vector3(0, 1, 0.0001) : v === 'bottom' ? new THREE.Vector3(0, -1, 0.0001) : new THREE.Vector3(0.6, 0.9, 0.9).normalize();
      camera.position.copy(centre).addScaledVector(dir, d);
      camera.up.set(0, v === 'iso' ? 1 : 0, v === 'top' ? -1 : v === 'bottom' ? 1 : 0);
      controls.target.copy(centre);
      controls.update();
    };
    api.current = { setView };

    const buffer = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer;
    new GLTFLoader().parse(
      buffer,
      '',
      (gltf) => {
        const model = gltf.scene;
        scene.add(model);
        const box = new THREE.Box3().setFromObject(model);
        box.getCenter(centre);
        size = box.getSize(new THREE.Vector3()).length() || 0.1;
        camera.near = size / 200;
        camera.far = size * 50;
        camera.updateProjectionMatrix();
        setView(view);
      },
      (e) => setError(`The 3D model could not be read: ${e instanceof Error ? e.message : String(e)}`),
    );

    const resize = () => {
      const w = el.clientWidth || 1;
      const h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    let frame = 0;
    const loop = () => {
      frame = requestAnimationFrame(loop);
      controls.update();
      renderer.render(scene, camera);
    };
    loop();
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      controls.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mat.dispose();
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
      api.current = null;
    };
    // The view is applied separately below; a new model rebuilds the scene.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [glb]);

  useEffect(() => api.current?.setView(view), [view]);

  return (
    <div className={`pcb-3d${dark ? ' dark' : ''}`} ref={host} data-testid="pcb-3d-canvas">
      {error && <p className="pcb-error">{error}</p>}
    </div>
  );
}
