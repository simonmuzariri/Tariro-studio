import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { fastenRotation } from '../src/renderer/src/bench/fasten.js';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const near = (a: THREE.Vector3, b: THREE.Vector3) => expect(a.distanceTo(b)).toBeLessThan(1e-6);
const none = new THREE.Quaternion();

describe('fastening parts at any angle', () => {
  it('a foot on a deck: the part stays upright and keeps the other part’s heading', () => {
    const q = fastenRotation(v(0, -1, 0), v(0, -1, 0), new THREE.Quaternion().setFromAxisAngle(v(0, 1, 0), 0.5), 0);
    near(v(0, 1, 0).applyQuaternion(q), v(0, 1, 0));
    near(v(1, 0, 0).applyQuaternion(q), v(Math.cos(0.5), 0, -Math.sin(0.5)));
  });

  it('a sideways point on an upward one tips the part onto its side', () => {
    const q = fastenRotation(v(-1, 0, 0), v(0, -1, 0), none, 0);
    // Its point now faces down into the deck, and its own up lies flat.
    near(v(-1, 0, 0).applyQuaternion(q), v(0, -1, 0));
    expect(Math.abs(v(0, 1, 0).applyQuaternion(q).y)).toBeLessThan(1e-6);
  });

  it('a point facing the side of another: the part turns to face it and stays upright', () => {
    const q = fastenRotation(v(0, 0, -1), v(-1, 0, 0), none, 0);
    near(v(0, 0, -1).applyQuaternion(q), v(-1, 0, 0));
    near(v(0, 1, 0).applyQuaternion(q), v(0, 1, 0));
  });

  it('a tilted joint: the point lines up exactly, as upright as the joint allows', () => {
    const towards = v(1, -1, 0).normalize();
    const q = fastenRotation(v(0, -1, 0), towards, none, 0);
    near(v(0, -1, 0).applyQuaternion(q), towards);
    expect(v(0, 1, 0).applyQuaternion(q).y).toBeGreaterThan(0.7);
  });

  it('its own turn twists it about the joint', () => {
    const a = fastenRotation(v(0, -1, 0), v(0, -1, 0), none, 0);
    const b = fastenRotation(v(0, -1, 0), v(0, -1, 0), none, Math.PI / 2);
    near(v(0, -1, 0).applyQuaternion(b), v(0, -1, 0));
    expect(v(1, 0, 0).applyQuaternion(a).distanceTo(v(1, 0, 0).applyQuaternion(b))).toBeGreaterThan(1);
  });
});
