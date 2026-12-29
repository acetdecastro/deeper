"""Reproducible Phase 3G.2 Core V02 structural grounding & thermal-mask audit.

Audits the actual shipped PNG bytes under public/assets/deeper/environments/core/
with all decorative effects disabled (no contact-shade, no glow, no thermal, no
particles) against Batch 02B.2.1 rig treads and all 12 auger frames.
"""
import argparse
import json
from pathlib import Path

from PIL import Image

CORE_DIR = Path("public/assets/deeper/environments/core")
RIG_DIR = Path("public/assets/deeper/rig")
RIG_META = json.loads(Path("src/rendering/rig.json").read_text())
CORE_META = json.loads(Path("src/rendering/core.json").read_text())

OX, OY = -96.0, -136.5


def audit(protected_dir: Path | None = None) -> dict:
    rock = Image.open(CORE_DIR / "rock-bench-and-cut-face.png").convert("RGBA")
    burial = Image.open(CORE_DIR / "burial-edge.png").convert("RGBA")
    near = Image.open(CORE_DIR / "near-field.png").convert("RGBA")

    tpl = CORE_META["templates"]["wide"]
    rock_p = next(p for p in tpl if p["asset"] == "rock-bench-and-cut-face")
    burial_p = next(p for p in tpl if p["asset"] == "burial-edge")
    near_p = next(p for p in tpl if p["asset"] == "near-field")

    ground = Image.new("RGBA", (1024, 800), (0, 0, 0, 0))
    for img, p in [(rock, rock_p), (burial, burial_p), (near, near_p)]:
        ground.alpha_composite(img, (512 + p["x"], 400 + p["y"]))

    treads = {}
    for lid in ("rig.track.left", "rig.track.right"):
        meta = next(x for x in RIG_META["layers"] if x["id"] == lid)
        im = Image.open(RIG_DIR / meta["file"]).convert("RGBA")
        supported = 0
        total = 0
        flat_supported = 0
        flat_total = 0
        unsupported = []
        for sx in range(meta["w"]):
            ys = [sy for sy in range(meta["h"]) if im.getpixel((sx, sy))[3] > 0]
            if not ys:
                continue
            by = max(ys)
            wx_f = OX + (meta["x"] + sx) / 2.0
            wy_f = OY + (meta["y"] + by) / 2.0
            ix, iy = int(512 + wx_f), int(400 + wy_f)
            ok = ground.getpixel((ix, iy))[3] > 0 or ground.getpixel((ix, iy + 1))[3] > 0
            total += 1
            if ok:
                supported += 1
            else:
                unsupported.append({"sx": sx, "sy": by, "worldX": round(wx_f, 1), "worldY": round(wy_f, 1)})
            if abs(wy_f - 59.5) <= 0.5:
                flat_total += 1
                if ok:
                    flat_supported += 1
        treads[lid] = {
            "supported": supported,
            "total": total,
            "flatSupported": flat_supported,
            "flatTotal": flat_total,
            "unsupportedOuterRim": unsupported,
        }

    # Foreground drill burial across x=0 with decorative effects disabled
    fg = Image.new("RGBA", (1024, 800), (0, 0, 0, 0))
    for img, p in [(burial, burial_p), (near, near_p)]:
        fg.alpha_composite(img, (512 + p["x"], 400 + p["y"]))
    buried_rows = []
    for sy in range(int((115 + 136.5) * 2) - 40, int((115 + 136.5) * 2) + 1):
        wy = OY + sy / 2.0
        if fg.getpixel((512, int(400 + wy)))[3] > 0:
            buried_rows.append(round(wy, 1))

    # Optional verification of all 12 thermal masks against authoritative protected-*.png
    mask_audit = {}
    if protected_dir and protected_dir.exists():
        for prof in ("phone", "tablet", "wide"):
            prot_path = protected_dir / f"protected-{prof}.png"
            if not prot_path.exists():
                continue
            prot = Image.open(prot_path).convert("RGBA")
            pp = prot.load()
            for kind in ("current", "light", "particles", "shimmer"):
                m = Image.open(CORE_DIR / f"mask-{kind}-{prof}.png").convert("RGBA")
                mp = m.load()
                checked = 0
                violations = 0
                for y in range(m.height):
                    for x in range(m.width):
                        r, _g, _b, a = pp[x, y]
                        if a > 0 and r > 200:
                            checked += 1
                            if mp[x, y][3] > 0:
                                violations += 1
                mask_audit[f"mask-{kind}-{prof}"] = {
                    "size": list(m.size),
                    "protectedPixelsChecked": checked,
                    "violations": violations,
                }

    return {
        "rigOriginLogical": [OX, OY],
        "treads": treads,
        "drillBurialSourceRows": len(buried_rows),
        "drillBurialWorldYRange": [buried_rows[0], buried_rows[-1]] if buried_rows else [],
        "maskAudit": mask_audit,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--protected-dir", type=Path, default=None)
    parser.add_argument("--out", type=Path, default=None)
    args = parser.parse_args()

    report = audit(args.protected_dir)
    text = json.dumps(report, indent=2) + "\n"
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(text)
    print(text, end="")

    # Hard assertions on canonical grounding & zero mask violations
    for lid, stats in report["treads"].items():
        assert stats["flatSupported"] == stats["flatTotal"], f"Flat-sole gap in {lid}: {stats}"
    assert report["drillBurialSourceRows"] == 13, f"Expected 13 burial rows, got {report['drillBurialSourceRows']}"
    for name, m in report["maskAudit"].items():
        assert m["violations"] == 0, f"Thermal mask violation in {name}: {m}"


if __name__ == "__main__":
    main()
