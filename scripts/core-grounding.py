"""Reproducible Phase 3G.3 Core V02 structural grounding & thermal-mask audit.

Audits the actual shipped PNG bytes under public/assets/deeper/environments/core/
with all decorative effects disabled (no contact-shade, no glow, no thermal, no
particles) against Batch 02B.2.1 rig treads, all 4 track frames, and all 12 auger
frames across phone, tablet, and wide registration profiles.

Includes both:
  1. Canonical structural methodology (matching scripts/grounding-e2e.mjs):
     - Left tread 99/99, right tread 98/98 (y in [373..392], alpha == 255)
     - Flat soles 130/130 (66 left + 64 right at y == 392)
     - Connected 70-source-pixel rock support beneath every canonical column
     - Exact 13-source-pixel drill burial across all 12 auger frames
  2. Expanded silhouette diagnostic (full tread height, any alpha > 0):
     - Retains the 4 explained curved upper-sidewall pixels.

The thermal-mask audit fails explicitly unless all 3 protected-{phone,tablet,wide}.png
reference files are present (unless --skip-masks is explicitly passed).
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
PROFILES = ("phone", "tablet", "wide")
MASK_KINDS = ("current", "light", "particles", "shimmer")
REQUIRED_CONNECTED_ROCK_ROWS = 70


def _build_2x_canvas(items: list[dict]) -> Image.Image:
    canvas = Image.new("RGBA", (384, 512), (0, 0, 0, 0))
    for p in items:
        src = Image.open(CORE_DIR / f"{p['asset']}.png").convert("RGBA")
        up = src.resize((src.width * 2, src.height * 2), Image.Resampling.NEAREST)
        canvas.alpha_composite(up, (int(2 * p["x"] + 192), int(2 * p["y"] + 273)))
    return canvas


def _audit_canonical(profile: str) -> dict:
    tpl = CORE_META["templates"][profile]
    rock_p = next(p for p in tpl if p["asset"] == "rock-bench-and-cut-face")
    burial_p = next(p for p in tpl if p["asset"] == "burial-edge")
    near_p = next(p for p in tpl if p["asset"] == "near-field")

    rock_img = _build_2x_canvas([rock_p])
    fg_img = _build_2x_canvas([burial_p, near_p])

    treads = {}
    for side in ("left", "right"):
        meta = next(x for x in RIG_META["layers"] if x["id"] == f"rig.track.{side}")
        im = Image.open(RIG_DIR / meta["file"]).convert("RGBA")
        per_frame = []
        for frame in range(4):
            tread = Image.new("RGBA", (384, 512), (0, 0, 0, 0))
            crop = im.crop((frame * meta["w"], 0, (frame + 1) * meta["w"], meta["h"]))
            tread.alpha_composite(crop, (meta["x"], meta["y"]))
            backed = 0
            total = 0
            flat_backed = 0
            flat_total = 0
            connected_70 = 0
            min_connected = None
            max_connected = None
            for x in range(meta["x"], meta["x"] + meta["w"]):
                y = 392
                while y >= 373 and tread.getpixel((x, y))[3] == 0:
                    y -= 1
                if y < 373:
                    continue
                total += 1
                if rock_img.getpixel((x, y + 1))[3] == 255:
                    backed += 1
                depth = 0
                while y + 1 + depth < 512 and rock_img.getpixel((x, y + 1 + depth))[3] == 255:
                    depth += 1
                if depth >= REQUIRED_CONNECTED_ROCK_ROWS:
                    connected_70 += 1
                min_connected = depth if min_connected is None else min(min_connected, depth)
                max_connected = depth if max_connected is None else max(max_connected, depth)
                if y == 392:
                    flat_total += 1
                    if rock_img.getpixel((x, y + 1))[3] == 255:
                        flat_backed += 1
            per_frame.append(
                {
                    "frame": frame,
                    "supported": backed,
                    "total": total,
                    "flatSupported": flat_backed,
                    "flatTotal": flat_total,
                    "connected70": connected_70,
                    "minConnectedRows": min_connected,
                    "maxConnectedRows": max_connected,
                }
            )
        treads[side] = per_frame

    # Check exact burial across all 12 auger frames at center x=192
    bit_meta = next(x for x in RIG_META["layers"] if x["id"] == "rig.bit")
    bit_im = Image.open(RIG_DIR / bit_meta["file"]).convert("RGBA")
    auger_burial = []
    for frame in range(12):
        b = Image.new("RGBA", (384, 512), (0, 0, 0, 0))
        crop = bit_im.crop((frame * bit_meta["w"], 0, (frame + 1) * bit_meta["w"], bit_meta["h"]))
        b.alpha_composite(crop, (bit_meta["x"], bit_meta["y"]))
        tip_y = max(y for y in range(512) if b.getpixel((192, y))[3] == 255)
        rows = 0
        while tip_y - rows >= 0 and fg_img.getpixel((192, tip_y - rows))[3] == 255:
            rows += 1
        auger_burial.append({"frame": frame, "tipY": tip_y, "buriedRows": rows})

    return {
        "profile": profile,
        "treads": treads,
        "augerBurial12Frames": auger_burial,
    }


def _audit_expanded_wide() -> dict:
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
    return treads


def _audit_masks(protected_dir: Path | None, skip_masks: bool) -> tuple[str, dict, int]:
    if skip_masks:
        return "skipped", {}, 0
    if protected_dir is None:
        raise FileNotFoundError(
            "Missing --protected-dir containing protected-phone.png, protected-tablet.png, "
            "and protected-wide.png (pass --skip-masks only to intentionally skip the mask audit)."
        )
    if not protected_dir.exists():
        raise FileNotFoundError(f"Protected reference directory does not exist: {protected_dir}")

    missing = [f"protected-{prof}.png" for prof in PROFILES if not (protected_dir / f"protected-{prof}.png").is_file()]
    if missing:
        raise FileNotFoundError(
            f"Missing required protected reference file(s) in {protected_dir}: {', '.join(missing)}"
        )

    mask_audit = {}
    total_checked = 0
    for prof in PROFILES:
        prot = Image.open(protected_dir / f"protected-{prof}.png").convert("RGBA")
        pp = prot.load()
        for kind in MASK_KINDS:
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
            total_checked += checked
            mask_audit[f"mask-{kind}-{prof}"] = {
                "size": list(m.size),
                "protectedPixelsChecked": checked,
                "violations": violations,
            }
    if len(mask_audit) != len(PROFILES) * len(MASK_KINDS) or total_checked == 0:
        raise RuntimeError(f"Incomplete thermal mask audit: evaluated {len(mask_audit)} masks, {total_checked} pixels")
    return "passed", mask_audit, total_checked


def audit(protected_dir: Path | None = None, skip_masks: bool = False) -> dict:
    canonical = {prof: _audit_canonical(prof) for prof in PROFILES}
    expanded = _audit_expanded_wide()
    mask_status, mask_audit, total_checked = _audit_masks(protected_dir, skip_masks)
    return {
        "rigOriginLogical": [OX, OY],
        "canonicalGrounding": canonical,
        "expandedSilhouetteWide": expanded,
        "maskAuditStatus": mask_status,
        "maskAuditEvaluated": len(mask_audit),
        "maskAuditTotalProtectedPixels": total_checked,
        "maskAudit": mask_audit,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--protected-dir", type=Path, default=None)
    parser.add_argument("--skip-masks", action="store_true")
    parser.add_argument("--out", type=Path, default=None)
    args = parser.parse_args()

    report = audit(args.protected_dir, args.skip_masks)
    text = json.dumps(report, indent=2) + "\n"
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(text)
    print(text, end="")

    # Hard assertions on canonical grounding across all 3 profiles, 4 track frames, and 12 auger frames
    for prof, data in report["canonicalGrounding"].items():
        for side, expected_cols, expected_flat in (("left", 99, 66), ("right", 98, 64)):
            for f in data["treads"][side]:
                assert f["supported"] == expected_cols and f["total"] == expected_cols, (
                    f"{prof} {side} frame {f['frame']} canonical tread mismatch: {f}"
                )
                assert f["flatSupported"] == expected_flat and f["flatTotal"] == expected_flat, (
                    f"{prof} {side} frame {f['frame']} flat sole mismatch: {f}"
                )
                assert f["connected70"] == expected_cols, (
                    f"{prof} {side} frame {f['frame']} connected-70 support mismatch: {f}"
                )
        for ab in data["augerBurial12Frames"]:
            assert ab["tipY"] == 503 and ab["buriedRows"] == 13, (
                f"{prof} auger frame {ab['frame']} burial mismatch: {ab}"
            )

    # Hard assertion on expanded flat-sole diagnostic
    for lid, stats in report["expandedSilhouetteWide"].items():
        assert stats["flatSupported"] == stats["flatTotal"], f"Expanded flat-sole gap in {lid}: {stats}"

    # Hard assertions on thermal exclusion masks when not explicitly skipped
    if report["maskAuditStatus"] != "skipped":
        assert report["maskAuditEvaluated"] == 12, f"Expected 12 masks evaluated, got {report['maskAuditEvaluated']}"
        for name, m in report["maskAudit"].items():
            assert m["violations"] == 0, f"Thermal mask violation in {name}: {m}"


if __name__ == "__main__":
    main()
