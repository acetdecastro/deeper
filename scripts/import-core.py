"""Verify and import the approved Batch 03D.2 Iron Ocean Core V02 + Thermal runtime (Python 3 + Pillow)."""
import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

from PIL import Image

EXPECTED_ARCHIVE_SHA256 = "98d8a4a89effd204d2dccb837ce97d29807addf05fcaab5e642a4da065904531"
EXPECTED_ARCHIVE_BYTES = 1653244
MANIFEST_PATH = "runtime/manifest.json"
SHA256SUMS_PATH = "SHA256SUMS.txt"
ROOT = Path("public/assets/deeper")
BASE_FILL = "#0f0d1e"

EXCLUDED_ASSET_KEYS = {
    "protected",
    "protected-phone",
    "protected-tablet",
    "protected-wide",
    "ui-clear-phone",
    "ui-clear-wide",
}

VIEW_SCALES: dict[str, float] = {
    "375x667": 10 / 9,
    "390x844": 7 / 6,
    "430x932": 6 / 5,
    "768x1024": 2,
    "844x390": 1,
    "1280x720": 2,
    "1440x900": 2,
    "1920x1080": 3,
    "2560x1080": 3,
}


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def verified_archive(path: str) -> ZipFile:
    data = Path(path).read_bytes()
    if len(data) != EXPECTED_ARCHIVE_BYTES:
        raise ValueError(f"Unexpected size for {path}: {len(data)} != {EXPECTED_ARCHIVE_BYTES}")
    actual = digest(data)
    if actual != EXPECTED_ARCHIVE_SHA256:
        raise ValueError(f"Unexpected SHA-256 for {path}: {actual} != {EXPECTED_ARCHIVE_SHA256}")
    source = ZipFile(io.BytesIO(data))
    names = source.namelist()
    if len(set(names)) != len(names):
        raise ValueError("Duplicate entry in runtime archive")
    for name in names:
        if ":" in name or name.startswith("/") or "\\" in name or ".." in PurePosixPath(name).parts:
            raise ValueError(f"Unsafe archive entry: {name}")
    return source


def verify_sha256sums(source: ZipFile) -> dict[str, str]:
    raw = source.read(SHA256SUMS_PATH).decode("utf-8")
    entries: dict[str, str] = {}
    for line in raw.splitlines():
        line = line.strip()
        if not line:
            continue
        expected_hash, rel_path = line.split(None, 1)
        rel_path = rel_path.lstrip("*").strip()
        actual_hash = digest(source.read(rel_path))
        if actual_hash != expected_hash:
            raise ValueError(f"Checksum mismatch for {rel_path}: {actual_hash} != {expected_hash}")
        entries[rel_path] = expected_hash
    if len(entries) != 44:
        raise ValueError(f"Expected 44 SHA256SUMS entries, found {len(entries)}")
    return entries


def verify_png(data: bytes, size: list[int]) -> None:
    image = Image.open(io.BytesIO(data))
    if image.format != "PNG" or image.size != tuple(size):
        raise ValueError(f"Unexpected PNG format or dimensions: {image.format} {image.size} != {size}")


def flat_asset_id(raw_id: str) -> str:
    return raw_id[len("scene/") :] if raw_id.startswith("scene/") else raw_id


