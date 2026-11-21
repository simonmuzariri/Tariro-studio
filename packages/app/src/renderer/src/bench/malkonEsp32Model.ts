/**
 * The Malkon ESP32 (ESP32-S3) in 3D: Omorfo Tech Labs' own model of the board (malkon-esp32s3.glb,
 * a glTF file in metres). It already lies the way the bench draws boards, so it is not turned, and
 * its pins line up with `MALKON_ESP32_PINS` in core.
 */
import * as THREE from 'three';
import modelUrl from '../assets/boards/malkon-esp32s3.glb?url';
import { loadGlb } from './glb';

/** A group in millimetres, the PCB's underside at y = 0, that fills with the board once the model has loaded. */
export function buildMalkonEsp32Board(onReady: () => void, onError: (e: unknown) => void): THREE.Group {
  const group = new THREE.Group();
  loadGlb(modelUrl).then(
    (scene) => {
      const copy = scene.clone(true);
      copy.scale.setScalar(1000); // metres → millimetres (the file's root also scales by 1/1000)
      group.add(copy);
      onReady();
    },
    (e: unknown) => onError(e),
  );
  return group;
}
