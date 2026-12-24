/**
 * The Part Creator's 3D view: the part on a millimetre grid, turned with the mouse or a finger,
 * shapes picked by clicking them and moved, turned or resized with a gizmo. Draws only when something
 * changed (it sits open beside the bench for a long time).
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type { CustomPart } from '@tariro-studio/core';
import { buildPartObject, type PartObject } from '../bench/customPartModel';

export type GizmoMode = 'translate' | 'rotate' | 'scale';
/** Where a pin or attachment point lands when the model is clicked: where clicked, on a 2.54 mm grid, or on the nearest edge. */
export type PlaceSnap = 'off' | 'grid' | 'edge';
/** A header's pitch: pins snap to it. */
export const PITCH_MM = 2.54;

export interface PartSceneEvents {
  /** A shape was clicked (undefined: empty space). `add`: with Shift or Ctrl, to add to the selection. */
  pick(shapeId: string | undefined, add: boolean): void;
  /** The gizmo moved the selected shapes: their new position, rotation (degrees) and scale. */
  transformed(changes: Array<{ id: string; position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number] }>): void;
  /** Placing a pin or attachment point: where the model was clicked (part frame) and the surface's outward direction. */
  placed(at: [number, number, number], normal: [number, number, number]): void;
}

/** To the nearest `step`, with no float noise (10.1, not 10.100000000000001). */
const round = (v: number, step = 0.5) => Number((Math.round(v / step) * step).toFixed(3));
const deg = (r: number) => Math.round(THREE.MathUtils.radToDeg(r) * 10) / 10;

