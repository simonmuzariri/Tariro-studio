/**
 * The 3D board made in the page, with no engine: the board cut from its outline with every hole in it,
 * and a body for each part, built from its footprint as in the parts lists. boardModel.ts paints it from
 * the core's boardDrawings, the same shapes its Gerbers are written from.
 *
 * Frame: metres, x right, y up from the board's bottom face, z = the editor's y.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { partLook, pcbLayout as B } from '@tariro-studio/core';
import { pictureOf } from './boardBodies';
import { buildBody } from './partBodies';

const ring = (pts: B.Pt[]) => pts.map((p) => new THREE.Vector2(p.x, p.y));

/** The outline of a hole or slot, `n` points round. */
function holeRing(h: B.Hole, r: number, n: number): B.Pt[] {
  const along = Math.atan2(h.b.y - h.a.y, h.b.x - h.a.x);
  const pts: B.Pt[] = [];
  const slot = Math.hypot(h.a.x - h.b.x, h.a.y - h.b.y) > 1e-4;
  for (let i = 0; i < n; i++) {
    const a = along + Math.PI / 2 + (2 * Math.PI * i) / n;
    const c = i < n / 2 ? h.a : h.b;
    pts.push({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
    if (slot && i === n / 2 - 1) pts.push({ x: h.a.x + r * Math.cos(along - Math.PI / 2), y: h.a.y + r * Math.sin(along - Math.PI / 2) });
    if (slot && i === n - 1) pts.push({ x: h.b.x + r * Math.cos(along + Math.PI / 2), y: h.b.y + r * Math.sin(along + Math.PI / 2) });
  }
  return pts;
}

/** The bare board: its body, cut and drilled, and the metal in its plated holes. Meshes named as the engine names them. */
export function bareBoard(view: B.BoardView): THREE.Group {
  const t = view.thickness;
  const box = B.boardBox(view);
  const loops = view.outline.loops.length ? [...view.outline.loops].sort((a, b) => Math.abs(B.polyArea(b)) - Math.abs(B.polyArea(a))) : [[{ x: box.x0, y: box.y0 }, { x: box.x1, y: box.y0 }, { x: box.x1, y: box.y1 }, { x: box.x0, y: box.y1 }]];
  // The largest outline is the board; one inside a board is cut out of it, one outside is another board.
  const boards: Array<{ outer: B.Pt[]; cuts: B.Pt[][] }> = [];
  for (const l of loops) {
    const within = boards.find((b) => B.inPoly(l[0]!, b.outer));
    if (within) within.cuts.push(l);
    else boards.push({ outer: l, cuts: [] });
  }
  const holes = B.boardHoles(view);
  // A crowded board's vias are drawn, not drilled: hundreds of tiny holes cost more than they show.
  const drilled = holes.filter((h) => !h.via || holes.length < 700);
  const up = new THREE.Matrix4().makeRotationX(Math.PI / 2).premultiply(new THREE.Matrix4().makeTranslation(0, t, 0)).premultiply(new THREE.Matrix4().makeScale(0.001, 0.001, 0.001));
  const bodies: THREE.BufferGeometry[] = [];
  const barrels: THREE.BufferGeometry[] = [];
  const cut: B.Hole[] = [];
  for (const b of boards) {
    const shape = new THREE.Shape(ring(b.outer));
    shape.holes = b.cuts.map((c) => new THREE.Path(ring(c)));
    for (const h of drilled) {
      const r = h.d / 2;
      // Holes that run over an edge or into each other would break the cutting: those are only drawn.
      const clear = (p: B.Pt) => B.inPoly(p, b.outer) && B.ptPolyEdgeDist(p, b.outer) > r + 0.02 && b.cuts.every((c) => !B.inPoly(p, c) && B.ptPolyEdgeDist(p, c) > r + 0.02);
      if (r < 0.02 || !clear(h.a) || !clear(h.b)) continue;
      if (cut.some((o) => B.segSegDist(o.a, o.b, h.a, h.b) < o.d / 2 + r + 0.02)) continue;
      cut.push(h);
      shape.holes.push(new THREE.Path(ring(holeRing(h, r, h.via ? 12 : 24))));
    }
    bodies.push(new THREE.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false, curveSegments: 1 }).applyMatrix4(up));
  }
  for (const h of cut) {
    if (!h.plated) continue;
    const pts = holeRing(h, h.d / 2 - 0.012, h.via ? 12 : 24);
    const P: number[] = [];
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length]!;
      P.push(p.x, 0, p.y, q.x, 0, q.y, q.x, t, q.y, p.x, 0, p.y, q.x, t, q.y, p.x, t, p.y);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P.map((v) => v / 1000), 3));
    g.computeVertexNormals();
    barrels.push(g);
  }
  const out = new THREE.Group();
  const add = (list: THREE.BufferGeometry[], name: string) => {
    const g = list.length ? mergeGeometries(list) : null;
    for (const x of list) x.dispose();
    if (!g) return;
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial());
    m.name = name;
    out.add(m);
  };
  add(bodies, 'board_PCB');
  add(barrels, 'board_pad');
  return out;
}

