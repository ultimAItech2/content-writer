"""
Generate the placeholder app icon in every size the web app and the Android app need.
Replace with your own logo: put a square PNG (≥1024px) at scripts/icon-source.png and re-run:

    python3 scripts/make-icons.py
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "scripts" / "icon-source.png"
BG = (47, 91, 211)  # matches --accent in globals.css
FG = (255, 255, 255)


def find_font(size: int):
    for p in [
        "/usr/share/fonts/opentype/inter/Inter-Bold.otf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ]:
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default(size=size)


def base(size: int, safe_zone: float) -> Image.Image:
    """Full-bleed square. `safe_zone` shrinks the artwork for maskable/adaptive icons."""
    if SOURCE.exists():
        img = Image.new("RGBA", (size, size), BG + (255,))
        art = Image.open(SOURCE).convert("RGBA")
        inner = int(size * safe_zone)
        art = art.resize((inner, inner), Image.LANCZOS)
        img.alpha_composite(art, ((size - inner) // 2, (size - inner) // 2))
        return img
    img = Image.new("RGBA", (size, size), BG + (255,))
    d = ImageDraw.Draw(img)
    font = find_font(int(size * 0.38 * safe_zone / 0.8))
    d.text((size / 2, size / 2), "CH", font=font, fill=FG, anchor="mm")
    return img


def rounded(img: Image.Image, radius_ratio=0.22) -> Image.Image:
    size = img.size[0]
    mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * radius_ratio), fill=255)
    out = Image.new("RGBA", img.size, (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out


def save(img: Image.Image, path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, optimize=True)
    print("wrote", path.relative_to(ROOT))


# Web app (manifest + favicon)
web = ROOT / "public" / "icons"
save(rounded(base(192, 0.8)), web / "icon-192.png")
save(rounded(base(512, 0.8)), web / "icon-512.png")
save(base(512, 0.6), web / "maskable-512.png")  # full-bleed, content inside the 80% safe zone
save(rounded(base(180, 0.8)), web / "apple-touch-icon.png")

# Android launcher icons (legacy square + round), and the 512px Play Store icon
res = ROOT / "android" / "app" / "src" / "main" / "res"
for density, px in {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}.items():
    save(rounded(base(px * 4, 0.8)).resize((px, px), Image.LANCZOS), res / f"mipmap-{density}" / "ic_launcher.png")
    # Adaptive icon foreground: 108dp canvas, artwork inside the inner 66dp
    fg_px = px * 108 // 48
    fg = Image.new("RGBA", (fg_px, fg_px), (0, 0, 0, 0))
    art = base(fg_px * 4, 0.6).resize((fg_px, fg_px), Image.LANCZOS)
    fg.paste(art, (0, 0))
    save(fg, res / f"mipmap-{density}" / "ic_launcher_foreground.png")
    # Splash screen image shown while the web app loads
    save(rounded(base(px * 4 * 2, 0.8)).resize((px * 2, px * 2), Image.LANCZOS), res / f"drawable-{density}" / "splash.png")
save(base(512, 0.8), ROOT / "android" / "play-store-icon-512.png")