export class PartScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(40, 1, 1, 20000);
  private readonly controls: OrbitControls;
  private readonly gizmo: TransformControls;
  /** The gizmo holds this: one shape's object, or a pivot for a group of them. */
  private readonly pivot = new THREE.Object3D();
  private part: PartObject | undefined;
  private def: CustomPart | undefined;
  private selected: string[] = [];
  private placing = false;
  private snap: PlaceSnap = 'grid';
  private dirty = true;
  private frame = 0;
  private readonly resize: ResizeObserver;
  private readonly raycaster = new THREE.Raycaster();
  private readonly selectionBox = new THREE.Box3Helper(new THREE.Box3(), 0xe50914);
  private dragStart: Map<string, THREE.Matrix4> | undefined;
  private pivotStart = new THREE.Matrix4();
  private down: { x: number; y: number } | undefined;
  private readonly grid: THREE.GridHelper;

  constructor(
    private readonly host: HTMLElement,
    private readonly events: PartSceneEvents,
    theme: 'light' | 'dark',
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, coarse ? 1.5 : 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'pc-canvas';
    this.renderer.domElement.setAttribute('data-testid', 'pc-canvas');
    host.appendChild(this.renderer.domElement);

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x60656f, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.8);
    key.position.set(-120, 260, 180);
    const rim = new THREE.DirectionalLight(0xffffff, 0.6);
    rim.position.set(200, 120, -200);
    this.scene.add(key, rim);
    // 1 cm squares over a 30 cm table, with a darker line every 5 cm.
    this.grid = new THREE.GridHelper(300, 30, 0x9aa3b0, 0xc9d0da);
    this.scene.add(this.grid, this.pivot, this.selectionBox);
    this.selectionBox.visible = false;

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = THREE.MathUtils.degToRad(175);
    this.controls.minDistance = 10;
    this.controls.maxDistance = 3000;
    this.controls.addEventListener('change', () => (this.dirty = true));

    this.gizmo = new TransformControls(this.camera, this.renderer.domElement);
    this.gizmo.setSize(coarse ? 1.3 : 0.9);
    this.gizmo.setTranslationSnap(0.5);
    this.gizmo.setRotationSnap(THREE.MathUtils.degToRad(5));
    this.gizmo.addEventListener('change', () => (this.dirty = true));
    this.gizmo.addEventListener('dragging-changed', (e) => {
      const dragging = (e as unknown as { value: boolean }).value;
      this.controls.enabled = !dragging;
      if (dragging) this.beginDrag();
      else this.endDrag();
    });
    this.gizmo.addEventListener('objectChange', () => this.followPivot());
    this.scene.add(this.gizmo.getHelper());

    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => (this.down = { x: e.clientX, y: e.clientY }));
    el.addEventListener('pointerup', (e) => {
      const d = this.down;
      this.down = undefined;
      // A click, not a drag of the view or the gizmo.
      if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5 || this.gizmo.dragging) return;
      this.click(e);
    });

    this.setTheme(theme);
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    this.fit();
    const tick = () => {
      if (this.controls.update()) this.dirty = true;
      if (this.dirty && this.host.clientWidth > 1) {
        this.renderer.render(this.scene, this.camera);
        this.dirty = false;
      }
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.resize.disconnect();
    this.gizmo.detach();
    this.gizmo.dispose();
    this.controls.dispose();
    this.part?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  setTheme(theme: 'light' | 'dark'): void {
    this.scene.background = new THREE.Color(theme === 'dark' ? 0x1b2029 : 0xeef1f5);
    this.dirty = true;
  }

  /** Show this version of the part (rebuilt whole: a part is a few dozen shapes at most). */
  setPart(def: CustomPart, frame = false): void {
    const first = !this.def;
    this.def = def;
    this.gizmo.detach();
    if (this.part) {
      this.scene.remove(this.part.group);
      this.part.dispose();
    }
    this.part = buildPartObject(def, { mounts: true });
    this.scene.add(this.part.group);
    void this.part.ready.then(() => {
      this.dirty = true;
      this.updateSelection();
    });
    this.updateSelection();
    if (first || frame) this.frameAll();
    this.dirty = true;
  }

  setSelection(ids: string[]): void {
    this.selected = ids;
    this.updateSelection();
  }

  setMode(mode: GizmoMode): void {
    this.gizmo.setMode(mode);
    this.gizmo.setSpace(mode === 'scale' ? 'local' : 'world');
    this.dirty = true;
  }

  /** Clicking the model places a pin or attachment point instead of selecting. */
  setPlacing(on: boolean): void {
    this.placing = on;
    this.renderer.domElement.style.cursor = on ? 'crosshair' : '';
    this.updateSelection();
  }

  setSnap(snap: PlaceSnap): void {
    this.snap = snap;
  }

  /** Look at the whole part. */
  frameAll(): void {
    const box = this.part ? new THREE.Box3().setFromObject(this.part.group) : new THREE.Box3(new THREE.Vector3(-20, 0, -20), new THREE.Vector3(20, 20, 20));
    if (box.isEmpty()) box.set(new THREE.Vector3(-20, 0, -20), new THREE.Vector3(20, 20, 20));
    const centre = box.getCenter(new THREE.Vector3());
    const radius = Math.max(box.getSize(new THREE.Vector3()).length() / 2, 15);
    const fit = radius / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2)) / Math.min(1, this.camera.aspect);
    this.camera.position.copy(centre).add(new THREE.Vector3(0.75, 0.6, 1).normalize().multiplyScalar(fit * 1.05));
    this.controls.target.copy(centre);
    this.controls.update();
    this.dirty = true;
  }

  /** A picture of the part (for the library's list). */
  snapshot(size = 160): string {
    this.gizmo.getHelper().visible = false;
    this.selectionBox.visible = false;
    this.grid.visible = false;
    this.renderer.render(this.scene, this.camera);
    const src = this.renderer.domElement;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const s = Math.min(src.width, src.height);
    c.getContext('2d')?.drawImage(src, (src.width - s) / 2, (src.height - s) / 2, s, s, 0, 0, size, size);
    this.grid.visible = true;
    this.gizmo.getHelper().visible = true;
    this.updateSelection();
    return c.toDataURL('image/png');
  }

  private updateSelection(): void {
    const objs = this.selected.map((id) => this.part?.shapes.get(id)).filter((o): o is THREE.Object3D => !!o);
    if (!objs.length || this.placing) {
      this.gizmo.detach();
      this.selectionBox.visible = false;
      this.dirty = true;
      return;
    }
    const box = new THREE.Box3();
    for (const o of objs) box.expandByObject(o);
    this.selectionBox.box.copy(box);
    this.selectionBox.visible = true;
    if (objs.length === 1) this.gizmo.attach(objs[0]!);
    else {
      // A group: the gizmo moves a pivot at its middle, and the shapes follow it.
      this.pivot.position.copy(box.getCenter(new THREE.Vector3()));
      this.pivot.rotation.set(0, 0, 0);
      this.pivot.scale.set(1, 1, 1);
      this.pivot.updateMatrixWorld(true);
      this.gizmo.attach(this.pivot);
    }
    this.dirty = true;
  }

  private beginDrag(): void {
    this.dragStart = new Map(this.selected.flatMap((id) => {
      const o = this.part?.shapes.get(id);
      return o ? [[id, o.matrix.clone()] as const] : [];
    }));
    this.pivot.updateMatrix();
    this.pivotStart = this.pivot.matrix.clone();
  }

  private followPivot(): void {
    if (this.selected.length < 2 || !this.dragStart) return;
    this.pivot.updateMatrix();
    const delta = this.pivot.matrix.clone().multiply(this.pivotStart.clone().invert());
    for (const [id, start] of this.dragStart) {
      const o = this.part?.shapes.get(id);
      if (!o) continue;
      delta.clone().multiply(start).decompose(o.position, o.quaternion, o.scale);
    }
  }

  private endDrag(): void {
    if (!this.dragStart) return;
    const changes = [...this.dragStart.keys()].flatMap((id) => {
      const o = this.part?.shapes.get(id);
      if (!o) return [];
      const e = new THREE.Euler().setFromQuaternion(o.quaternion, 'XYZ');
      return [
        {
          id,
          position: [round(o.position.x), round(o.position.y), round(o.position.z)] as [number, number, number],
          rotation: [deg(e.x), deg(e.y), deg(e.z)] as [number, number, number],
          scale: [o.scale.x, o.scale.y, o.scale.z].map((v) => Math.min(100, Math.max(0.01, Math.round(v * 100) / 100))) as [number, number, number],
        },
      ];
    });
    this.dragStart = undefined;
    this.events.transformed(changes);
  }

  private click(e: PointerEvent): void {
    if (!this.part) return;
    const r = this.renderer.domElement.getBoundingClientRect();
    this.raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
    const hits = this.raycaster.intersectObjects([...this.part.shapes.values()], true);
    const hit = hits[0];
    if (this.placing) {
      if (!hit) return;
      this.part.group.updateMatrixWorld(true);
      const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
      const local = this.part.group.worldToLocal(this.snapped(hit, n));
      this.events.placed([round(local.x, 0.01), round(local.y, 0.01), round(local.z, 0.01)], [round(n.x, 0.01), round(n.y, 0.01), round(n.z, 0.01)]);
      return;
    }
    let o: THREE.Object3D | null = hit?.object ?? null;
    while (o && o.userData['shapeId'] === undefined) o = o.parent;
    this.events.pick(o?.userData['shapeId'] as string | undefined, e.shiftKey || e.ctrlKey || e.metaKey);
  }

  /**
   * Where a click on the model puts a pin: on the clicked face, moved onto a 2.54 mm grid across the
   * face (the part's own axes, its origin a grid point), or onto the face's nearest edge (the edge of
   * the shape's box, on that face), so pins line up as on a real header.
   */
  private snapped(hit: THREE.Intersection, normal: THREE.Vector3): THREE.Vector3 {
    const p = hit.point.clone();
    if (this.snap === 'off' || !this.part) return p;
    // The axis the face looks along stays as it is; the other two snap.
    const axis = (['x', 'y', 'z'] as const).reduce((a, k) => (Math.abs(normal[k]) > Math.abs(normal[a]) ? k : a), 'x' as 'x' | 'y' | 'z');
    if (this.snap === 'grid') {
      const local = this.part.group.worldToLocal(p.clone());
      for (const k of ['x', 'y', 'z'] as const) if (k !== axis) local[k] = Math.round(local[k] / PITCH_MM) * PITCH_MM;
      return this.part.group.localToWorld(local);
    }
    // Nearest edge of the face: in the hit shape's own frame, onto the closer side of its box.
    const obj = hit.object as THREE.Mesh;
    const geo = obj.geometry;
    if (!geo) return p;
    if (!geo.boundingBox) geo.computeBoundingBox();
    const box = geo.boundingBox!;
    const inObj = obj.worldToLocal(p.clone());
    const objNormal = normal.clone().transformDirection(obj.matrixWorld.clone().invert());
    const faceAxis = (['x', 'y', 'z'] as const).reduce((a, k) => (Math.abs(objNormal[k]) > Math.abs(objNormal[a]) ? k : a), 'x' as 'x' | 'y' | 'z');
    let best: { k: 'x' | 'y' | 'z'; v: number; d: number } | undefined;
    for (const k of ['x', 'y', 'z'] as const) {
      if (k === faceAxis) continue;
      for (const v of [box.min[k], box.max[k]]) {
        const d = Math.abs(inObj[k] - v);
        if (!best || d < best.d) best = { k, v, d };
      }
    }
    if (best) inObj[best.k] = best.v;
    return obj.localToWorld(inObj);
  }

  private fit(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (w < 2 || h < 2) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }
}
