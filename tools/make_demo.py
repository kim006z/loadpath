#!/usr/bin/env python3
"""Build the LoadPath demo video from real screenshots of the deployed app.

Every product frame is a screenshot of https://kim006z.github.io/loadpath/ taken while
using the app (files in screenshots/), pushed in slowly so it reads as a film rather than
a slideshow. Title, CI and end cards are drawn here.

    python3 tools/make_demo.py

Requires: Pillow, ffmpeg.
"""
from __future__ import annotations

import pathlib
import shutil
import subprocess
from dataclasses import dataclass
from typing import Optional, Tuple

from PIL import Image, ImageDraw, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = ROOT / "screenshots"
DOCS = ROOT / "docs"
VIDEO = DOCS / "demo.mp4"

W, H = 1280, 720
FPS = 30
CAPTION_H = 88

BG = (11, 16, 20)
INK = (231, 238, 242)
DIM = (143, 163, 176)
TEAL = (126, 242, 176)
DIM_TEAL = (44, 107, 76)
CAPTION_BG = (7, 11, 14)

SANS = "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.ttf"
MONO = "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf"


def font(path: str, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(path, size)


@dataclass
class Scene:
    kind: str                      # "title" | "shot" | "ci" | "end"
    seconds: float
    caption: str = ""
    image: Optional[str] = None
    crop: Optional[Tuple[int, int, int, int]] = None
    zoom: Tuple[float, float] = (1.0, 1.05)
    mode: str = "contain"          # "contain" keeps the whole screen; "cover" fills the frame
    kicker: str = ""
    headline: str = ""
    sub: str = ""


CANVAS = (60, 250, 1470, 760)       # the drawing area, holding the whole truss
DIALOG_OPT = (560, 135, 1360, 805)  # the optimiser summary card
DIALOG_VERIFY = (560, 82, 1360, 862)  # the verification card, which is taller


SCENES = [
    Scene("title", 5.5, kicker="STEM FOR TOMORROW 2026", headline="LoadPath",
          sub="Draw a truss. See where the load goes."),
    Scene("shot", 14.0, image="00-bridge.png", zoom=(0.97, 0.97),
          caption="A 12 m Warren truss with five 30 kN deck loads. It solves as you draw: 23 members, 850 kg of steel."),
    Scene("shot", 13.0, image="01-forces.png", zoom=(0.97, 0.97),
          caption="Blue pulls, pink pushes: 128 kN of tension in the bottom chord at midspan, 135 kN of compression up top."),
    Scene("shot", 11.0, image="02-deflection.png", zoom=(0.97, 0.97),
          caption="The deflected shape, exaggerated 200 times: 5.8 mm at midspan against a 40 mm limit."),
    Scene("shot", 12.0, image="03-mechanism.png", zoom=(0.97, 0.97),
          caption="Delete one member of a determinate truss and it is no longer a structure. LoadPath says so."),
    Scene("shot", 12.0, image="04-playground.png", zoom=(0.97, 0.97),
          caption="Here is the other half of the problem: an over-braced portal, 38 members, none above 20%."),
    Scene("shot", 17.0, image="05-optimised.png", crop=DIALOG_OPT, zoom=(0.98, 1.0),
          caption="Eleven passes, each removing the least-used member the frame can lose without failing."),
    Scene("shot", 12.0, image="06-final-design.png", zoom=(0.97, 0.97),
          caption="27 members instead of 38. Same loads, same limits, 575 kg instead of 836."),
    Scene("shot", 16.0, image="07-verify.png", crop=DIALOG_VERIFY, zoom=(0.98, 1.0),
          caption="The solver is measured against PL/EA, a two-bar closed form, joint equilibrium and energy balance."),
    Scene("ci", 13.0, caption="39 tests, 197 assertions, run in CI against the exact file the browser loads."),
    Scene("end", 8.0, headline="LoadPath",
          sub="kim006z.github.io/loadpath\ngithub.com/kim006z/loadpath"),
]


def ease(t: float) -> float:
    return t * t * (3 - 2 * t)


def fit_image(path: pathlib.Path, crop, target_w: int, target_h: int, zoom: float,
              mode: str = "contain") -> Image.Image:
    img = Image.open(path).convert("RGB")
    if crop:
        img = img.crop(crop)
    if mode == "cover":
        scale = max(target_w / img.width, target_h / img.height) * zoom
        img = img.resize((max(1, int(img.width * scale)), max(1, int(img.height * scale))), Image.LANCZOS)
        left = (img.width - target_w) // 2
        top = (img.height - target_h) // 2
        return img.crop((left, top, left + target_w, top + target_h))
    scale = min(target_w / img.width, target_h / img.height) * zoom
    img = img.resize((max(1, int(img.width * scale)), max(1, int(img.height * scale))), Image.LANCZOS)
    frame = Image.new("RGB", (target_w, target_h), BG)
    frame.paste(img, ((target_w - img.width) // 2, (target_h - img.height) // 2))
    return frame


def draw_caption(frame: Image.Image, text: str) -> None:
    if not text:
        return
    d = ImageDraw.Draw(frame)
    d.rectangle([0, H - CAPTION_H, W, H], fill=CAPTION_BG)
    d.rectangle([0, H - CAPTION_H, W, H - CAPTION_H + 2], fill=(24, 38, 46))
    f = font(SANS, 26)
    words = text.split()
    lines, cur = [], ""
    for w in words:
        trial = (cur + " " + w).strip()
        if d.textlength(trial, font=f) <= W - 120:
            cur = trial
        else:
            lines.append(cur)
            cur = w
    lines.append(cur)
    y = H - CAPTION_H + 16
    for line in lines[:2]:
        tw = d.textlength(line, font=f)
        d.text(((W - tw) / 2, y), line, font=f, fill=INK)
        y += 32


def gradient_bg() -> Image.Image:
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    for i in range(H):
        t = i / H
        d.line([(0, i), (W, i)], fill=(int(BG[0] + 8 * t), int(BG[1] + 16 * t), int(BG[2] + 18 * t)))
    return img


def truss_motif(d: ImageDraw.ImageDraw, x0: int, y0: int, width: int, height: int, panels: int = 5) -> None:
    """A quiet Warren truss: bottom chord, top chord, zig-zag web."""
    step = width / panels
    bottom = [(x0 + i * step, y0 + height) for i in range(panels + 1)]
    top = [(x0 + i * step, y0) for i in range(panels + 1)]
    for a, b in zip(bottom, bottom[1:]):
        d.line([a, b], fill=DIM_TEAL, width=3)
    for a, b in zip(top, top[1:]):
        d.line([a, b], fill=DIM_TEAL, width=3)
    for i in range(panels):
        d.line([bottom[i], top[i]], fill=DIM_TEAL, width=3)
        d.line([top[i], bottom[i + 1]], fill=DIM_TEAL, width=3)
    for p in bottom + top:
        d.ellipse([p[0] - 4, p[1] - 4, p[0] + 4, p[1] + 4], fill=TEAL)


def title_frame(kicker: str, headline: str, sub: str) -> Image.Image:
    img = gradient_bg()
    d = ImageDraw.Draw(img)
    truss_motif(d, 100, 92, 320, 110, panels=4)
    d.text((96, 240), kicker, font=font(MONO, 20), fill=TEAL)
    d.text((92, 276), headline, font=font(SANS, 92), fill=INK)
    d.rectangle([96, 396, 196, 402], fill=TEAL)
    d.text((96, 432), sub, font=font(SANS, 33), fill=DIM)
    d.text((96, 520), "39 tests · 197 assertions · every number checked in the browser",
           font=font(SANS, 22), fill=(96, 118, 130))
    return img


def end_frame(headline: str, sub: str) -> Image.Image:
    img = gradient_bg()
    d = ImageDraw.Draw(img)
    truss_motif(d, 96, 300, 300, 96, panels=4)
    d.text((96, 200), headline, font=font(SANS, 74), fill=INK)
    d.rectangle([96, 288, 172, 294], fill=TEAL)
    y = 448
    for line in sub.split("\n"):
        d.text((96, y), line, font=font(SANS, 26), fill=DIM)
        y += 42
    return img


def ci_frame() -> Image.Image:
    img = gradient_bg()
    d = ImageDraw.Draw(img)
    d.text((96, 84), "GITHUB ACTIONS · CI", font=font(MONO, 20), fill=TEAL)
    lines = [
        "$ python3 tests/run_tests.py",
        "39/39 tests passed, 0 failed, 197 assertions",
        "",
        "$ check that index.html loads every asset",
        "assets wired",
        "",
        "Axial bar        PL/EA              < 1e-9",
        "Two-bar truss    PL/(2EA sin²θ)     < 1e-8",
        "Energy balance   ½N²L/EA = ½f·u     < 1e-8",
        "",
        "✓ CI  success  (13s)",
    ]
    y = 140
    mono = font(MONO, 24)
    for line in lines:
        if line.startswith("39/39") or line.startswith("✓"):
            colour = TEAL
        elif line.startswith("Axial") or line.startswith("Two-bar") or line.startswith("Energy"):
            colour = (198, 212, 220)
        elif line:
            colour = INK
        else:
            colour = DIM
        d.text((116, y), line, font=mono, fill=colour)
        y += 42 if line else 26
    return img


def render_scene_frames(scene: Scene, idx: int, tmp: pathlib.Path) -> int:
    frames = int(round(scene.seconds * FPS))
    if scene.kind in ("title", "end", "ci"):
        if scene.kind == "title":
            base = title_frame(scene.kicker, scene.headline, scene.sub)
        elif scene.kind == "end":
            base = end_frame(scene.headline, scene.sub)
        else:
            base = ci_frame()
        for i in range(frames):
            t = ease(i / max(1, frames - 1))
            zoom = 1.0 + 0.025 * t
            big = base.resize((int(W * zoom), int(H * zoom)), Image.LANCZOS)
            left = (big.width - W) // 2
            top = (big.height - H) // 2
            out = big.crop((left, top, left + W, top + H))
            draw_caption(out, scene.caption)
            out.save(tmp / f"f{idx:05d}.png")
            idx += 1
        return idx

    src = SHOTS / scene.image
    # One resample per scene, then a caption per frame: a screenshot does not need to be
    # re-scaled 400 times to hold still.
    base = fit_image(src, scene.crop, W, H, scene.zoom[1], scene.mode)
    for i in range(frames):
        frame = base.copy()
        draw_caption(frame, scene.caption)
        frame.save(tmp / f"f{idx:05d}.png")
        idx += 1
    return idx


def main() -> int:
    DOCS.mkdir(exist_ok=True)
    tmp = ROOT / ".frames"
    if tmp.exists():
        shutil.rmtree(tmp)
    tmp.mkdir()

    idx = 0
    for scene in SCENES:
        idx = render_scene_frames(scene, idx, tmp)

    cmd = [
        "ffmpeg", "-y", "-framerate", str(FPS), "-i", str(tmp / "f%05d.png"),
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20", "-preset", "medium",
        "-movflags", "+faststart", str(VIDEO),
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    shutil.rmtree(tmp, ignore_errors=True)
    print("wrote", VIDEO, "frames", idx, "seconds", round(idx / FPS, 1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