def import_core(archive_path: str):
    env = verified_archive(archive_path)
    sum_entries = verify_sha256sums(env)
    manifest = json.loads(env.read(MANIFEST_PATH))

    output: dict[str, bytes] = {}
    assets: dict[str, dict] = {}
    scene_count = 0
    thermal_count = 0

    for raw_key, meta in manifest["assets"].items():
        if raw_key in EXCLUDED_ASSET_KEYS:
            continue
        rel_in_zip = f"runtime/{meta['file']}"
        data = env.read(rel_in_zip)
        verify_png(data, meta["size"])
        sha = digest(data)
        if sum_entries.get(rel_in_zip) != sha:
            raise ValueError(f"SHA-256 mismatch for Core asset {raw_key}")
        if len(data) != meta["encoded"]:
            raise ValueError(f"Encoded byte mismatch for {raw_key}: {len(data)} != {meta['encoded']}")

        asset_id = flat_asset_id(raw_key)
        is_scene = raw_key.startswith("scene/")
        if is_scene:
            scene_count += 1
        else:
            thermal_count += 1

        width, height = meta["size"]
        output[f"environments/core/{asset_id}.png"] = data
        assets[asset_id] = {
            "width": width,
            "height": height,
            "frames": 1,
            "effects": not is_scene,
            "critical": is_scene,
        }

    if scene_count != 14 or thermal_count != 20 or len(output) != 34:
        raise ValueError(
            f"Unexpected Core asset partition: scene={scene_count}, thermal={thermal_count}, total={len(output)}"
        )

    templates: dict[str, list[dict]] = {}
    split_by_profile: dict[str, int] = {}
    for profile, layers in manifest["profiles"].items():
        placements: list[dict] = []
        split = None
        for entry in layers:
            if "external" in entry:
                split = len(placements)
                continue
            asset_id = flat_asset_id(entry["id"])
            if asset_id not in assets:
                raise ValueError(f"Missing asset {asset_id} referenced in profile {profile}")
            placements.append(
                {
                    "asset": asset_id,
                    "x": entry["x"],
                    "y": entry["y"],
                    "z": len(placements),
                    "opacity": 1,
                }
            )
        if split != 8 or len(placements) != 10:
            raise ValueError(f"Unexpected profile {profile} layout: split={split}, layers={len(placements)}")
        templates[profile] = placements
        split_by_profile[profile] = split

    views: dict[str, dict] = {}
    for key, view in manifest["views"].items():
        if key not in VIEW_SCALES:
            raise ValueError(f"Unexpected view key in manifest: {key}")
        profile = view["group"]
        views[key] = {
            "native": view["native"],
            "scale": VIEW_SCALES[key],
            "displayWidth": view["scaled"][0],
            "displayHeight": view["scaled"][1],
            "cropLeft": view["crop"][0],
            "cropTop": view["crop"][1],
            "minerFeet": view["feet"],
            "externalCastBeforeZ": split_by_profile[profile],
            "template": profile,
            "overrides": [],
        }

    if len(views) != 9:
        raise ValueError(f"Expected 9 registered Core views, found {len(views)}")

    compact_runtime = {
        "schemaVersion": 1,
        "id": "core",
        "batch": manifest["batch"],
        "revision": manifest["revision"],
        "art": manifest["art"],
        "base": BASE_FILL,
        "effectRectXYWH": manifest["effectRectXYWH"],
        "rigOrigin2x": manifest["rigOrigin2x"],
        "tip": manifest["tip"],
        "impact": manifest["impact"],
        "clips": manifest["clips"],
        "budgets": manifest["budgets"],
        "quality": manifest["quality"],
        "timing": manifest["timing"],
        "assets": assets,
        "views": views,
        "templates": templates,
    }
    return output, compact_runtime


def main() -> None:
    parser = argparse.ArgumentParser(description="Verify and import Batch 03D.2 Iron Ocean Core runtime.")
    parser.add_argument("archive", metavar="CORE_RUNTIME_ZIP", help="Path to Batch 03D.2 runtime zip")
    args = parser.parse_args()

    output, manifest = import_core(args.archive)
    hashes: dict[str, str] = {}
    for rel_file, data in sorted(output.items()):
        hashes[rel_file] = digest(data)
        target = ROOT / rel_file
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)

    Path("tests/core-checksums.json").write_text(json.dumps(hashes, indent=2) + "\n")
    Path("src/rendering/core.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(f"Imported {len(output)} Core PNGs, src/rendering/core.json, and tests/core-checksums.json")


if __name__ == "__main__":
    main()
