/** Loading the workbench's glTF models: each file is fetched and parsed once, then cloned per use. */
import type * as THREE from 'three';
import { MeshStandardMaterial } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const cache = new Map<string, Promise<THREE.Object3D>>();

/** The model's scene, shared: clone it before adding it anywhere. A failed load is retried next time. */
export function loadGlb(url: string): Promise<THREE.Object3D> {
  let p = cache.get(url);
  if (!p) {
    p = new GLTFLoader().loadAsync(url).then((gltf) => {
      gltf.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.castShadow = m.receiveShadow = true;
        // A "metal" with the roughest possible surface is an export slip (glTF counts a material with no
        // metalness given as fully metal): PCBs and printed markings. Drawn as the non-metal they are.
        const std = m.material as THREE.MeshStandardMaterial;
        if (std.isMeshStandardMaterial && std.metalness >= 0.99 && std.roughness >= 0.95) std.metalness = 0;
        // Glass-like (transmission) materials need an extra render pass that older graphics chips
        // cannot do (the whole view goes blank): draw them as plain see-through plastic instead.
        const mat = m.material as THREE.MeshPhysicalMaterial;
        if (mat.isMeshPhysicalMaterial && mat.transmission > 0) {
          const plain = new MeshStandardMaterial({ name: mat.name, color: mat.color, roughness: mat.roughness, metalness: mat.metalness, transparent: true, opacity: 0.55, depthWrite: false });
          m.material = plain;
          mat.dispose();
        }
      });
      return gltf.scene;
    });
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return p;
}
