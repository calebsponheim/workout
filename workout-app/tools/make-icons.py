"""Draw the app icon: an EL-phosphor dumbbell on black.

Built for iOS 26 Liquid Glass (which derives glass/tinted/clear variants from the
flat apple-touch-icon) and Android maskable icons:
  - full-bleed, opaque square; no baked corners, shadows or gloss (the OS adds them)
  - one bright glyph on black; luminance tiers instead of fine detail
  - glyph inside the central ~62% so the maskable safe circle (r = 40%) and the
    iOS squircle mask never clip it

Run from workout-app/:  python3 -I tools/make-icons.py
"""
from pathlib import Path
from PIL import Image, ImageDraw

S = 1024                       # master canvas
C = S // 2
BG = (0, 0, 0)
INK = (255, 176, 0)            # tier 4: EL amber, matches --ink in styles.css
BAR = (255, 176, 0, 210)       # tier 3: slightly dimmer bar reads as depth in glass modes


def rect(draw, cx_offset, half_w, half_h, fill, mirror=True):
    """Rectangle centered vertically, positioned by its center's x offset from canvas center."""
    for side in ((-1, 1) if mirror else (1,)):
        x = C + side * cx_offset
        draw.rectangle((x - half_w, C - half_h, x + half_w - 1, C + half_h - 1), fill=fill)


def master():
    base = Image.new("RGB", (S, S), BG)
    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    # Grip bar (spans between inner plates), drawn first so plates sit on top.
    d.rectangle((C - 240, C - 22, C + 240 - 1, C + 22 - 1), fill=BAR)
    # Plates, center outward: inner (tall), outer (shorter), collar (stub).
    rect(d, 196, 38, 168, INK)   # inner plate  x ≈ 158–234 from center
    rect(d, 268, 26, 120, INK)   # outer plate  x ≈ 242–294
    rect(d, 318, 16, 44, INK)    # collar       x ≈ 302–334
    base.paste(layer, (0, 0), layer)
    return base


def main():
    out = Path(__file__).resolve().parents[1] / "public"
    img = master()
    for size, name in ((180, "icon-180.png"), (192, "icon-192.png"), (512, "icon-512.png")):
        img.resize((size, size), Image.LANCZOS).save(out / name, optimize=True)
        print("wrote", name)


if __name__ == "__main__":
    main()
