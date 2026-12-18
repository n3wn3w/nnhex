#!/usr/bin/env python3
"""Fetch an AramHex mirror snapshot into a local cache directory.

Protocol (any language can reproduce this):
  1. GET <base>/latest.json  -> {seq, patch, snapshot_at, files: {rel: {size, sha256}}}
  2. Compare seq with the locally stored state; if unchanged, stop.
  3. GET <base>/files/<rel> for each entry, verify size and sha256.
  4. Only after all files pass, atomically replace the local data directory.

Only Python's standard library is required.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

USER_AGENT = "aramhex-mirror-client/1.0"


def _get(url: str, timeout: int) -> bytes:
    req = urllib.request.Request(
        url,
        headers={"User-Agent": USER_AGENT, "Accept": "application/json, application/octet-stream"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def _safe_rel(rel: str) -> Path:
    path = Path(rel)
    if path.is_absolute() or ".." in path.parts or not path.parts:
        raise ValueError(f"unsafe file path in manifest: {rel!r}")
    return path


def fetch_snapshot(
    base_urls: list[str],
    out_dir: str | os.PathLike[str],
    *,
    force: bool = False,
    timeout: int = 30,
) -> dict:
    """Download and verify the snapshot. Returns a small status dict.

    Tries each base URL in order; the first fully verified source wins.
    On any failure the existing local cache is left untouched.
    """
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    state_path = out / "state.json"
    state: dict = {}
    if state_path.exists():
        try:
            state = json.loads(state_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            state = {}

    last_error: Exception | None = None
    for raw_base in base_urls:
        base = raw_base.rstrip("/") + "/"
        temp_dir: Path | None = None
        try:
            latest_raw = _get(base + "latest.json", timeout)
            latest = json.loads(latest_raw)
            seq = latest.get("seq")
            if not isinstance(seq, int):
                raise ValueError("latest.json has no integer seq")
            if not force and state.get("seq") == seq and (out / "data").is_dir():
                return {
                    "changed": False,
                    "seq": seq,
                    "patch": latest.get("patch"),
                    "base": base,
                }

            files = latest.get("files")
            if not isinstance(files, dict) or not files:
                raise ValueError("latest.json has no files manifest")

            temp_dir = Path(tempfile.mkdtemp(prefix=".fetch-", dir=str(out)))
            for rel, info in files.items():
                rel_path = _safe_rel(rel)
                size = int(info["size"])
                expected_sha = str(info["sha256"]).lower()
                url = base + "files/" + urllib.parse.quote(rel, safe="/")
                blob = _get(url, timeout)
                if len(blob) != size:
                    raise ValueError(f"size mismatch for {rel}: {len(blob)} != {size}")
                if hashlib.sha256(blob).hexdigest() != expected_sha:
                    raise ValueError(f"sha256 mismatch for {rel}")
                dest = temp_dir / "files" / rel_path
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(blob)

            (temp_dir / "latest.json").write_bytes(latest_raw)
            (temp_dir / "source.json").write_text(
                json.dumps(
                    {"base": base, "fetched_at": time.strftime("%Y-%m-%dT%H:%M:%S%z")},
                    ensure_ascii=False,
                    indent=2,
                ),
                encoding="utf-8",
            )

            data_dir = out / "data"
            backup = out / ".data-old"
            if backup.exists():
                shutil.rmtree(backup)
            if data_dir.exists():
                data_dir.rename(backup)
            try:
                temp_dir.rename(data_dir)
                temp_dir = None
                if backup.exists():
                    shutil.rmtree(backup)
            except OSError:
                if backup.exists() and not data_dir.exists():
                    backup.rename(data_dir)
                raise

            now = time.strftime("%Y-%m-%dT%H:%M:%S%z")
            state_path.write_text(
                json.dumps(
                    {
                        "seq": seq,
                        "patch": latest.get("patch"),
                        "base": base,
                        "updated_at": now,
                        "count": len(files),
                    },
                    ensure_ascii=False,
                    indent=2,
                ),
                encoding="utf-8",
            )
            return {
                "changed": True,
                "seq": seq,
                "patch": latest.get("patch"),
                "base": base,
                "count": len(files),
            }
        except Exception as exc:  # try next source
            last_error = exc
        finally:
            if temp_dir is not None:
                shutil.rmtree(temp_dir, ignore_errors=True)

    raise RuntimeError(f"all sources failed; last error: {last_error}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Fetch the AramHex mirror snapshot.")
    parser.add_argument(
        "--base-url",
        action="append",
        help="Base URL ending in /data, e.g. https://<user>.github.io/<repo>/data. "
        "Repeatable; first working source wins. Also reads MIRROR_BASE_URLS (comma separated).",
    )
    parser.add_argument("--out", default="snapshot", help="Local cache directory (default: snapshot)")
    parser.add_argument("--force", action="store_true", help="Re-download even if seq is unchanged")
    parser.add_argument("--timeout", type=int, default=30, help="Per-request timeout in seconds")
    args = parser.parse_args(argv)

    bases = list(args.base_url or [])
    if not bases:
        bases = [s.strip() for s in os.environ.get("MIRROR_BASE_URLS", "").split(",") if s.strip()]
    if not bases:
        parser.error("provide --base-url or set MIRROR_BASE_URLS")

    try:
        result = fetch_snapshot(bases, args.out, force=args.force, timeout=args.timeout)
    except Exception as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
