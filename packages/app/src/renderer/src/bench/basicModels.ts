/**
 * The workbench's basic breadboard parts, from the tariro-workbench-parts skill (built by
 * workbench-parts/scripts/bench_basics.py): 5 mm LEDs, the RGB LED, the light sensor (LDR), the resistor,
 * the 6 × 6 mm tactile button, the slide switch, the trimmer with its knob and the active buzzer.
 *
 * Each model is in the bench's part frame (metres): its first leg's hole at the origin, the legs along +x
 * on the 2.54 mm grid, y = 0 the breadboard's top. Scaled to millimetres and lifted to the breadboard top,
 * it lands on the part's holes. What moves (a button's plunger, a switch's lever, a pot's knob) and what
 * lights (an LED's die and glow) are named nodes of the model.
 */
import * as THREE from 'three';
import { loadGlb } from './glb';
import ledRed from '@workbench-parts/bench/bench-led-red.glb?url';
import ledYellow from '@workbench-parts/bench/bench-led-yellow.glb?url';
import ledGreen from '@workbench-parts/bench/bench-led-green.glb?url';
import ledBlue from '@workbench-parts/bench/bench-led-blue.glb?url';
import ledWhite from '@workbench-parts/bench/bench-led-white.glb?url';
import rgbUrl from '@workbench-parts/bench/bench-rgb-led.glb?url';
import ldrUrl from '@workbench-parts/bench/bench-ldr.glb?url';
import resistorUrl from '@workbench-parts/bench/bench-resistor.glb?url';
import buttonUrl from '@workbench-parts/bench/bench-button.glb?url';
import switchUrl from '@workbench-parts/bench/bench-slide-switch.glb?url';
import potUrl from '@workbench-parts/bench/bench-pot.glb?url';
import buzzerUrl from '@workbench-parts/bench/bench-buzzer.glb?url';

export const BASIC_MODELS = {
  led: { red: ledRed, yellow: ledYellow, green: ledGreen, blue: ledBlue, white: ledWhite } as Record<string, string>,
  'rgb-led': rgbUrl,
  ldr: ldrUrl,
  resistor: resistorUrl,
  button: buttonUrl,
  switch: switchUrl,
  potentiometer: potUrl,
  buzzer: buzzerUrl,
};

/** A loaded basic part: its model (in the part's group) and its named nodes, each with its own material. */
export interface BasicModel {
  root: THREE.Object3D;
  node(name: string): THREE.Mesh | undefined;
  /** A group at the named axis anchor carrying the named nodes, to turn them about it. */
  pivot(axis: string, nodes: string[]): THREE.Group | undefined;
}

/**
 * Load a basic part's model into `group`, standing on the breadboard top (`top`, mm). `ready` gets it once
 * loaded (models are cached, so after the first copy this is almost at once).
 */
export function loadBasic(url: string, group: THREE.Group, top: number, ready: (m: BasicModel) => void, failed: (e: unknown) => void): void {
  loadGlb(url).then((scene) => {
    const root = scene.clone(true);
    root.scale.setScalar(1000);
    root.position.y = top;
    // Each copy gets its own materials, so lighting one LED does not light the others.
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && !Array.isArray(m.material)) m.material = (m.material as THREE.Material).clone();
    });
    group.add(root);
    ready({
      root,
      node: (name) => root.getObjectByName(name) as THREE.Mesh | undefined,
      pivot(axis, names) {
        const at = root.getObjectByName(axis);
        const nodes = names.map((n) => root.getObjectByName(n)).filter((n): n is THREE.Object3D => !!n);
        if (!at || !nodes.length) return undefined;
        const p = new THREE.Group();
        p.position.copy(at.position);
        at.parent!.add(p);
        root.updateMatrixWorld(true);
        for (const n of nodes) p.attach(n);
        return p;
      },
    });
  }, failed);
}

/** A resistor's colour bands painted round its body: the model's u runs along the body from leg 1. */
const BAND_U = [0.27, 0.4, 0.53, 0.75];
export function resistorBandTexture(bands: number[]): THREE.CanvasTexture {
  const c = (typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')) as HTMLCanvasElement;
  c.width = 512;
  c.height = 64;
  const g = c.getContext('2d')!;
  // Carbon-film beige, a little lighter along the top as the lacquer catches the light.
  const grad = g.createLinearGradient(0, 0, 0, 64);
  grad.addColorStop(0, '#dcc596');
  grad.addColorStop(0.5, '#d4ba86');
  grad.addColorStop(1, '#dcc596');
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 64);
  bands.forEach((colour, i) => {
    g.fillStyle = `#${colour.toString(16).padStart(6, '0')}`;
    g.fillRect(Math.round((BAND_U[i]! - 0.045) * 512), 0, Math.round(0.09 * 512), 64);
  });
  const t = new THREE.CanvasTexture(c);
  t.flipY = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
