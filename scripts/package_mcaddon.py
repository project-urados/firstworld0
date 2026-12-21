#!/usr/bin/env python3
"""Package the FirstWorld0 behavior/resource packs into Bedrock archives."""

from __future__ import annotations

import argparse
import io
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PACKS = {
    "FirstWorld0_BP": ROOT / "FirstWorld0_BP",
    "FirstWorld0_RP": ROOT / "FirstWorld0_RP",
}
FIXED_ZIP_TIME = (1980, 1, 1, 0, 0, 0)


def write_stable_file(archive: zipfile.ZipFile, path: Path, archive_name: str) -> None:
    info = zipfile.ZipInfo(archive_name, date_time=FIXED_ZIP_TIME)
    info.compress_type = archive.compression
    info.external_attr = 0o100644 << 16
    archive.writestr(info, path.read_bytes())


def validate_manifest(pack_name: str, pack_dir: Path) -> None:
    manifest_path = pack_dir / "manifest.json"
    if not manifest_path.is_file():
        raise FileNotFoundError(f"{pack_name}: missing {manifest_path.relative_to(ROOT)}")
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError(f"{pack_name}: invalid manifest.json: {exc}") from exc
    if not isinstance(manifest.get("header"), dict) or not isinstance(manifest.get("modules"), list):
        raise ValueError(f"{pack_name}: manifest must contain header and modules")


def add_pack_files(archive: zipfile.ZipFile, pack_dir: Path) -> None:
    files = sorted(path for path in pack_dir.rglob("*") if path.is_file())
    if not files:
        raise ValueError(f"Pack directory is empty: {pack_dir}")
    for path in files:
        relative = path.relative_to(pack_dir)
        if any(part.startswith(".") or part == "__MACOSX" for part in relative.parts):
            continue
        write_stable_file(archive, path, relative.as_posix())


def check_zip(path: Path) -> None:
    with zipfile.ZipFile(path) as archive:
        bad_member = archive.testzip()
        if bad_member is not None:
            raise ValueError(f"Corrupt archive member in {path}: {bad_member}")
        if "manifest.json" not in archive.namelist():
            raise ValueError(f"{path} does not contain manifest.json at its root")


def package(output_dir: Path) -> Path:
    output_dir.mkdir(parents=True, exist_ok=True)
    for name, pack_dir in PACKS.items():
        validate_manifest(name, pack_dir)

    pack_files: dict[str, Path] = {}
    for name, pack_dir in PACKS.items():
        mcpack_path = output_dir / f"{name}.mcpack"
        with zipfile.ZipFile(mcpack_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            add_pack_files(archive, pack_dir)
        check_zip(mcpack_path)
        pack_files[name] = mcpack_path

    mcaddon_path = output_dir / "FirstWorld0.mcaddon"
    with zipfile.ZipFile(mcaddon_path, "w", compression=zipfile.ZIP_STORED) as addon:
        for name, path in pack_files.items():
            write_stable_file(addon, path, path.name)

    with zipfile.ZipFile(mcaddon_path) as addon:
        expected = {"FirstWorld0_BP.mcpack", "FirstWorld0_RP.mcpack"}
        if set(addon.namelist()) != expected:
            raise ValueError(f"Unexpected mcaddon contents: {addon.namelist()}")
        bad_member = addon.testzip()
        if bad_member is not None:
            raise ValueError(f"Corrupt mcaddon member: {bad_member}")
        for member in sorted(expected):
            inner_bytes = io.BytesIO(addon.read(member))
            with zipfile.ZipFile(inner_bytes) as inner:
                if "manifest.json" not in inner.namelist():
                    raise ValueError(f"{member} does not contain manifest.json at its root")
                bad_inner_member = inner.testzip()
                if bad_inner_member is not None:
                    raise ValueError(f"Corrupt member in {member}: {bad_inner_member}")

    return mcaddon_path


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=ROOT / "dist",
        help="directory for the generated .mcpack and .mcaddon files (default: dist/)",
    )
    args = parser.parse_args()
    output_dir = args.output_dir if args.output_dir.is_absolute() else ROOT / args.output_dir
    try:
        mcaddon_path = package(output_dir)
    except (OSError, ValueError, zipfile.BadZipFile) as exc:
        print(f"Packaging failed: {exc}", file=sys.stderr)
        return 1

    print(f"Created {mcaddon_path}")
    print(f"Created {output_dir / 'FirstWorld0_BP.mcpack'}")
    print(f"Created {output_dir / 'FirstWorld0_RP.mcpack'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
