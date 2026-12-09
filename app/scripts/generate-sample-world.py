#!/usr/bin/env python3
"""Generate public/sample-world.ply: a tiny, unmissable Gaussian splat scene.

A rainbow sphere shell (~500 big bright splats) around the origin plus a green
ground disc (~250 splats), so any working splat renderer shows obvious colour
from the spawn camera. Used as the "Try a sample world" control: if this
renders on a device but a 1M-splat .spz does not, the failure is file/size
specific; if this does not render either, the renderer itself is broken there.

PLY layout follows what @sparkjsdev/spark's PLY reader expects:
  x,y,z (float), f_dc_0/1/2 (float), opacity (float, sigmoid-applied),
  scale_0/1/2 (float, log-scale), rot_0 (quat W), rot_1/2/3 (quat X/Y/Z).
Colour: r = f_dc * SH_C0 + 0.5 with SH_C0 = 0.28209479.
"""

import math
import random
import struct
import sys
from pathlib import Path

SH_C0 = 0.28209479


def f_dc(channel: float) -> float:
    return (channel - 0.5) / SH_C0


def hsv_to_rgb(h: float, s: float, v: float) -> tuple[float, float, float]:
    i = int(h * 6) % 6
    f = h * 6 - int(h * 6)
    p, q, t = v * (1 - s), v * (1 - f * s), v * (1 - (1 - f) * s)
    if i == 0:
        return v, t, p
    if i == 1:
        return q, v, p
    if i == 2:
        return p, v, t
    if i == 3:
        return p, q, v
    if i == 4:
        return t, p, v
    return v, p, q


def main() -> None:
    random.seed(7)
    splats: list[tuple[float, float, float, float, float, float, float]] = []
    # x, y, z, r, g, b, scale_m
    # Rainbow sphere shell around (0, 1.5, 0), radius 2.5 m.
    for _ in range(520):
        # Fibonacci sphere for even coverage.
        i = len(splats)
        phi = math.acos(1 - 2 * ((i + 0.5) / 520))
        theta = math.pi * (1 + 5**0.5) * i
        r = 2.5
        x = r * math.sin(phi) * math.cos(theta)
        y = 1.5 + r * math.cos(phi)
        z = r * math.sin(phi) * math.sin(theta)
        hue = (math.atan2(z, x) / (2 * math.pi) + 0.5) % 1.0
        cr, cg, cb = hsv_to_rgb(hue, 0.95, 1.0)
        splats.append((x, max(y, 0.15), z, cr, cg, cb, 0.38))
    # Green ground disc at y = 0.05, radius 4 m.
    for _ in range(260):
        a = random.uniform(0, 2 * math.pi)
        rr = 4.0 * math.sqrt(random.random())
        x = rr * math.cos(a)
        z = rr * math.sin(a)
        g = random.uniform(0.45, 0.75)
        splats.append((x, 0.05, z, 0.10, g, 0.12, 0.55))

    out = Path(__file__).resolve().parent.parent / "public" / "sample-world.ply"
    header = (
        "ply\n"
        "format binary_little_endian 1.0\n"
        f"element vertex {len(splats)}\n"
        "property float x\n"
        "property float y\n"
        "property float z\n"
        "property float f_dc_0\n"
        "property float f_dc_1\n"
        "property float f_dc_2\n"
        "property float opacity\n"
        "property float scale_0\n"
        "property float scale_1\n"
        "property float scale_2\n"
        "property float rot_0\n"
        "property float rot_1\n"
        "property float rot_2\n"
        "property float rot_3\n"
        "end_header\n"
    ).encode("ascii")

    body = bytearray()
    log_scale = math.log(0.38)
    ground_log_scale = math.log(0.55)
    for idx, (x, y, z, cr, cg, cb, scale_m) in enumerate(splats):
        ls = ground_log_scale if idx >= 520 else log_scale
        body += struct.pack(
            "<14f",
            x, y, z,
            f_dc(cr), f_dc(cg), f_dc(cb),
            10.0,  # opacity logit -> ~1.0
            ls, ls, ls,
            1.0, 0.0, 0.0, 0.0,  # identity rotation (rot_0 = W)
        )

    out.write_bytes(header + bytes(body))
    print(f"wrote {out} ({len(splats)} splats, {out.stat().st_size} bytes)")


if __name__ == "__main__":
    sys.exit(main())
