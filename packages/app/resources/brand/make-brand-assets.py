#!/usr/bin/env python3
"""
Makes Tariro Studio's icons and logo images from the two brand logos in this folder:

  tariro-studio-logo-square.jpg      the app icon (desktop installers, Android launcher, launch screen)
  tariro-studio-logo-horizontal.jpg  the logo in the app's title bar, and the pieces of the start-up
                                     animation (pyramid, wordmark without its red dot)

Run from packages/app:  python3 resources/brand/make-brand-assets.py   (needs Pillow)
"""
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

HERE = Path(__file__).resolve().parent
APP = HERE.parent.parent
RES = APP / "android/app/src/main/res"
ASSETS = APP / "src/renderer/src/assets"

square = Image.open(HERE / "tariro-studio-logo-square.jpg").convert("RGB")
horizontal = Image.open(HERE / "tariro-studio-logo-horizontal.jpg").convert("RGB")

# ───────── the square tile, its black corners made transparent ─────────
# The silver frame's outer edge (measured): x 21…1059, y 14…1055, corner radius about 228.
TILE_BOX = (20, 13, 1060, 1055)
RADIUS = 228


def rounded_mask(size, box, radius, scale=4):
    """An antialiased rounded rectangle (drawn 4× larger, then reduced)."""
    w, h = size
    m = Image.new("L", (w * scale, h * scale), 0)
    ImageDraw.Draw(m).rounded_rectangle([c * scale for c in box], radius=radius * scale, fill=255)
    return m.resize(size, Image.LANCZOS)


tile = square.convert("RGBA")
tile.putalpha(rounded_mask(square.size, TILE_BOX, RADIUS))
tile = tile.crop(TILE_BOX)  # 1040 × 1042: the tile alone
side = max(tile.size)
padded = Image.new("RGBA", (side, side), (0, 0, 0, 0))
padded.paste(tile, ((side - tile.width) // 2, (side - tile.height) // 2))
tile = padded

def transparent(img, cutoff=10):
    """White and silver on black → the same on transparent: alpha from brightness, colour unmixed
    from black. Pixels darker than `cutoff` (the black, and the tile's faint gloss) go clear."""
    rgb = img.convert("RGB")
    r_, g_, b_ = rgb.split()
    alpha = ImageChops.lighter(ImageChops.lighter(r_, g_), b_)
    out = Image.new("RGBA", rgb.size)
    px, a, o = rgb.load(), alpha.load(), out.load()
    for y in range(rgb.height):
        for x in range(rgb.width):
            k = a[x, y]
            if k < cutoff:
                o[x, y] = (0, 0, 0, 0)
            else:
                r, g, b = px[x, y]
                o[x, y] = (min(255, r * 255 // k), min(255, g * 255 // k), min(255, b * 255 // k), k)
    return out


# The tile's inner content (pyramid and wordmark) on transparent, without the frame or its gloss.
_inner = square.crop((110, 96, 970, 956))
# The frame's gloss reaches into the top-left corner: a band above the line (410, 0)–(0, 350).
ImageDraw.Draw(_inner).polygon([(0, 0), (410, 0), (0, 350)], fill=(0, 0, 0))
inner = transparent(_inner, cutoff=70)


def save(img, path, size):
    path.parent.mkdir(parents=True, exist_ok=True)
    img.resize((size, size), Image.LANCZOS).save(path)


# Desktop installers (electron-builder makes the Windows .ico and Linux icons from this).
save(tile, APP / "build/icon.png", 512)
save(tile, HERE / "icon-1024.png", 1024)

# Android: the legacy square icon, the round one, and the adaptive icon's foreground (the
# content in the middle 60 %, where every launcher's mask keeps it) on a black background.
for density, (legacy, fg) in {"mdpi": (48, 108), "hdpi": (72, 162), "xhdpi": (96, 216), "xxhdpi": (144, 324), "xxxhdpi": (192, 432)}.items():
    d = RES / f"mipmap-{density}"
    save(tile, d / "ic_launcher.png", legacy)
    # Round: the content on a black disc.
    big = 1024
    disc = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    ImageDraw.Draw(disc).ellipse([0, 0, big - 1, big - 1], fill=(0, 0, 0, 255))
    content = inner.resize((int(big * 0.78), int(big * 0.78)), Image.LANCZOS)
    disc.alpha_composite(content, ((big - content.width) // 2, (big - content.height) // 2))
    circle = Image.new("L", (big, big), 0)
    ImageDraw.Draw(circle).ellipse([0, 0, big - 1, big - 1], fill=255)
    disc.putalpha(circle)
    save(disc, d / "ic_launcher_round.png", legacy)
    # Adaptive foreground.
    canvas = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    c = inner.resize((int(big * 0.6), int(big * 0.6)), Image.LANCZOS)
    canvas.alpha_composite(c, ((big - c.width) // 2, (big - c.height) // 2))
    save(canvas, d / "ic_launcher_foreground.png", fg)
(RES / "values/ic_launcher_background.xml").write_text(
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#000000</color>\n</resources>\n'
)

# Android launch screens: the tile in the middle of black.
for path in sorted(RES.glob("drawable*/splash.png")):
    w, h = Image.open(path).size
    screen = Image.new("RGB", (w, h), (0, 0, 0))
    s = int(min(w, h) * 0.42)
    t = tile.resize((s, s), Image.LANCZOS)
    screen.paste(t, ((w - s) // 2, (h - s) // 2), t)
    screen.save(path)

# ───────── the horizontal logo: transparent, for the title bar and the animation ─────────
CROP = (56, 100, 842, 338)  # the logo's content (pyramid x 64…331, divider 353…359, wordmark 390…834)


logo = transparent(horizontal.crop(CROP))
logo.save(ASSETS / "logo.png")
logo.save(ASSETS / "logo-dark.png")

# Animation pieces (coordinates relative to CROP): the pyramid, and the wordmark with its red dot
# taken out (the animation lights it up on its own, like an LED).
ox, oy = CROP[0], CROP[1]
logo.crop((64 - ox - 4, 0, 331 - ox + 4, logo.height)).save(ASSETS / "brand-pyramid.png")
word = horizontal.crop((384, CROP[1], 842, CROP[3])).copy()
ImageDraw.Draw(word).ellipse([642 - 384 - 3, 143 - oy - 3, 671 - 384 + 3, 171 - oy + 3], fill=(0, 0, 0))
transparent(word).save(ASSETS / "brand-wordmark.png")
print("logo", logo.size, "wordmark", word.size, "dot centre", ((642 + 671) / 2 - 384, (143 + 171) / 2 - oy), "dot size", 671 - 642)
