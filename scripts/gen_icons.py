#!/usr/bin/env python3
"""Generate the Query Copilot icon set (dark tile + warm orange asterisk)."""
import math
import pathlib

from PIL import Image, ImageDraw

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "extension" / "icons"
OUT.mkdir(parents=True, exist_ok=True)

BG = (27, 26, 24, 255)
TILE = (36, 34, 32, 255)
BORDER = (58, 55, 51, 255)
ACCENT = (217, 119, 87, 255)


def rounded_tile(size, radius):
    scale = 4
    big = Image.new("RGBA", (size * scale, size * scale), (0, 0, 0, 0))
    draw = ImageDraw.Draw(big)
    draw.rounded_rectangle(
        [0, 0, size * scale - 1, size * scale - 1],
        radius=radius * scale,
        fill=TILE,
        outline=BORDER,
        width=max(1, scale),
    )
    return big.resize((size, size), Image.LANCZOS)


def asterisk(size):
    scale = 4
    big = Image.new("RGBA", (size * scale, size * scale), (0, 0, 0, 0))
    draw = ImageDraw.Draw(big)
    center = size * scale / 2
    length = size * scale * 0.30
    width = max(scale, int(size * scale * 0.075))
    for angle in (90, 30, 150):
        rad = math.radians(angle)
        dx = math.cos(rad) * length
        dy = math.sin(rad) * length
        draw.line(
            [(center - dx, center + dy), (center + dx, center - dy)],
            fill=ACCENT,
            width=width,
        )
    # rounded caps
    for angle in (90, 30, 150):
        rad = math.radians(angle)
        dx = math.cos(rad) * length
        dy = math.sin(rad) * length
        for sign in (-1, 1):
            x = center + sign * dx
            y = center - sign * dy
            draw.ellipse(
                [x - width / 2, y - width / 2, x + width / 2, y + width / 2],
                fill=ACCENT,
            )
    draw.ellipse(
        [center - width * 0.55, center - width * 0.55, center + width * 0.55, center + width * 0.55],
        fill=ACCENT,
    )
    return big.resize((size, size), Image.LANCZOS)


def build(size):
    base = rounded_tile(size, max(2, round(size * 0.21)))
    star = asterisk(size)
    base.alpha_composite(star)
    return base


for px in (16, 48, 128):
    icon = build(px)
    icon.save(OUT / f"icon{px}.png")
    print("wrote", (OUT / f"icon{px}.png").relative_to(ROOT))
