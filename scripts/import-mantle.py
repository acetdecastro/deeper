"""Verify and import the approved Obsidian Cathedral Mantle V01.1 runtime (Python 3 + Pillow)."""
import argparse
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

from PIL import Image

EXPECTED_ARCHIVE_SHA256 = "1a203d9078d4ab3cfc9dd0451f5312e6720845b2c177aa68eba39363d862cb44"
EXPECTED_ARCHIVE_BYTES = 1943345
COMPACT_MANIFEST_PATH = "08 - Runtime Metadata/deeper-mantle-runtime-compact-v011.json"
SHA256SUMS_PATH = "SHA256SUMS.txt"
ROOT = Path("public/assets/deeper")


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


def import_mantle(archive_path: str):
    env = verified_archive(archive_path)
    sum_entries = verify_sha256sums(env)
    manifest = json.loads(env.read(COMPACT_MANIFEST_PATH))

    critical = set(manifest["criticalAssets"])
    optional = set(manifest["optionalAssets"])
    if len(critical) != 18 or len(optional) != 23 or (critical & optional):
        raise ValueError("Invalid critical/optional asset partition")
    if (critical | optional) != set(manifest["assets"].keys()):
        raise ValueError("Asset partition does not match manifest assets")

    output: dict[str, bytes] = {}
    assets: dict[str, dict] = {}
    for key, asset in manifest["assets"].items():
        rel_path = asset["path"]
        data = env.read(rel_path)
        verify_png(data, asset["native"])
        sha = digest(data)
        if sha != asset["sha256"] or sum_entries.get(rel_path) != sha:
            raise ValueError(f"SHA-256 mismatch for Mantle asset {key}")
        width, height = asset["native"]
        frames = asset.get("frames", 1)
        if width != frames * asset.get("frameWidth", width):
            raise ValueError(f"Invalid sprite strip width for {key}")
        output[f"environments/mantle/{key}.png"] = data
        entry = {
            "width": width // frames,
            "height": height,
            "frames": frames,
            "effects": rel_path.startswith("07 "),
            "critical": key in critical,
        }
        if "frameMs" in asset:
            entry["frameMs"] = asset["frameMs"]
        assets[key] = entry

    if len(output) != 41:
        raise ValueError(f"Expected 41 Mantle PNGs, found {len(output)}")

    # Store shared placements once per template, with exact per-camera overrides by z.
    views, templates = {}, {}
    for key, view in manifest["views"].items():
        view_copy = dict(view)
        layers = view_copy.pop("layers")
        template = "portrait" if view_copy["native"][0] < view_copy["native"][1] else "landscape"
        base = templates.setdefault(template, layers)
        if len(base) != len(layers):
            raise ValueError(f"Template length mismatch for view {key}: {len(layers)} != {len(base)}")
        overrides = []
        for z, layer in enumerate(layers):
            asset = assets[layer["asset"]]
            if layer["z"] != z or layer.get("frame", 0) >= asset["frames"]:
                raise ValueError(f"Invalid layer index or frame in {key}: {layer}")
            if layer != base[z]:
                overrides.append(layer)
        views[key] = dict(view_copy, template=template, overrides=overrides)

    if len(views) != 9:
        raise ValueError(f"Expected 9 registered views, found {len(views)}")

    # Collapse contiguous dust run while preserving its exact insertion index and count.
    for name, layers in templates.items():
        dust = [item for item in layers if item["asset"] == "dust"]
        if not dust:
            raise ValueError(f"Missing dust layers in {name} template")
        start = dust[0]["z"]
        if layers[start : start + len(dust)] != dust:
            raise ValueError(f"Non-contiguous dust layers in {name} template")
        layers[start : start + len(dust)] = [dict(dust[0], count=len(dust))]

    compact_runtime = {
        "schemaVersion": manifest["schemaVersion"],
        "id": manifest["id"],
        "version": manifest["version"],
        "revision": manifest["revision"],
        "base": manifest["base"],
        "loopMs": manifest["loopMs"],
        "contactOpacity": manifest["contactOpacity"],
        "mantleEffects": manifest["mantleEffects"],
        "assets": assets,
        "views": views,
        "templates": templates,
    }
    return output, compact_runtime


def main() -> None:
    parser = argparse.ArgumentParser(description="Verify and import Obsidian Cathedral Mantle V01.1 runtime.")
    parser.add_argument("archive", metavar="MANTLE_V011_ZIP", help="Path to deeper-batch-03c21-mantle-v011-runtime.zip")
    args = parser.parse_args()

    output, manifest = import_mantle(args.archive)
    hashes: dict[str, str] = {}
    for rel_file, data in sorted(output.items()):
        hashes[rel_file] = digest(data)
        target = ROOT / rel_file
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)

    Path("tests/mantle-checksums.json").write_text(json.dumps(hashes, indent=2) + "\n")
    Path("src/rendering/mantle.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(f"Imported {len(output)} Mantle PNGs, src/rendering/mantle.json, and tests/mantle-checksums.json")


if __name__ == "__main__":
    main()
