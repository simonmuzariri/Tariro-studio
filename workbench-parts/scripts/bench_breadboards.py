"""The workbench's breadboards (400 and 830 holes), built with the tariro-workbench-parts skill's breadboard
script (examples/breadboards_830_400_170.py): the same body, hole funnels, liners, spring clips and print, laid
out on the bench's own grid so every hole sits where the workbench expects it:

- rows a-e on the far side (glTF -z), f-j towards the learner, the centre channel 0.3" wide;
- power rails with one hole in every column, + on the outside (9.5 pitches from the centre) and - inside
  (8.5 pitches), as `holePosition()` in packages/core/src/sim/layout.ts places them.

Run:  SKILL_DIR=<the skill's folder> python3 workbench-parts/scripts/bench_breadboards.py
Writes workbench-parts/bench/bench-breadboard-half.glb and bench-breadboard-full.glb (origin: the board's
centre on its bottom face, so it stands on the table).
"""
import inspect
import os
import sys

SKILL = os.environ.get("SKILL_DIR")
if not SKILL:
    sys.exit("Set SKILL_DIR to the tariro-workbench-parts skill folder.")
sys.path.insert(0, os.path.join(SKILL, "scripts")); sys.path.insert(0, os.path.join(SKILL, "examples"))
import breadboards_830_400_170 as bb  # noqa: E402
from lib import export_glb  # noqa: E402

P = bb.P
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "bench")


def row_y(r):
    """Row a farthest from the learner: build +y is glTF -z."""
    k = bb.ROWS.index(r)
    return (3 * P / 2 + (4 - k) * P) if k < 5 else -(3 * P / 2 + (k - 5) * P)


def layout(spec):
    cols = spec["cols"]
    holes, rails = [], []
    for c in range(1, cols + 1):
        x = (c - (cols + 1) / 2) * P
        for r in bb.ROWS:
            holes.append((f"{r}{c}", x, row_y(r), f"col{c}_{'abcde' if r in 'abcde' else 'fghij'}"))
    x0, x1 = (1 - (cols + 1) / 2) * P, (cols - (cols + 1) / 2) * P
    for side, sgn in (("top", 1), ("bottom", -1)):
        for pol, y in (("plus", sgn * 9.5 * P), ("minus", sgn * 8.5 * P)):
            for c in range(1, cols + 1):
                holes.append((f"{side}_{pol}_{c}", (c - (cols + 1) / 2) * P, y, f"rail_{side}_{pol}"))
            rails.append((side, pol, y, (x0, x1)))
    return holes, rails


bb.row_y = row_y
bb.layout = layout
# The skill's print: numbers outside rows a and j (a is now on +y), and stripes on the outer side of the +
# rail and the inner side of the - rail (both rails sit beyond 21 mm here, so tell them apart at 22.5 mm).
src = inspect.getsource(bb.top_texture)
src = src.replace('(row_y("j") + 2.4, row_y("a") - 2.4)', '(row_y("j") - 2.4, row_y("a") + 2.4)').replace("abs(y) > 21", "abs(y) > 22.5")
exec(src, bb.__dict__)

os.makedirs(OUT, exist_ok=True)
for key, cols in (("half", 30), ("full", 63)):
    spec = dict(L=round(cols * P + 6.3, 2), W=54.6, cols=cols, rails=1, number_every=5 if cols > 30 else 1, title=str(400 if cols == 30 else 830))
    meshes, holes, rails = bb.board(spec)
    meta = dict(part=f"Solderless breadboard, {spec['title']} tie points (Tariro Studio bench grid)", units="m", up="+Y",
                origin="board centre, bottom face", size_mm=[spec["L"], spec["W"], bb.H], tie_points=len(holes))
    print(export_glb(meshes, os.path.join(OUT, f"bench-breadboard-{key}.glb"), [], meta), len(holes), "holes")
