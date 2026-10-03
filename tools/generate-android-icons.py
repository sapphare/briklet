#!/usr/bin/env python3
"""Regenerate Android launcher icons from the brand assets.

Run with Pillow available (project venv has it):
    macos/.venv/bin/python tools/generate-android-icons.py

What it writes into android/app/src/main/res/:
- Legacy launcher icons (API < 26): mipmap-{mdpi..xxxhdpi}/ic_launcher.png and
  ic_launcher_round.png = the full-bleed brand image (assets/brand/icon-full.png,
  app dark #1A1A1F with the orange mark) at the standard launcher sizes.
- Adaptive icons (API 26+): ic_launcher_foreground.png per density = the logo mark
  (assets/brand/icon.png) cropped to the VISIBLE mark's bounding box (alpha
  thresholded to skip the asymmetric near-transparent halo — raw getbbox() renders
  the B off-center), scaled so the whole mark fits inside the 72dp circle mask (no
  clipping on circle-masked launchers), and centered on a transparent canvas. The
  adaptive background color is set to the app dark #1A1A1F in
  values/ic_launcher_background.xml.
"""

import math
import os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = os.path.join(ROOT, "android", "app", "src", "main", "res")

MARK_SRC = os.path.join(ROOT, "assets", "brand", "icon.png")
FULL_SRC = os.path.join(ROOT, "assets", "brand", "icon-full.png")

APP_DARK = "#1A1A1F"
# The mark source has a faint, ASYMMETRIC near-transparent halo (soft glow).
# getbbox() on raw alpha includes it and returns an off-center crop window,
# which renders the B shifted (it landed ~8% left / ~3% down of center).
# Threshold the alpha first so the bbox matches the VISIBLE mark.
ALPHA_THRESHOLD = 16
# Fit the whole mark inside the 72dp-diameter circle mask (radius 36dp) — the
# most aggressive launcher mask. The mark is tall (927px vs 727px wide), so
# the previous "58% of canvas width" rule left ~23% of it outside the circle,
# clipping the B's top/bottom on circle-masked launchers (e.g. Pixel).
MASK_RADIUS_DP = 36
# Safety margin so density rounding can never push the mark past the circle.
MASK_MARGIN_DP = 2

# legacy launcher size per density (px)
LEGACY_SIZES = {
    "mdpi": 48,
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}
# adaptive canvas size per density (108dp)
ADAPTIVE_SIZES = {
    "mdpi": 108,
    "hdpi": 162,
    "xhdpi": 216,
    "xxhdpi": 324,
    "xxxhdpi": 432,
}


def main() -> None:
    full = Image.open(FULL_SRC).convert("RGBA")
    mark = Image.open(MARK_SRC).convert("RGBA")
    # Drop the source padding, measured on the VISIBLE mark only (see
    # ALPHA_THRESHOLD above) so the crop window is centered on the B.
    alpha = mark.getchannel("A").point(lambda v: 255 if v > ALPHA_THRESHOLD else 0)
    mark = mark.crop(alpha.getbbox())

    for density, size in LEGACY_SIZES.items():
        icon = full.resize((size, size), Image.LANCZOS)
        out_dir = os.path.join(RES, f"mipmap-{density}")
        icon.save(os.path.join(out_dir, "ic_launcher.png"))
        icon.save(os.path.join(out_dir, "ic_launcher_round.png"))

    # Scale so the mark's bounding box fits inside the mask circle (no part of
    # the B is clipped, in any direction, on circle-masked launchers).
    scale = (2 * (MASK_RADIUS_DP - MASK_MARGIN_DP)) / math.hypot(mark.width, mark.height)  # dp per source px
    for density, canvas in ADAPTIVE_SIZES.items():
        target_w = round(mark.width * scale * canvas / 108)
        fg = mark.resize((target_w, round(target_w * mark.height / mark.width)), Image.LANCZOS)
        sheet = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
        sheet.paste(fg, ((canvas - fg.width) // 2, (canvas - fg.height) // 2), fg)
        out_dir = os.path.join(RES, f"mipmap-{density}")
        sheet.save(os.path.join(out_dir, "ic_launcher_foreground.png"))

    bg_xml = os.path.join(RES, "values", "ic_launcher_background.xml")
    with open(bg_xml, "w") as f:
        f.write(
            '<?xml version="1.0" encoding="utf-8"?>\n'
            "<resources>\n"
            f'    <color name="ic_launcher_background">{APP_DARK}</color>\n'
            "</resources>\n"
        )

    print("Android launcher icons regenerated from brand assets.")


if __name__ == "__main__":
    main()
