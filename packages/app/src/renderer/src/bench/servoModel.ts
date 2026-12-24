/**
 * The MG90S micro servo on the workbench, from Omorfo Tech Labs' model (mg90s-servo.glb:
 * millimetres inside a 1/1000 root, parts named in `extras.label`).
 *
 * In the model the servo stands upright: the case's long side runs along x (±11.4 mm, the mounting
 * tabs to ±16.5), the bottom is at y = 0 and the splined output shaft is at x = 5.3, its top at
 * y = 29.6. The lead leaves the case's −x end. The model has no horn, so a double-arm horn is drawn
 * here on a pivot over the shaft; a white tip marks one arm, so 0° and 180° look different. The
 * model's own lead and plug are hidden: the bench draws the plug in the breadboard and its cable.
 */
import * as THREE from 'three';
import modelUrl from '@workbench-parts/mg90s-servo.glb?url';
import { loadGlb } from './glb';

const SHAFT_X = 5.3;
const SHAFT_TOP = 29.6;

export interface ServoModel {
  /** In model millimetres: bottom at y = 0, lead end towards −x. */
  group: THREE.Group;
  /** Point the horn: 0…180°. 0° along +x (over the shaft end), 90° square to the case. */
  setAngle(angle: number): void;
}

/** The servo; `onReady` is called once the model has loaded (with its root, to tag and draw it). */
export function buildServoModel(onReady: (root: THREE.Object3D) => void, onError: (e: unknown) => void): ServoModel {
  const group = new THREE.Group();
  const pivot = new THREE.Group();
  pivot.position.set(SHAFT_X, SHAFT_TOP - 2.4, 0);
  const white = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.5 });
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.4, 3.2, 28), white);
  hub.position.y = 1.6;
  const arm = new THREE.Mesh(new THREE.BoxGeometry(30, 1.6, 4.6), white);
  arm.position.y = 2.6;
  const tip = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 0.4, 20), new THREE.MeshStandardMaterial({ color: 0xe53935, roughness: 0.4 }));
  tip.position.set(13, 3.6, 0);
  for (const m of [hub, arm, tip]) {
    m.castShadow = true;
    pivot.add(m);
  }
  loadGlb(modelUrl).then(
    (scene) => {
      const copy = scene.clone(true);
      copy.scale.setScalar(1000); // the file's root scales by 1/1000
      copy.traverse((o) => {
        const label = o.userData['label'] as string | undefined;
        if (label && /lead/i.test(label)) o.visible = false;
        if ((o as THREE.Mesh).isMesh) o.castShadow = true;
      });
      group.add(copy, pivot);
      onReady(group);
    },
    (e: unknown) => onError(e),
  );
  return {
    group,
    setAngle(angle) {
      pivot.rotation.y = THREE.MathUtils.degToRad(Math.min(Math.max(angle, 0), 180));
    },
  };
}
