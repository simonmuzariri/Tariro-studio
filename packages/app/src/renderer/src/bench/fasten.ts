/** Fastening the learner's parts together by their attachment points (Part Creator, on the bench). */
import * as THREE from 'three';

/**
 * The turn that fastens a part: its point's direction `own` (part frame) onto `towards` (the way into
 * the other part's point), twisted about that axis so the part is as upright as it can be. When the
 * joint is vertical (any twist keeps it upright) it keeps the other part's heading (`base`). `turn`
 * twists it further about the joint.
 */
export function fastenRotation(own: THREE.Vector3, towards: THREE.Vector3, base: THREE.Quaternion, turn: number): THREE.Quaternion {
  const axis = towards.clone().normalize();
  const o = own.lengthSq() > 0 ? own.clone().normalize() : new THREE.Vector3(0, -1, 0);
  const align = new THREE.Quaternion().setFromUnitVectors(o, axis);
  // Measure twist in the plane across the joint: from where `ref` points after aligning, to where it should.
  const across = (v: THREE.Vector3) => v.clone().sub(axis.clone().multiplyScalar(axis.dot(v)));
  const vertical = Math.abs(axis.y) > 0.999;
  // A vertical joint keeps the other part's heading: its x (or, if the part tipped so that x is along the joint, its z).
  let ref = vertical ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  if (vertical && across(ref.clone().applyQuaternion(align)).lengthSq() < 1e-6) ref = new THREE.Vector3(0, 0, 1);
  const now = across(ref.clone().applyQuaternion(align));
  const want = across(vertical ? ref.clone().applyQuaternion(base) : new THREE.Vector3(0, 1, 0));
  let twist = 0;
  if (now.lengthSq() > 1e-9 && want.lengthSq() > 1e-9) {
    now.normalize();
    want.normalize();
    twist = Math.atan2(axis.dot(now.clone().cross(want)), now.dot(want));
  }
  return new THREE.Quaternion().setFromAxisAngle(axis, twist + turn).multiply(align);
}