// ───────────────────────── the parts

/** One mesh for each material of a body, so a full board stays quick to draw. */
function baked(body: THREE.Group): THREE.Group {
  body.updateMatrixWorld(true);
  const by = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const out = new THREE.Group();
  body.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.visible) return;
    if (Array.isArray(m.material)) {
      const c = m.clone(false);
      m.matrixWorld.decompose(c.position, c.quaternion, c.scale);
      out.add(c);
      return;
    }
    const src = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    if (!src.getAttribute('normal')) src.computeVertexNormals();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', src.getAttribute('position'));
    g.setAttribute('normal', src.getAttribute('normal'));
    const n = src.getAttribute('position').count;
    g.setAttribute('uv', src.getAttribute('uv') ?? new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
    by.set(m.material, [...(by.get(m.material) ?? []), g.applyMatrix4(m.matrixWorld)]);
  });
  let i = 0;
  for (const [mat, list] of by) {
    const g = list.length === 1 ? list[0]! : mergeGeometries(list);
    const add = (geo: THREE.BufferGeometry) => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = `${(mat.name || 'body').replace(/[^A-Za-z0-9_]/g, '_')}_${i++}`;
      out.add(mesh);
    };
    if (g) add(g);
    else list.forEach(add);
  }
  return out;
}

/** Bodies made so far, by what they look like: a board has many of the same, and is drawn again as it is edited. */
const made = new Map<string, Promise<THREE.Group | null>>();

/** Tariro's own body for each part, in its place on the board and named by its reference. */
export async function partBodies(view: B.BoardView, wanted: (f: B.BrdFootprint) => boolean): Promise<THREE.Group[]> {
  const out = await Promise.all(
    view.footprints.map(async (f) => {
      if (f.dnp || !f.pads.length || !wanted(f)) return null;
      const look = partLook(f.lib, pictureOf(f));
      if (!look) return null;
      const key = JSON.stringify(look);
      let body = made.get(key);
      if (!body) {
        if (made.size > 200) made.clear();
        // A part that cannot be drawn is left off; the board still shows.
        made.set(key, (body = buildBody(look).then(baked).catch(() => (made.delete(key), null))));
      }
      const proto = await body;
      if (!proto) return null;
      const g = new THREE.Group();
      g.name = f.ref;
      const inner = proto.clone(true);
      inner.traverse((o) => {
        o.castShadow = o.receiveShadow = true;
      });
      // A part on the back is the same part turned over, about the footprint's own x.
      if (f.side === 'bottom') inner.rotation.x = Math.PI;
      g.add(inner);
      g.scale.setScalar(0.001);
      g.position.set(f.at.x / 1000, f.side === 'bottom' ? 0 : view.thickness / 1000, f.at.y / 1000);
      g.rotation.y = (f.angle * Math.PI) / 180;
      return g;
    }),
  );
  return out.filter((g) => g !== null);
}
