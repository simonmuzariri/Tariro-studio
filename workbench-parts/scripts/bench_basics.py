"""The workbench's basic parts as they stand in a breadboard, built with the tariro-workbench-parts skill:
5 mm LEDs (red, yellow, green, blue, white), a 5 mm RGB LED (common cathode), a GL5528 light sensor (LDR),
a 1/4 W carbon-film resistor, a 6 x 6 mm tactile button, a slide switch, a trimmer potentiometer with a knob
and a 12 mm active buzzer.

Frame (the bench's part frame): the first leg's hole at the origin, the legs along +x on the breadboard's
2.54 mm grid (in the order of the part's legs in PART_KINDS), z = 0 the breadboard's top surface. The legs go
4 mm into the holes; each `pin_*` anchor sits where its leg enters its hole.

Run:  SKILL_DIR=<the skill's folder> python3 workbench-parts/scripts/bench_basics.py
Writes workbench-parts/bench/*.glb.

Sizes: 5 mm LED 5.0 mm dome, 5.8 mm flange, 8.6 mm tall (flange 3 mm above the board). RGB LED leads splay from
1.27 mm to the 2.54 mm grid. GL5528: 5.1 mm disc, leads 3.4 mm apart splayed to 5.08 mm. Resistor (1/4 W): body
6.3 x 2.4 mm, 0.6 mm leads bent down 10.16 mm apart. Tactile switch: 6.0 x 6.0 x 3.5 mm body, 3.5 mm plunger to
5.0 mm, legs 5.08 mm apart (the 2-pin kind). Slide switch: 8.6 x 3.6 x 3.6 mm steel-covered body, lever 2.0 mm.
Trimmer: 9.6 x 6.6 x 5.0 mm body, 6 mm knob. Active buzzer: 12.0 mm across, 9.5 mm tall, legs 7.62 mm apart.
"""
import os, sys
SKILL = os.environ.get("SKILL_DIR")
if not SKILL:
    sys.exit("Set SKILL_DIR to the tariro-workbench-parts skill folder.")
sys.path.insert(0, os.path.join(SKILL, "scripts")); sys.path.insert(0, os.path.join(SKILL, "examples"))
from lib import *  # noqa: E402,F403
from dht11 import pin_bar, PIN  # noqa: E402
import leds_5mm_smd_cob as leds  # noqa: E402
import rgb_led_modules as rgb  # noqa: E402
from ldr_module_lm393 import ldr_disc, ldr_materials, place  # noqa: E402
import numpy as np  # noqa: E402
import trimesh  # noqa: E402

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "bench")
os.makedirs(OUT, exist_ok=True)
P = 2.54
DEPTH = 4.0                                   # how far a leg goes into its hole
LEG = mat("leg_tinned_copper", (204, 205, 200), metal=1.0, rough=0.28)


def anchors_for(names, xs, kind="through_hole"):
    return [dict(name=f"pin_{n}", pos_mm=[x, 0, 0], dir_mm=[0, 0, -1], extras=dict(pin=n, number=i + 1, kind=kind, pitch_mm=P, hole_depth_mm=DEPTH))
            for i, (n, x) in enumerate(zip(names, xs))]


def meta(part, variant, **kw):
    return dict(part=part, variant=variant, units="m", up="+Y",
                origin="the first leg's breadboard hole, on the breadboard's top surface; legs along +X on the 2.54 mm grid", **kw)


def plastic(name, rgb_, seed, rough=0.5, size=256):
    col, nrm, mr = plastic_textures(rgb_, size=size, seed=seed, rough=rough)
    return mat(name, tex=col, nrm=nrm, mr=mr)


def cyl_uv(tm, axis_x0, axis_x1, centre_yz):
    """Cylindrical UVs about the x axis: u along x, v round the axis (seam mended per face)."""
    tm = tm.copy(); tm.unmerge_vertices()
    v = tm.vertices
    u = (v[:, 0] - axis_x0) / (axis_x1 - axis_x0)
    a = (np.arctan2(v[:, 2] - centre_yz[1], v[:, 1] - centre_yz[0]) / (2 * np.pi)) % 1.0
    f = tm.faces
    for tri in f:
        va = a[tri]
        if va.max() - va.min() > 0.5:
            a[tri] = np.where(va < 0.5, va + 1, va)
    return tm, np.c_[u, a]


