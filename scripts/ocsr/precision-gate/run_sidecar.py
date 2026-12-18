#!/usr/bin/env python3
"""Run the shipped OCSR protocol over a JSONL image manifest."""

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import time


def read_rows(path):
    with path.open(encoding="utf-8") as stream:
        for number, line in enumerate(stream, 1):
            if line.strip():
                try:
                    row = json.loads(line)
                except ValueError as error:
                    raise ValueError(f"{path}:{number}: {error}") from error
                if not isinstance(row, dict) or not isinstance(row.get("id"), str) or not row["id"]:
                    raise ValueError(f"{path}:{number}: expected an object with a nonempty string id")
                yield row


class Sidecar:
    def __init__(self, python, script, checkpoint):
        self.command = [str(python), "-I", str(script), "--checkpoint", str(checkpoint)]
        self.cwd = str(checkpoint.parent) if checkpoint.parent.is_dir() else None
        self.process = None

    def start(self):
        env = os.environ.copy()
        env.pop("PYTHONHOME", None)
        env.pop("PYTHONPATH", None)
        env.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1")
        self.process = subprocess.Popen(self.command, cwd=self.cwd, env=env,
                                        stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        text=True, encoding="utf-8", bufsize=1)
        ready = self.read()
        if ready.get("type") != "ready" or ready.get("protocol") != 2:
            raise RuntimeError(f"sidecar did not become ready: {ready}")

    def read(self):
        line = self.process.stdout.readline()
        if not line:
            raise RuntimeError("sidecar closed stdout unexpectedly")
        try:
            message = json.loads(line)
        except ValueError as error:
            raise RuntimeError(f"malformed sidecar message: {error}") from error
        if not isinstance(message, dict):
            raise RuntimeError("sidecar message is not an object")
        return message

    def recognize(self, image_id, image, progress):
        if self.process is None:
            self.start()
        self.process.stdin.write(json.dumps({"id": image_id, "type": "recognize", "imagePath": str(image)}) + "\n")
        self.process.stdin.flush()
        while True:
            message = self.read()
            if message.get("id") != image_id:
                raise RuntimeError(f"unexpected sidecar response id: {message.get('id')!r}")
            if message.get("type") == "progress":
                progress[0] += 1
            elif message.get("type") in ("result", "error"):
                return message
            else:
                raise RuntimeError(f"unexpected sidecar message: {message}")

    def stop(self, graceful=False):
        process, self.process = self.process, None
        if process is None:
            return
        if process.poll() is None:
            if graceful:
                try:
                    process.stdin.write('{"type":"shutdown"}\n')
                    process.stdin.flush()
                    process.wait(timeout=5)
                except (OSError, subprocess.TimeoutExpired):
                    pass
            if process.poll() is None:
                process.kill()
        process.wait()
        process.stdin.close()
        process.stdout.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("python", "sidecar", "checkpoint", "manifest", "out"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--ids", type=Path)
    parser.add_argument("--limit", type=int)
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()
    if args.limit is not None and args.limit < 0:
        parser.error("--limit must be nonnegative")
    try:
        rows = list(read_rows(args.manifest))
        by_id = {row["id"]: row for row in rows}
        if len(by_id) != len(rows):
            raise ValueError("duplicate manifest id")
        for row in rows:
            if not isinstance(row.get("image"), str) or not row["image"]:
                raise ValueError(f"{row['id']}: missing image path")
        if args.ids:
            ids = [line.strip() for line in args.ids.read_text(encoding="utf-8").splitlines() if line.strip()]
            if len(set(ids)) != len(ids) or set(ids) - by_id.keys():
                raise ValueError("--ids contains duplicate or unknown ids")
            rows = [by_id[item] for item in ids]
        done = set()
        if args.out.exists():
            if not args.resume:
                raise ValueError("output exists; use --resume or choose a new output")
            previous = list(read_rows(args.out))
            done = {row["id"] for row in previous}
            if len(done) != len(previous) or done - by_id.keys():
                raise ValueError("output contains duplicate or unknown ids")
        rows = [row for row in rows if row["id"] not in done]
        if args.limit is not None:
            rows = rows[:args.limit]
        image_dir = args.manifest.resolve().parent
        if any((image_dir / row["image"]).resolve() == args.out.resolve() for row in by_id.values()):
            raise ValueError("output must not overwrite an image")
        # Keep the venv executable's symlink: resolving it can bypass pyvenv.cfg.
        sidecar = Sidecar(Path(os.path.abspath(args.python)), args.sidecar.resolve(), args.checkpoint.resolve())
        with args.out.open("a", encoding="utf-8") as output:
            try:
                for count, row in enumerate(rows, 1):
                    start = time.monotonic()
                    progress = [0]
                    try:
                        response = sidecar.recognize(row["id"], (image_dir / row["image"]).resolve(), progress)
                    except (OSError, RuntimeError, UnicodeError) as error:
                        sidecar.stop()
                        response = {"id": row["id"], "type": "error", "code": "sidecar_crashed", "message": str(error)}
                    record = {"id": row["id"], "seconds": time.monotonic() - start,
                              "response": response, "progressCount": progress[0]}
                    output.write(json.dumps(record, ensure_ascii=False) + "\n")
                    output.flush()
                    if count % 25 == 0:
                        print(f"Processed {count}/{len(rows)} images", file=sys.stderr, flush=True)
            finally:
                sidecar.stop(graceful=True)
    except (OSError, ValueError) as error:
        print(f"run_sidecar: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
