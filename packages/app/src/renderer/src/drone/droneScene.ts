/**
 * Drone Studio's 3D flight view (three.js, centimetres). The simulator's frame (x right, y forwards,
 * z up) maps to three.js as x → x, z → y, y → −z: "forwards" points away from the learner.
 *
 * Drawn from primitives (our own design): a small quadcopter with propeller guards, a camera at the
 * front and a status light; its shadow; the take-off pad; the learner's limits as a see-through
 * cylinder (fence and height ceiling); and the flight path.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { DroneLimits, DroneState, PathPoint } from '@tariro-studio/core';

const rad = (d: number) => (d * Math.PI) / 180;
const toScene = (x: number, y: number, z: number) => new THREE.Vector3(x, z, -y);
/** The view's height, in degrees, in a view at least 4:3 wide. */
const FOV = 40;

export class DroneScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 1, 20000);
  private readonly controls: OrbitControls;
  private readonly drone = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly rotors: THREE.Object3D[] = [];
  private readonly shadow: THREE.Mesh;
  private readonly light: THREE.MeshBasicMaterial;
  private limitsGroup = new THREE.Group();
  private path: THREE.Line;
  private pathCount = -1;
  private readonly resize: ResizeObserver;
  private ground: THREE.Mesh;
  /** Something changed since the last frame was drawn (nothing moving: nothing to draw). */
  private dirty = true;
  /** The drone as last drawn, to tell whether it moved. */
  private drawn = '';
  /** Keep the drone in the middle of the view as it flies. */
  follow = false;
  /**
   * The drone's own camera, on its nose: about 56° high and 4:3 like a Tello's (82.6° across the
   * diagonal), drawn into a canvas of its own when the camera panel is open.
   */
  private readonly nose = new THREE.PerspectiveCamera(56, 4 / 3, 2, 20000);
  private noseRenderer: THREE.WebGLRenderer | undefined;

  constructor(private readonly host: HTMLElement, theme: 'light' | 'dark') {
    // No light casts shadows here (the drone's is a disc), and nothing reads the view's pixels back:
    // no shadow map and no preserved drawing buffer, which phones pay for on every frame.
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    // A phone's 3× screen draws 9 pixels for each one: 1.5× looks as sharp at a fraction of the work.
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, coarse ? 1.5 : 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'drone-canvas';
    this.renderer.domElement.setAttribute('data-testid', 'drone-canvas');
    host.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = rad(88);
    this.controls.minDistance = 40;
    this.controls.maxDistance = 4000;
    this.controls.addEventListener('change', () => (this.dirty = true));

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x5a6270, 1.5));
    const sun = new THREE.DirectionalLight(0xffffff, 2);
    sun.position.set(-300, 800, 400);
    this.scene.add(sun);

    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshStandardMaterial({ roughness: 0.95 }));
    this.ground.rotation.x = -Math.PI / 2;
    this.scene.add(this.ground);
    const grid = new THREE.GridHelper(4000, 80, 0x8892a0, 0xb8c0cc);
    grid.position.y = 0.2;
    this.scene.add(grid);

    // The take-off pad: an "H" in a circle, 40 cm across.
    const pad = new THREE.Mesh(new THREE.CircleGeometry(20, 48), new THREE.MeshStandardMaterial({ color: 0x2d3440 }));
    pad.rotation.x = -Math.PI / 2;
    pad.position.y = 0.4;
    const h = new THREE.Group();
    const white = new THREE.MeshBasicMaterial({ color: 0xffffff });
    for (const [w, d, x] of [
      [2.4, 18, -6],
      [2.4, 18, 6],
      [12, 2.4, 0],
    ] as const) {
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(w, d), white);
      bar.rotation.x = -Math.PI / 2;
      bar.position.set(x, 0.6, 0);
      h.add(bar);
    }
    this.scene.add(pad, h);
    this.addLandmarks();

    // The drone: about 18 cm across, like a Tello.
    const shell = new THREE.MeshStandardMaterial({ color: 0xf2f3f5, roughness: 0.45 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x23272e, roughness: 0.6 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(9, 4, 13), shell);
    body.position.y = 2;
    this.body.add(body);
    const camera = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 1, 20), dark);
    camera.rotation.x = Math.PI / 2;
    camera.position.set(0, 2, -6.8);
    this.body.add(camera);
    // The camera looks forwards (−z in the drone's frame), from just in front of its lens.
    this.nose.position.set(0, 2, -7.5);
    this.body.add(this.nose);
    this.light = new THREE.MeshBasicMaterial({ color: 0x3ddc84 });
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.7, 12, 8), this.light);
    led.position.set(0, 4.2, -5);
    this.body.add(led);
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.2, 9), shell);
      arm.position.set(sx * 4.5, 2.4, sz * 4.5);
      arm.rotation.y = sx * sz * rad(45);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 2.2, 16), dark);
      hub.position.set(sx * 7.6, 2.6, sz * 7.6);
      const guard = new THREE.Mesh(new THREE.TorusGeometry(4.4, 0.35, 8, 40), shell);
      guard.rotation.x = Math.PI / 2;
      guard.position.set(sx * 7.6, 3.4, sz * 7.6);
      const rotor = new THREE.Group();
      const blade = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.2, 0.9), new THREE.MeshStandardMaterial({ color: 0x9aa3ad, transparent: true, opacity: 0.85 }));
      const blade2 = blade.clone();
      blade2.rotation.y = Math.PI / 2;
      rotor.add(blade, blade2);
      rotor.position.set(sx * 7.6, 3.9, sz * 7.6);
      this.rotors.push(rotor);
      this.body.add(arm, hub, guard, rotor);
    }
    this.body.rotation.order = 'YXZ';
    this.drone.add(this.body);
    this.scene.add(this.drone);

    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(10, 32), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.5;
    this.scene.add(this.shadow);

    this.path = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xd6000f }));
    this.scene.add(this.path, this.limitsGroup);

    this.setTheme(theme);
    this.resetView();
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    this.fit();
  }

  dispose(): void {
    this.resize.disconnect();
    this.controls.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
    });
    this.noseRenderer?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  setTheme(theme: 'light' | 'dark'): void {
    this.scene.background = new THREE.Color(theme === 'dark' ? 0x161a21 : 0xdfe7f0);
    (this.ground.material as THREE.MeshStandardMaterial).color.set(theme === 'dark' ? 0x2a2f38 : 0xcfd6df);
    this.dirty = true;
  }

  /** The learner's limits: a see-through cylinder, the fence round the take-off spot up to the height ceiling. */
  setLimits(l: DroneLimits): void {
    this.limitsGroup.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.limitsGroup.clear();
    const wall = new THREE.Mesh(
      new THREE.CylinderGeometry(l.fenceRadius, l.fenceRadius, l.maxHeight, 96, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xe53935, transparent: true, opacity: 0.06, side: THREE.DoubleSide, depthWrite: false }),
    );
    wall.position.y = l.maxHeight / 2;
    const edge = (y: number) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(l.fenceRadius, 1.2, 6, 160), new THREE.MeshBasicMaterial({ color: 0xe53935, transparent: true, opacity: 0.55 }));
      ring.rotation.x = Math.PI / 2;
      ring.position.y = y;
      return ring;
    };
    this.limitsGroup.add(wall, edge(0.8), edge(l.maxHeight));
    this.dirty = true;
  }

  /** Things to look at with the drone's camera: a gate to fly through, coloured towers, a tree and a wall with a sign. */
  private addLandmarks(): void {
    const mat = (color: number) => new THREE.MeshStandardMaterial({ color, roughness: 0.7 });
    const put = (m: THREE.Object3D, x: number, y: number, z: number) => {
      m.position.set(x, y, z);
      m.traverse((o) => ((o as THREE.Mesh).castShadow = true));
      this.scene.add(m);
    };
    // A gate 2 m ahead of the pad, 1 m wide and 1 m high: posts and a bar.
    const gate = new THREE.Group();
    for (const x of [-50, 50]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(6, 130, 6), mat(0xf57c00));
      post.position.set(x, 65, 0);
      gate.add(post);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(106, 6, 6), mat(0xf57c00));
    bar.position.set(0, 130, 0);
    gate.add(bar);
    put(gate, 0, 0, -200);
    // Coloured towers, for colour and distance.
    for (const [x, z, h, c] of [
      [-250, -150, 160, 0xe53935],
      [250, -180, 220, 0x1e88e5],
      [-180, 220, 120, 0x43a047],
      [300, 200, 180, 0xfdd835],
    ] as const)
      put(new THREE.Mesh(new THREE.BoxGeometry(40, h, 40), mat(c)), x, h / 2, z);
    // A tree.
    const tree = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(6, 8, 80, 12), mat(0x6d4c41));
    trunk.position.y = 40;
    const crown = new THREE.Mesh(new THREE.ConeGeometry(45, 120, 16), mat(0x2e7d32));
    crown.position.y = 130;
    tree.add(trunk, crown);
    put(tree, -320, 0, -320);
    // A wall far ahead with a sign on it.
    const sign = document.createElement('canvas');
    sign.width = 512;
    sign.height = 128;
    const g = sign.getContext('2d')!;
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 512, 128);
    g.fillStyle = '#e50914';
    g.font = 'bold 72px Nunito, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('TARIRO', 256, 68);
    const tex = new THREE.CanvasTexture(sign);
    tex.colorSpace = THREE.SRGBColorSpace;
    const wall = new THREE.Mesh(new THREE.BoxGeometry(400, 200, 10), [mat(0xb0bec5), mat(0xb0bec5), mat(0xb0bec5), mat(0xb0bec5), new THREE.MeshStandardMaterial({ map: tex }), mat(0xb0bec5)]);
    put(wall, 0, 100, -600);
  }

  /** Draw what the drone's camera sees into `canvas` on every frame, or stop (null). */
  attachCamera(canvas: HTMLCanvasElement | null): void {
    this.noseRenderer?.dispose();
    this.noseRenderer = undefined;
    if (!canvas) return;
    this.noseRenderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    this.noseRenderer.outputColorSpace = THREE.SRGBColorSpace;
    this.noseRenderer.setSize(canvas.width, canvas.height, false);
    this.nose.aspect = canvas.width / canvas.height;
    this.nose.updateProjectionMatrix();
    this.noseRenderer.render(this.scene, this.nose);
  }

  resetView(): void {
    // Close enough to see the drone (18 cm across) flying a 1 m square round the pad.
    this.camera.position.set(110, 150, 190);
    this.controls.target.set(40, 55, -60);
    this.controls.update();
    this.dirty = true;
  }

  /** Draw the drone where the simulator has it, and its path so far. */
  update(s: DroneState, path: readonly PathPoint[], dt: number): void {
    const at = toScene(s.x, s.y, s.z);
    this.drone.position.copy(at);
    this.body.rotation.y = -rad(s.heading);
    this.body.rotation.x = -rad(s.pitch);
    this.body.rotation.z = -rad(s.roll);
    const spinning = s.flying && s.phase !== 'falling';
    for (const [i, r] of this.rotors.entries()) r.rotation.y += (spinning ? 40 : 0) * dt * (i % 2 ? 1 : -1);
    const pose = `${s.x},${s.y},${s.z},${s.heading},${s.pitch},${s.roll},${s.phase},${s.battery < 20}`;
    if (spinning || pose !== this.drawn) this.dirty = true;
    this.drawn = pose;
    this.light.color.setHex(s.phase === 'falling' ? 0xff3b30 : s.battery < 20 ? 0xffb300 : s.flying ? 0x3ddc84 : 0x7a8594);
    this.shadow.position.set(at.x, 0.5, at.z);
    const k = Math.max(0.3, 1 - s.z / 600);
    this.shadow.scale.setScalar(k);
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.28 * k;
    if (path.length !== this.pathCount) {
      this.pathCount = path.length;
      this.path.geometry.dispose();
      this.path.geometry = new THREE.BufferGeometry().setFromPoints(path.map((p) => toScene(p.x, p.y, p.z)));
      this.dirty = true;
    }
    if (this.follow) {
      const target = at.clone();
      const moved = target.sub(this.controls.target).multiplyScalar(Math.min(1, dt * 3));
      this.controls.target.add(moved);
      this.camera.position.add(moved);
      if (moved.lengthSq() > 1e-6) this.dirty = true;
    }
    // Damping still easing the view after a drag: draw until it settles.
    if (this.controls.update()) this.dirty = true;
    // Hidden (a phone showing the blocks): nothing to draw into.
    const shown = this.host.clientWidth > 1 && this.host.clientHeight > 1;
    if (this.dirty && shown) {
      this.renderer.render(this.scene, this.camera);
      this.dirty = false;
    }
    // The drone's camera panel shows (and may be recording) every frame.
    this.noseRenderer?.render(this.scene, this.nose);
  }

  private fit(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (w < 2 || h < 2) return;
    // The canvas is sized by CSS (it fills the view); only its drawing buffer follows the view here.
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // A tall view (a phone held upright) keeps the width a 4:3 view shows, so the pad and the gate stay in it.
    const across = Math.tan(rad(FOV / 2)) * (4 / 3);
    this.camera.fov = this.camera.aspect < 4 / 3 ? (2 * Math.atan(across / this.camera.aspect) * 180) / Math.PI : FOV;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }
}