def top_uv(tm, x0, x1, y0, y1):
    """Planar UVs from above (u = x, v = y), for printed tops."""
    return planar_uv(tm, x0, x1, y0, y1)


# ---------------------------------------------------------------- 5 mm LED
def build_led(colour):
    v = {"red": "red", "yellow": "yellow", "green": "green", "blue": "blue", "white": "white"}[colour]
    H = 3.0                                   # flange bottom above the board
    parts = leds.led5(v, x0=P / 2)            # cathode (flat) at x = 0, anode at x = 2.54
    flip = lambda m: m.mirror([1, 0, 0]).translate([P, 0, H])          # anode (long leg, +) to x = 0
    parts = {k: flip(m) for k, m in parts.items() if k != "legs"}
    legs = union([pin_bar([[x, 0, -DEPTH], [x, 0, H + 0.3]], w=0.5, t=0.5) for x in (0.0, P)])
    # The anode's stand-off kink (the longer leg), as on the real part.
    legs = legs + box(-0.4, 0.4, -0.18, 0.18, 1.0, 1.6)
    parts["legs"] = legs
    meshes = leds.led5_meshes(v, parts)
    meshes["legs"] = solid(to_trimesh(legs), LEG)
    lab, _, _, _, emit, _, vf, ifm, wl, _ = leds.VARIANTS[v]
    m = meta(f"LED 5 mm ({colour})", lab, electrical=dict(vf_v=vf, if_ma=ifm, max_if_ma=30, wavelength=wl, polarity="leg 0 = anode (+, long), leg 1 = cathode (-, flat side)"),
             emissive_nodes=dict(LED="glow", die="die"), light=emit)
    a = anchors_for(["A", "K"], [0.0, P])
    a.append(dict(name="light_source", pos_mm=[P / 2, 0, H + 4.9], dir_mm=[0, 0, 1], extras=dict(kind="led", node="glow", number=3)))
    return export_glb(meshes, f"{OUT}/bench-led-{colour}.glb", a, m)


# ---------------------------------------------------------------- RGB LED
def build_rgb():
    H = 4.0
    # Built along y (the skill's builder), then turned so the leads run along x: R, common, G, B.
    ends = [(0.0, k * P - 1.5 * P, -DEPTH - H) for k in range(4)]
    L = rgb.led5_rgb(0.0, 0.0, 0.0, ends)
    turn = lambda m: m.rotate([0, 0, -90]).translate([1.5 * P, 0, H])
    L2 = {k: turn(m) for k, m in L.items() if k != "ys"}
    meshes = rgb.led_meshes(L2)
    meshes["led_leads"] = solid(to_trimesh(L2["leads"]), LEG)
    a = anchors_for(["R", "GND", "G", "B"], [0.0, P, 2 * P, 3 * P])
    a.append(dict(name="light_source", pos_mm=[1.5 * P, 0, H + 8.6], dir_mm=[0, 0, 1], extras=dict(kind="rgb_led", node="led_glow", number=5)))
    m = meta("RGB LED 5 mm", "4-lead common cathode, water clear, leads splayed to the breadboard grid",
             electrical=dict(common="cathode (leg 1, the longest)", vf_v=dict(R=2.0, G=3.1, B=3.1), max_if_ma=20), emissive_nodes=dict(RGB="led_glow"))
    return export_glb(meshes, f"{OUT}/bench-rgb-led.glb", a, m)


# ---------------------------------------------------------------- LDR
def build_ldr():
    H = 5.0                                   # disc bottom above the board
    (face, fuv), rest = ldr_disc()
    R = np.eye(3)
    face = place(face, R, [P, 0, H]); rest = place(rest, R, [P, 0, H])
    # Straight down from the disc, then bent out to the 5.08 mm holes (a smooth bend, not a step).
    legs = union([leds.wire([[P + s * 1.7, 0, H + 0.2], [P + s * 1.7, 0, 3.0], [P + s * P, 0, 1.4], [P + s * P, 0, -DEPTH]], 0.22) for s in (-1, 1)])
    fmat, bmat = ldr_materials()
    meshes = {"ldr_face": textured(face, fuv, fmat), "ldr_body": solid(rest, bmat), "leads": solid(to_trimesh(legs), LEG)}
    a = anchors_for(["1", "2"], [0.0, 2 * P])
    a.append(dict(name="light_aperture", pos_mm=[P, 0, H + 2.0], dir_mm=[0, 0, 1], extras=dict(kind="sensor_face", number=3)))
    m = meta("Photoresistor (LDR)", "GL5528 5 mm CdS, leads splayed to 5.08 mm",
             electrical=dict(r_at_10lux_ohm=[8000, 20000], r_dark_ohm=1e6, gamma=0.6, polarity="none"))
    return export_glb(meshes, f"{OUT}/bench-ldr.glb", a, m)


