"""Set the klogg version in every file that carries it.

`build/version.cmake` is the single source of truth, and the Electron package
files have to repeat the same string or the installer and the server disagree.
Every file is checked before any is written, so a mismatch never leaves the
repository half-updated.

Usage: python build/tools/bump_version.py YY.MM.DD
"""

import argparse
import json
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
VERSION_CMAKE = REPO_ROOT / "build" / "version.cmake"
ELECTRON_DIR = REPO_ROOT / "src" / "shell" / "electron"
ELECTRON_PACKAGE = ELECTRON_DIR / "package.json"
ELECTRON_LOCK = ELECTRON_DIR / "package-lock.json"

VERSION_PATTERN = re.compile(r"[0-9]{2}\.[0-9]{2}\.[0-9]{2}")


def relative(path):
    return path.relative_to(REPO_ROOT).as_posix()


def read_text(path):
    # newline='' keeps the file's own line endings: rewriting must not turn
    # CRLF into LF, or the diff shows the whole file.
    with open(path, "r", encoding="utf-8", newline="") as handle:
        return handle.read()


def write_text(path, text):
    with open(path, "w", encoding="utf-8", newline="") as handle:
        handle.write(text)


def validate_version(text):
    if not VERSION_PATTERN.fullmatch(text):
        raise ValueError(f"expected YY.MM.DD, got {text!r}")
    _, month, day = (int(part) for part in text.split("."))
    if not 1 <= month <= 12 or not 1 <= day <= 31:
        raise ValueError(f"not a calendar date: {text!r}")
    return text


def cmake_version(text, name):
    match = re.search(rf'set\({name}\s+"([^"]*)"\)', text)
    if match is None:
        raise ValueError(f"{relative(VERSION_CMAKE)}: {name} not found")
    return match.group(1)


def json_versions(path, text):
    """Version fields a package file carries, the root one first."""
    data = json.loads(text)
    versions = [data.get("version")]
    packages = data.get("packages")
    if isinstance(packages, dict) and isinstance(packages.get(""), dict):
        versions.append(packages[""].get("version"))
    if not all(isinstance(version, str) for version in versions):
        raise ValueError(f"{relative(path)}: no version field")
    return versions


def plan_cmake(text, name, current, target):
    pattern = re.compile(rf'(set\({name}\s+"){re.escape(current)}(")')
    updated, count = pattern.subn(lambda match: match.group(1) + target + match.group(2), text)
    if count != 1:
        raise ValueError(f"{relative(VERSION_CMAKE)}: {name} is not {current}")
    return updated


def plan_json(path, text, current, target):
    versions = json_versions(path, text)
    if any(version != current for version in versions):
        raise ValueError(f"{relative(path)}: version fields {versions} are not {current}")
    pattern = re.compile(r'("version"\s*:\s*")' + re.escape(current) + r'(")')
    updated, count = pattern.subn(lambda match: match.group(1) + target + match.group(2), text)
    if count != len(versions):
        # A dependency that happens to carry the same version would be rewritten
        # by a blind replace, so an unexpected count stops the run instead.
        raise ValueError(
            f"{relative(path)}: expected {len(versions)} version fields, found {count}"
        )
    return updated


def plan_bump(target):
    """New contents of every file to write, empty when already at the target."""
    cmake_text = read_text(VERSION_CMAKE)
    current = cmake_version(cmake_text, "KLOGG_UI_VERSION")

    disagreements = []
    app_version = cmake_version(cmake_text, "KLOGG_APP_VERSION")
    if app_version != current:
        disagreements.append(f"{relative(VERSION_CMAKE)}: KLOGG_APP_VERSION is {app_version}")
    package_text = read_text(ELECTRON_PACKAGE)
    lock_text = read_text(ELECTRON_LOCK)
    for path, text in ((ELECTRON_PACKAGE, package_text), (ELECTRON_LOCK, lock_text)):
        versions = json_versions(path, text)
        if any(version != current for version in versions):
            disagreements.append(f"{relative(path)}: version fields {versions}")
    if disagreements:
        raise ValueError(
            f"versions disagree with KLOGG_UI_VERSION {current}:\n  "
            + "\n  ".join(disagreements)
        )

    if current == target:
        return current, []

    updated_cmake = plan_cmake(cmake_text, "KLOGG_UI_VERSION", current, target)
    updated_cmake = plan_cmake(updated_cmake, "KLOGG_APP_VERSION", current, target)
    return current, [
        (VERSION_CMAKE, updated_cmake),
        (ELECTRON_PACKAGE, plan_json(ELECTRON_PACKAGE, package_text, current, target)),
        (ELECTRON_LOCK, plan_json(ELECTRON_LOCK, lock_text, current, target)),
    ]


def main():
    parser = argparse.ArgumentParser(
        description="Set the klogg version in build/version.cmake and the Electron package files."
    )
    parser.add_argument("version", help="target version as YY.MM.DD, e.g. 26.12.06")
    args = parser.parse_args()

    try:
        target = validate_version(args.version)
    except ValueError as error:
        parser.error(str(error))

    try:
        current, plans = plan_bump(target)
    except (OSError, ValueError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1

    if not plans:
        print(f"already at {current}, nothing to write")
        return 0

    for path, text in plans:
        write_text(path, text)
        print(f"{relative(path)}: {current} -> {target}")
    print()
    print("Next: rebuild the server so it reports the new version (build/core.cmd),")
    print("then repackage the Electron shell (src/shell/electron: npm run dist).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
