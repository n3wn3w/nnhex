#!/usr/bin/env python3
"""Sync AramHex aggregate data (czgreat/aramhex-data) into site/data.

What it does
------------
1. Fetch the upstream release pointer ``latest.json``.
2. Validate it (integer ``seq``, ``mode == "normal"``, safe relative paths, sha256/size).
3. If the snapshot is unchanged since the last sync, stop early (keeps cache hot).
4. Otherwise download every file listed in the pointer, verify size + SHA-256,
   and atomically replace ``site/data/files``.
5. Write ``site/data/update-status.json`` describing the last check.

No scraping, no raw match data: only the published aggregate files are mirrored.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

UPSTREAM_REPO = "czgreat/aramhex-data"
UPSTREAM_BRANCH = "main"
DEFAULT_SOURCES = [
    f"https://raw.githubusercontent.com/{UPSTREAM_REPO}/{UPSTREAM_BRANCH}",
    f"https://cdn.jsdelivr.net/gh/{UPSTREAM_REPO}@{UPSTREAM_BRANCH}",
]
# Optional override for testing or self-hosted mirrors: semicolon separated base URLs.
# Example: ARAMHEX_SOURCES="https://cdn.jsdelivr.net/gh/czgreat/aramhex-data@<commit-sha>"
SOURCE_BASES = [
    base.strip().rstrip("/")
    for base in os.environ.get("ARAMHEX_SOURCES", "").split(";")
    if base.strip()
] or DEFAULT_SOURCES
USER_AGENT = "aramhex-mirror/1.0 (static mirror of AramHex aggregate data)"
CST = timezone(timedelta(hours=8))

MAX_LATEST_BYTES = 256 * 1024
MAX_FILE_BYTES = 60 * 1024 * 1024
SAFE_REL_PATH = re.compile(r"^[A-Za-z0-9._/-]+$")
SAFE_PATCH_PATH = re.compile(r"^patches/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$")
HEX64 = re.compile(r"^[0-9a-f]{64}$")


class SyncError(RuntimeError):
    pass


def log(message: str) -> None:
    stamp = datetime.now(CST).strftime("%H:%M:%S")
    print(f"[{stamp}] {message}", flush=True)


def http_get(url: str, timeout: int = 45, attempts: int = 3) -> bytes:
    last_err: Exception | None = None
    for attempt in range(1, attempts + 1):
        request = urllib.request.Request(
            url,
            headers={
                "User-Agent": USER_AGENT,
                "Accept": "*/*",
                "Cache-Control": "no-cache",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return response.read()
        except urllib.error.HTTPError as exc:
            last_err = exc
            # 4xx other than 429 will not get better by retrying the same URL.
            if 400 <= exc.code < 500 and exc.code != 429:
                break
        except Exception as exc:  # noqa: BLE001 - network errors of all kinds
            last_err = exc
        if attempt < attempts:
            time.sleep(1.5 * attempt)
    raise SyncError(f"GET {url} failed: {last_err}")


def fetch_from_sources(relative_path: str, timeout: int = 45, attempts: int = 2) -> bytes:
    errors: list[str] = []
    for base in SOURCE_BASES:
        url = f"{base}/{relative_path}"
        try:
            return http_get(url, timeout=timeout, attempts=attempts)
        except SyncError as exc:
            errors.append(str(exc))
            log(f"source failed, trying next: {url}")
    raise SyncError(" | ".join(errors))


def validate_latest(latest: object) -> dict:
    if not isinstance(latest, dict):
        raise SyncError("latest.json is not an object")
    seq = latest.get("seq")
    if type(seq) is not int or seq < 0:
        raise SyncError("latest.json: seq must be a non-negative integer")
    if latest.get("mode") != "normal":
        raise SyncError(f"latest.json: unsupported mode {latest.get('mode')!r}")
    patch = latest.get("patch")
    if not isinstance(patch, str) or not patch:
        raise SyncError("latest.json: missing patch")
    path = latest.get("path")
    if not isinstance(path, str) or not SAFE_PATCH_PATH.match(path):
        raise SyncError(f"latest.json: unsafe data path {path!r}")
    files = latest.get("files")
    if not isinstance(files, dict) or not files:
        raise SyncError("latest.json: files must be a non-empty object")
    for name, meta in files.items():
        if not isinstance(name, str) or not SAFE_REL_PATH.match(name) or ".." in name.split("/"):
            raise SyncError(f"latest.json: unsafe file name {name!r}")
        if not isinstance(meta, dict):
            raise SyncError(f"latest.json: bad metadata for {name}")
        size = meta.get("size")
        if type(size) is not int or size < 0 or size > MAX_FILE_BYTES:
            raise SyncError(f"latest.json: bad size for {name}: {size!r}")
        sha = meta.get("sha256")
        if not isinstance(sha, str) or not HEX64.match(sha):
            raise SyncError(f"latest.json: bad sha256 for {name}")
    return latest


def fetch_latest() -> dict:
    raw = fetch_from_sources("latest.json", timeout=30, attempts=3)
    if len(raw) > MAX_LATEST_BYTES:
        raise SyncError("latest.json unexpectedly large")
    try:
        parsed = json.loads(raw.decode("utf-8"))
    except Exception as exc:  # noqa: BLE001
        raise SyncError(f"latest.json is not valid JSON: {exc}") from exc
    return validate_latest(parsed)


def read_json(path: Path) -> dict | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return None


def iso_utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def write_status(data_dir: Path, *, seq: int, patch: str, snapshot_at: str | None, changed: bool, ok: bool = True, message: str = "") -> None:
    status = {
        "status": "ok" if ok else "error",
        "checkedAt": iso_utc_now(),
        "sourceSeq": seq,
        "latest": patch,
        "snapshotAt": snapshot_at,
        "changed": changed,
        "message": message,
    }
    (data_dir / "update-status.json").write_text(
        json.dumps(status, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def set_github_output(values: dict[str, str]) -> None:
    target = os.environ.get("GITHUB_OUTPUT")
    if not target:
        return
    with open(target, "a", encoding="utf-8") as handle:
        for key, value in values.items():
            handle.write(f"{key}={value}\n")


def download_snapshot(latest: dict, data_dir: Path) -> None:
    patch = latest["patch"]
    seq = latest["seq"]
    path = latest["path"]
    files: dict = latest["files"]

    staging = data_dir / ".staging"
    if staging.exists():
        shutil.rmtree(staging)
    staging.mkdir(parents=True)

    total_bytes = sum(meta["size"] for meta in files.values())
    log(f"downloading seq={seq} patch={patch}: {len(files)} files, {total_bytes / 1e6:.1f} MB")

    done = 0
    for name in sorted(files):
        meta = files[name]
        done += 1
        raw = fetch_from_sources(f"{path}/{name}")
        if len(raw) != meta["size"]:
            raise SyncError(f"{name}: size mismatch (got {len(raw)}, want {meta['size']})")
        digest = hashlib.sha256(raw).hexdigest()
        if digest != meta["sha256"]:
            raise SyncError(f"{name}: sha256 mismatch (got {digest})")
        target = staging / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(raw)
        log(f"  [{done}/{len(files)}] {name} ({meta['size'] / 1e6:.2f} MB) ok")

    files_dir = data_dir / "files"
    old_dir = data_dir / ".old"
    if old_dir.exists():
        shutil.rmtree(old_dir)
    if files_dir.exists():
        files_dir.rename(old_dir)
    staging.rename(files_dir)
    if old_dir.exists():
        shutil.rmtree(old_dir)

    (data_dir / "latest.json").write_text(
        json.dumps(latest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site-dir", default="site", help="static site directory (default: site)")
    parser.add_argument("--force", action="store_true", help="re-download even if the snapshot is unchanged")
    args = parser.parse_args()

    site_dir = Path(args.site_dir).resolve()
    data_dir = site_dir / "data"
    data_dir.mkdir(parents=True, exist_ok=True)

    try:
        latest = fetch_latest()
    except SyncError as exc:
        log(f"ERROR fetching upstream pointer: {exc}")
        set_github_output({"changed": "false", "seq": ""})
        return 1

    seq = latest["seq"]
    patch = latest["patch"]
    snapshot_at = latest.get("snapshot_at")
    previous = read_json(data_dir / "latest.json")
    previous_files = data_dir / "files"

    unchanged = (
        not args.force
        and isinstance(previous, dict)
        and json.dumps(previous, sort_keys=True, ensure_ascii=False)
        == json.dumps(latest, sort_keys=True, ensure_ascii=False)
        and previous_files.is_dir()
    )

    if unchanged:
        log(f"upstream unchanged (seq={seq}, patch={patch}); keeping existing snapshot")
        write_status(data_dir, seq=seq, patch=patch, snapshot_at=snapshot_at, changed=False,
                     message="上游无变化，沿用本地快照")
        set_github_output({"changed": "false", "seq": str(seq)})
        return 0

    try:
        download_snapshot(latest, data_dir)
    except SyncError as exc:
        log(f"ERROR downloading snapshot: {exc}")
        log("keeping previous snapshot untouched")
        set_github_output({"changed": "false", "seq": str(seq)})
        return 1

    write_status(data_dir, seq=seq, patch=patch, snapshot_at=snapshot_at, changed=True,
                 message="已同步上游最新发布数据")
    log(f"snapshot synced: seq={seq}, patch={patch}, snapshot_at={snapshot_at}")
    set_github_output({"changed": "true", "seq": str(seq)})
    return 0


if __name__ == "__main__":
    sys.exit(main())