# ---------------------------------------------------------------- resistor
RES_L, RES_R, RES_CAP = 6.3, 1.15, 1.3       # body length, waist radius, end-cap radius
RES_Z = 2.4                                   # axis height above the board


def res_body():
    """Dog-bone carbon-film body along x, centred at the origin."""
    h = RES_L / 2
    prof = [(0, -h), (RES_CAP * 0.82, -h), (RES_CAP, -h + 0.35), (RES_CAP, -h + 1.35), (RES_R, -h + 1.85),
            (RES_R, h - 1.85), (RES_CAP, h - 1.35), (RES_CAP, h - 0.35), (RES_CAP * 0.82, h), (0, h)]
    body = mf.CrossSection([prof]).revolve(72)
    return body.rotate([0, 90, 0])


def band_texture():
    """Carbon-film beige with 220 Ω bands (red red brown gold). u along the body, v round it. The bench
    repaints the bands for the resistor's value; the layout is BAND_U in the app."""
    W, Hh = 512, 64
    rng = np.random.default_rng(3)
    base = np.array([214, 190, 140], float)[None, None] * (1 + 0.03 * periodic_noise(Hh, 2, 4)[:Hh, :1][..., None].repeat(W, 1))
    base = np.broadcast_to(base, (Hh, W, 3)).copy()
    base *= 1 + rng.normal(0, 0.012, (Hh, W))[..., None]
    im = Image.fromarray(np.clip(base, 0, 255).astype(np.uint8)); d = ImageDraw.Draw(im)
    for u, c in ((0.27, (196, 28, 28)), (0.40, (196, 28, 28)), (0.53, (110, 62, 28)), (0.75, (201, 162, 39))):
        d.rectangle([int((u - 0.045) * W), 0, int((u + 0.045) * W), Hh], fill=c)
    return im


def build_resistor():
    span = 4 * P
    cx = span / 2
    body = res_body().translate([cx, 0, RES_Z])
    bt = to_trimesh(body)
    bt, buv = cyl_uv(bt, cx - RES_L / 2, cx + RES_L / 2, (0, RES_Z))
    lead = lambda x0, x1: pin_bar([[x0, 0, RES_Z], [x1, 0, RES_Z], [x1, 0, -DEPTH]], w=0.6, t=0.6)
    leads = lead(cx - RES_L / 2 + 0.3, 0.0) + lead(cx + RES_L / 2 - 0.3, span)
    # Rounded bends where the leads turn down.
    leads = leads + union([M.sphere(0.42, 16).translate([x, 0, RES_Z]) for x in (0.0, span)])
    meshes = {"resistor_body": textured(bt, buv, mat("resistor_bands", tex=band_texture(), rough=0.42)), "leads": solid(to_trimesh(leads), LEG)}
    a = anchors_for(["1", "2"], [0.0, span])
    m = meta("Resistor 1/4 W", "carbon film, leads bent to 10.16 mm (400 mil)",
             bands=dict(node="resistor_body", u_centres=[0.27, 0.40, 0.53, 0.75], u_width=0.09, note="u along the body from leg 1; the app paints the value's bands"),
             electrical=dict(power_w=0.25, tolerance="±5 % (gold)"))
    return export_glb(meshes, f"{OUT}/bench-resistor.glb", a, m)


