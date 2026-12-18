#!/usr/bin/env python3
"""Run the shipped OCSR protocol over a JSONL image manifest."""

import argparse
import json
import os
from pathlib import Path
import queue
import subprocess
import sys
import threading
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


# The host's budget for one recognition, sidecar start and model load included:
# REQUEST_TIMEOUT in apps/desktop/src-tauri/src/ocsr_engine/process.rs (300 s; the OCSR protocol
# sets no separate START_TIMEOUT, so startup and the request share it, as here).
DEFAULT_TIMEOUT_SECONDS = 300.0


class StartupError(Exception):
    """The sidecar could not start or load its model. Fatal: no picture can be recognized."""


class RequestTimeout(Exception):
    """No answer before the deadline."""


def pump(stream, lines):
    """Copy the sidecar's stdout into a queue, so a read can give up at a deadline."""
    try:
        for line in stream:
            lines.put(line)
    except (OSError, ValueError):
        pass
    finally:
        lines.put(None)


class Sidecar:
    def __init__(self, python, script, checkpoint, timeout=DEFAULT_TIMEOUT_SECONDS):
        self.command = [str(python), "-I", str(script), "--checkpoint", str(checkpoint)]
        self.cwd = str(checkpoint.parent) if checkpoint.parent.is_dir() else None
        self.timeout = timeout
        self.process = None
        self.lines = None
        self.reader = None

    def start(self, deadline):
        """Start the sidecar and wait for ready; any failure is a StartupError."""
        env = os.environ.copy()
        env.pop("PYTHONHOME", None)
        env.pop("PYTHONPATH", None)
        env.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1")
        try:
            self.process = subprocess.Popen(self.command, cwd=self.cwd, env=env,
                                            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                            text=True, encoding="utf-8", bufsize=1)
        except OSError as error:
            raise StartupError(f"could not start the sidecar: {error}") from error
        self.lines = queue.Queue()
        self.reader = threading.Thread(target=pump, args=(self.process.stdout, self.lines), daemon=True)
        self.reader.start()
        try:
            ready = self.read(deadline)
        except RequestTimeout:
            self.stop()
            raise StartupError(f"the sidecar was not ready within {self.timeout:g} s "
                               "(the model load did not finish)") from None
        except (OSError, RuntimeError, UnicodeError) as error:
            self.stop()
            raise StartupError(f"the sidecar did not start: {error}") from error
        if ready.get("type") == "fatal":
            self.stop()
            raise StartupError(f"model load failed ({ready.get('code')}): {ready.get('message')}")
        if ready.get("type") != "ready" or ready.get("protocol") != 2:
            self.stop()
            raise StartupError(f"sidecar did not become ready: {ready}")

    def read(self, deadline):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise RequestTimeout()
        try:
            line = self.lines.get(timeout=remaining)
        except queue.Empty:
            raise RequestTimeout() from None
        if line is None:
            raise RuntimeError("sidecar closed stdout unexpectedly")
        try:
            message = json.loads(line)
        except ValueError as error:
            raise RuntimeError(f"malformed sidecar message: {error}") from error
        if not isinstance(message, dict):
            raise RuntimeError("sidecar message is not an object")
        return message

    def recognize(self, image_id, image, progress, deadline):
        """One picture. Startup, when the sidecar is not running, counts against ``deadline``."""
        if self.process is None:
            self.start(deadline)
        self.process.stdin.write(json.dumps({"id": image_id, "type": "recognize", "imagePath": str(image)}) + "\n")
        self.process.stdin.flush()
        while True:
            message = self.read(deadline)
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
        reader, self.reader = self.reader, None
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
        try:
            process.stdin.close()
        except OSError:
            pass
        if reader is not None:
            reader.join(timeout=5)
        # A reader still blocked (a grandchild holding stdout open) keeps the stream; it is a
        # daemon thread and ends with this script.
        if reader is None or not reader.is_alive():
            process.stdout.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("python", "sidecar", "checkpoint", "manifest", "out"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--ids", type=Path)
    parser.add_argument("--limit", type=int)
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--timeout", type=float, default=DEFAULT_TIMEOUT_SECONDS,
                        help="seconds for one picture, including a sidecar start "
                             f"(default {DEFAULT_TIMEOUT_SECONDS:g}, the app's own limit)")
    args = parser.parse_args()
    if args.limit is not None and args.limit < 0:
        parser.error("--limit must be nonnegative")
    if not args.timeout > 0:
        parser.error("--timeout must be positive")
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
        sidecar = Sidecar(Path(os.path.abspath(args.python)), args.sidecar.resolve(),
                          args.checkpoint.resolve(), args.timeout)
        try:
            if rows:
                # Load the model before any picture, so a checkpoint that cannot load stops the
                # run instead of becoming one error per picture.
                sidecar.start(time.monotonic() + args.timeout)
            with args.out.open("a", encoding="utf-8") as output:
                for count, row in enumerate(rows, 1):
                    start = time.monotonic()
                    progress = [0]
                    try:
                        response = sidecar.recognize(row["id"], (image_dir / row["image"]).resolve(),
                                                     progress, start + args.timeout)
                    except RequestTimeout:
                        sidecar.stop()
                        response = {"id": row["id"], "type": "error", "code": "timeout",
                                    "message": f"no answer within {args.timeout:g} s; the sidecar was "
                                               "stopped and the next picture starts a new one"}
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
    except StartupError as error:
        print(f"run_sidecar: fatal: {error}", file=sys.stderr)
        return 3
    except (OSError, ValueError) as error:
        print(f"run_sidecar: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