# ---------------------------------------------------------------- tactile button 6 x 6
def build_button():
    cx = P                                     # legs at 0 and 5.08, the body between
    Hb = 3.5
    body = rbox(cx - 3, cx + 3, -3, 3, 0.3, Hb, 0.25)
    body = body - box(cx - 2.7, cx + 2.7, -2.7, 2.7, Hb - 0.2, Hb + 1)
    plate = box(cx - 3, cx + 3, -3, 3, Hb - 0.2, Hb) - cyl(cx, 0, Hb - 1, Hb + 1, 1.95, 64)
    # The plate's four folded tabs down the sides.
    tabs = union([box(cx + sx * 3 - 0.12 + (0.12 if sx > 0 else 0), cx + sx * 3 + (0.12 if sx > 0 else 0.12) - 0.12, -0.9, 0.9, 1.4, Hb) for sx in (-1, 1)])
    plate = plate + tabs
    plunger = M.batch_hull([cyl(cx, 0, Hb - 0.3, Hb + 1.2, 1.75, 64), cyl(cx, 0, Hb + 1.2, Hb + 1.5, 1.55, 64)])
    feet = union([cyl(cx + sx * 2.2, sy * 2.2, 0.0, 0.35, 0.45, 16) for sx in (-1, 1) for sy in (-1, 1)])
    legs = union([pin_bar([[x + (0.5 if x < cx else -0.5), 0, 0.9], [x, 0, 0.9], [x, 0, -1.0], [x + (0.35 if x < cx else -0.35), 0, -1.8], [x, 0, -2.6], [x, 0, -DEPTH]], w=0.7, t=0.3)
                  for x in (0.0, 2 * P)])
    meshes = {
        "switch_body": solid(to_trimesh(body + feet), plastic("tact_body_black", (24, 24, 26), 11, rough=0.6)),
        "cover_plate": solid(to_trimesh(plate), mat("tact_plate_steel", (186, 189, 194), metal=0.85, rough=0.34)),
        "plunger": solid(to_trimesh(plunger), mat("tact_plunger", (30, 30, 32), rough=0.42)),
        "legs": solid(to_trimesh(legs), LEG),
    }
    a = anchors_for(["1", "2"], [0.0, 2 * P])
    a.append(dict(name="press_axis", pos_mm=[cx, 0, Hb + 1.5], dir_mm=[0, 0, -1], extras=dict(kind="press_point", number=3, travel_mm=0.25, moving_nodes=["plunger"])))
    m = meta("Tactile switch 6 x 6 mm", "2-pin, 5 mm plunger", electrical=dict(action="pressing joins the two legs (normally open)", rating="12 V DC 50 mA"))
    return export_glb(meshes, f"{OUT}/bench-button.glb", a, m)


# ---------------------------------------------------------------- slide switch
def build_switch():
    cx = P
    L, W, Hb = 8.6, 3.6, 3.6
    base = rbox(cx - L / 2 + 0.2, cx + L / 2 - 0.2, -W / 2 + 0.15, W / 2 - 0.15, 0.4, 1.4, 0.2)
    cover = box(cx - L / 2, cx + L / 2, -W / 2, W / 2, 1.2, Hb) - box(cx - L / 2 + 0.25, cx + L / 2 - 0.25, -W / 2 + 0.25, W / 2 - 0.25, 0, Hb - 0.25)
    cover = cover - box(cx - 2.2, cx + 2.2, -0.8, 0.8, Hb - 1, Hb + 1)                       # slot for the lever
    ears = union([box(cx + s * (L / 2) - 0.12, cx + s * (L / 2) + 0.12, -0.8, 0.8, 0.0, 1.3) for s in (-1, 1)])
    inside = box(cx - L / 2 + 0.3, cx + L / 2 - 0.3, -W / 2 + 0.3, W / 2 - 0.3, 1.3, Hb - 0.3)
    lever = rbox(cx - 0.95, cx + 0.95, -0.6, 0.6, Hb - 0.6, Hb + 2.0, 0.2) + box(cx - 1.6, cx + 1.6, -0.75, 0.75, Hb - 0.9, Hb - 0.3)
    lever = lever - union([box(cx - 1.0, cx + 1.0, -0.7, 0.7, Hb + 0.4 + k * 0.45, Hb + 0.55 + k * 0.45) for k in range(3)])    # grip ridges
    legs = union([pin_bar([[x, 0, 0.6], [x, 0, -DEPTH]], w=0.8, t=0.3) for x in (0.0, 2 * P)])
    meshes = {
        "switch_base": solid(to_trimesh(base), plastic("slide_base_black", (26, 26, 28), 12, rough=0.62)),
        "switch_cover": solid(to_trimesh(cover + ears), mat("slide_cover_steel", (190, 193, 198), metal=0.85, rough=0.38)),
        "switch_inside": solid(to_trimesh(inside), mat("slide_inside", (14, 14, 15), rough=0.8)),
        "lever": solid(to_trimesh(lever), mat("slide_lever", (24, 24, 26), rough=0.45)),
        "legs": solid(to_trimesh(legs), LEG),
    }
    a = anchors_for(["COM", "ON"], [0.0, 2 * P])
    a.append(dict(name="lever_axis", pos_mm=[cx, 0, Hb], dir_mm=[1, 0, 0], extras=dict(kind="slide", number=3, travel_mm=1.2, node="lever", on="-x")))
    m = meta("Slide switch", "SPST, 2 legs 5.08 mm apart", electrical=dict(action="lever to leg 1 (−x): legs joined; to +x: open", rating="50 V DC 0.5 A"))
    return export_glb(meshes, f"{OUT}/bench-slide-switch.glb", a, m)


# ---------------------------------------------------------------- trimmer potentiometer with a knob
def pot_print():
    n = 256; im = Image.new("RGB", (n, n), (40, 104, 196)); d = ImageDraw.Draw(im)
    rng = np.random.default_rng(7)
    arr = np.asarray(im).astype(np.float32) * (1 + rng.normal(0, 0.02, (n, n))[..., None])
    im = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)); d = ImageDraw.Draw(im)
    # "103" (10 kΩ) printed up the strip beside the knob.
    t = Image.new("RGBA", (120, 40), (0, 0, 0, 0))
    ImageDraw.Draw(t).text((60, 20), "103", fill=(232, 236, 240, 255), font=ImageFont.truetype(FONT_BOLD, 30), anchor="mm")
    t = t.rotate(90, expand=True)
    im.paste(t, (int(n * 0.085 - t.width / 2), int(n * 0.5 - t.height / 2)), t)
    return im


def build_pot():
    cx, cy = P, 0.8
    W, D, Hb = 9.6, 6.6, 5.0
    body = rbox(cx - W / 2, cx + W / 2, cy - D / 2, cy + D / 2, 0.3, Hb, 0.35)
    body = body - cyl(cx, cy, Hb - 0.4, Hb + 1, 3.2, 64)                                     # well for the bushing
    bt = to_trimesh(body)
    top, bot, side = split_by_normal(bt)
    top, tuv = top_uv(top, cx - W / 2, cx + W / 2, cy - D / 2, cy + D / 2)
    rest = trimesh.util.concatenate([bot, side])
    bushing = cyl(cx, cy, Hb - 0.4, Hb + 0.4, 3.0, 64) - cyl(cx, cy, Hb, Hb + 1, 1.3, 32)
    # The knob: knurled (28 flutes), a skirt, a pointer groove on top; its own node turns about knob_axis.
    k0, k1 = Hb + 0.4, Hb + 4.4
    knob = M.batch_hull([cyl(cx, cy, k0, k0 + 0.8, 3.0, 64)]) + cyl(cx, cy, k0 + 0.8, k1 - 0.3, 2.6, 64)
    knob = knob + M.batch_hull([cyl(cx, cy, k1 - 0.3, k1 - 0.1, 2.6, 64), cyl(cx, cy, k1 - 0.1, k1, 2.4, 64)])
    for k in range(28):
        a = 2 * np.pi * k / 28
        knob = knob - box(-0.18, 0.18, 2.35, 3.2, k0 + 0.9, k1 - 0.4).rotate([0, 0, np.degrees(a)]).translate([cx, cy, 0])
    groove = box(cx - 0.25, cx + 0.25, cy - 2.2, cy - 0.3, k1 - 0.35, k1 + 0.1)
    knob = knob - groove
    pointer = box(cx - 0.22, cx + 0.22, cy - 2.15, cy - 0.35, k1 - 0.34, k1 - 0.3)
    legs = union([pin_bar([[x, cy - D / 2 + 1.0, 0.6], [x, 0, 0.6], [x, 0, -DEPTH]], w=0.7, t=0.3) for x in (0.0, P, 2 * P)])
    meshes = {
        "pot_top": textured(top, tuv, mat("pot_top_print", tex=pot_print(), rough=0.5)),
        "pot_body": solid(rest, plastic("pot_body_blue", (40, 104, 196), 21, rough=0.5)),
        "bushing": solid(to_trimesh(bushing), mat("pot_bushing", (196, 198, 202), metal=0.85, rough=0.35)),
        "knob": solid(to_trimesh(knob), plastic("pot_knob_white", (236, 236, 232), 22, rough=0.45)),
        "knob_pointer": solid(to_trimesh(pointer), mat("pot_knob_pointer", (214, 24, 26), rough=0.5)),
        "legs": solid(to_trimesh(legs), LEG),
    }
    a = anchors_for(["1", "W", "3"], [0.0, P, 2 * P])
    a.append(dict(name="knob_axis", pos_mm=[cx, cy, k0], dir_mm=[0, 0, 1], extras=dict(kind="rotation_axis", number=4, nodes=["knob", "knob_pointer"], range_deg=270, pointer_at_mid="-y")))
    m = meta("Potentiometer", "10 kΩ trimmer with a knob (3 legs in a row)", electrical=dict(ohms=10000, taper="linear", travel_deg=270, legs="ends on legs 1 and 3, the wiper on the middle leg"))
    return export_glb(meshes, f"{OUT}/bench-pot.glb", a, m)


# ---------------------------------------------------------------- active buzzer
def buzzer_top():
    n = 512; im = Image.new("RGB", (n, n), (20, 20, 22))
    fine = periodic_noise(n, 1.4, 31)
    arr = np.asarray(im).astype(np.float32) * (1 + 0.06 * fine[..., None])
    im = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)); d = ImageDraw.Draw(im)
    # Moulded ring and a white "+" over the + leg (at -x on the top, u = 0 side).
    d.ellipse([n * 0.12, n * 0.12, n * 0.88, n * 0.88], outline=(34, 34, 36), width=4)
    d.text((n * 0.24, n * 0.5), "+", fill=(226, 226, 222), font=ImageFont.truetype(FONT_BOLD, 70), anchor="mm")
    return im


def build_buzzer():
    cx = 1.5 * P
    R, Hb = 6.0, 9.5
    prof = [(0, 0.5), (R - 0.3, 0.5), (R, 0.8), (R, Hb - 0.6), (R - 0.6, Hb), (0, Hb)]
    body = mf.CrossSection([prof]).revolve(96).translate([cx, 0, 0])
    body = body - cyl(cx, 0, Hb - 2.5, Hb + 1, 1.0, 32)                                      # sound hole
    bt = to_trimesh(body)
    top, bot, side = split_by_normal(bt)
    top, tuv = top_uv(top, cx - R, cx + R, -R, R)
    hole = cyl(cx, 0, Hb - 2.6, Hb - 2.4, 1.0, 32)
    seal = cyl(cx, 0, 0.0, 0.5, R - 0.6, 96)                                                    # potting under the body
    legs = union([pin_bar([[x, 0, 0.5], [x, 0, -DEPTH]], w=0.6, t=0.6) for x in (0.0, 3 * P)])
    meshes = {
        "buzzer_top": textured(top, tuv, mat("buzzer_top", tex=buzzer_top(), rough=0.55)),
        "buzzer_body": solid(trimesh.util.concatenate([bot, side]), plastic("buzzer_body_black", (22, 22, 24), 41, rough=0.5)),
        "sound_hole": solid(to_trimesh(hole), mat("buzzer_hole", (4, 4, 5), rough=0.9)),
        "potting": solid(to_trimesh(seal), mat("buzzer_potting", (14, 14, 15), rough=0.7)),
        "legs": solid(to_trimesh(legs), LEG),
    }
    a = anchors_for(["+", "-"], [0.0, 3 * P])
    a.append(dict(name="sound_hole_axis", pos_mm=[cx, 0, Hb], dir_mm=[0, 0, 1], extras=dict(kind="sound_source", number=3)))
    m = meta("Active buzzer 12 mm", "5 V, built-in oscillator", electrical=dict(volts=[3.5, 5.5], current_ma=25, tone_hz=2700, polarity="leg 0 = + (long)"))
    return export_glb(meshes, f"{OUT}/bench-buzzer.glb", a, m)


if __name__ == "__main__":
    only = set(sys.argv[1:])
    jobs = dict(led=lambda: [build_led(c) for c in ("red", "yellow", "green", "blue", "white")], rgb=build_rgb, ldr=build_ldr,
                resistor=build_resistor, button=build_button, switch=build_switch, pot=build_pot, buzzer=build_buzzer)
    for name, job in jobs.items():
        if not only or name in only:
            print(name, job())
