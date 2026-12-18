#!/usr/bin/env python3
"""Shrink MolScribe's checkpoint to float16 and prove the result is exactly that.

Three commands:

    convert   --input SRC --output DST   write the small checkpoint
    verify    --input SRC --candidate DST   re-derive it from SRC and compare bit for bit
    self-test                            run both on a tiny fake checkpoint

The pinned input is MolScribe's ``swin_base_char_aux_1m.pth``. The output keeps only the three
things the app loads (``args``, ``encoder``, ``decoder``) and stores every float32 tensor in
float16. MolScribe copies the weights into its float32 parameters when it loads them, so the model
still runs in float32, with weights rounded to float16.

Needs Python 3.10+ and torch. Nothing else.
"""

from __future__ import annotations

import argparse
import copy
import hashlib
import os
import sys
import tempfile
from collections import OrderedDict
from pathlib import Path

try:
    import torch
except ImportError:  # pragma: no cover - depends on the machine
    sys.exit("error: this script needs torch (use the OCSR engine's Python, see README.md)")

# The checkpoint this script is allowed to read: the float32 original, LEGACY_FP32_MODEL in
# apps/desktop/src-tauri/src/ocsr_engine/pins.rs (its `bytes` and `sha256`; Hugging Face
# yujieq/MolScribe, revision a0189776b7415b82795c7ee81eed311bf5c8724b, file
# swin_base_char_aux_1m.pth). Its output is what pins.rs MODEL pins (194,273,060 bytes).
PINNED_INPUT_BYTES = 1_134_940_406
PINNED_INPUT_SHA256 = "6f0df56fa32b5ffc21f8c7f311ef333da522f590bf5622e966c6bcb1f2d9ea1d"

KEPT_KEYS = ("args", "encoder", "decoder")
WEIGHT_SECTIONS = ("encoder", "decoder")
FLOAT16_MAX = float(torch.finfo(torch.float16).max)  # 65504.0
MAX_REPORTED = 20


class ConvertError(Exception):
    """A refusal or a failed check; the message is shown to the user."""


# --------------------------------------------------------------------------- helpers


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def require_pinned_input(path: Path) -> None:
    """Refuse any file that is not byte for byte the pinned checkpoint."""
    if not path.is_file():
        raise ConvertError(f"input is not a file: {path}")
    size = path.stat().st_size
    if size != PINNED_INPUT_BYTES:
        raise ConvertError(
            f"input is {size} bytes, the pinned checkpoint is {PINNED_INPUT_BYTES} bytes: {path}"
        )
    digest = sha256_file(path)
    if digest != PINNED_INPUT_SHA256:
        raise ConvertError(
            f"input SHA-256 is {digest}, the pinned checkpoint is {PINNED_INPUT_SHA256}: {path}"
        )


def load_source(path: Path) -> dict:
    # weights_only=False runs pickle, which can execute code. It is acceptable only because the
    # file was just proven to be the pinned checkpoint (see require_pinned_input); a caller that
    # skips that check (the self-test, on a file it built itself) takes on that responsibility.
    data = torch.load(path, map_location="cpu", weights_only=False)
    if not isinstance(data, dict):
        raise ConvertError(f"checkpoint is a {type(data).__name__}, expected a dict")
    missing = [key for key in KEPT_KEYS if key not in data]
    if missing:
        raise ConvertError(f"checkpoint has no {', '.join(missing)}")
    return data


def tensors_of(section: str, mapping) -> "OrderedDict[str, torch.Tensor]":
    if not hasattr(mapping, "items"):
        raise ConvertError(f"checkpoint['{section}'] is a {type(mapping).__name__}, expected a state dict")
    for name, value in mapping.items():
        if not isinstance(value, torch.Tensor):
            raise ConvertError(f"{section}.{name} is a {type(value).__name__}, expected a tensor")
    return mapping


def is_same_file(src: Path, dst: Path) -> bool:
    """True when writing ``dst`` would replace ``src``.

    Comparing path strings, or even resolved paths, is not enough: on a case-insensitive file
    system (the macOS and Windows default) ``fake.pth`` and ``FAKE.pth`` are one file, and a hard
    link is another name for the same file. So an existing destination is also compared by
    identity (device and inode, through ``os.path.samefile``).
    """
    try:
        if src.resolve() == dst.resolve():
            return True
    except OSError:
        pass
    if not dst.exists():
        return False
    try:
        return os.path.samefile(src, dst)
    except OSError as error:
        raise ConvertError(f"could not tell whether {dst} is the input file: {error}") from error


def describe(path: Path) -> tuple[int, str]:
    return path.stat().st_size, sha256_file(path)


# --------------------------------------------------------------------------- convert


def convert_tensor(label: str, tensor: torch.Tensor, problems: list[str], underflow: list[tuple[str, int]]):
    """Return an independent copy of ``tensor``; float32 becomes float16, anything else is kept."""
    tensor = tensor.detach()
    if tensor.dtype != torch.float32:
        return tensor.contiguous().clone()
    if tensor.numel():
        if not bool(torch.isfinite(tensor).all()):
            problems.append(f"{label}: contains inf or NaN")
        else:
            peak = float(tensor.abs().max())
            if peak > FLOAT16_MAX:
                problems.append(f"{label}: magnitude {peak:g} exceeds the float16 maximum {FLOAT16_MAX:g}")
    half = tensor.to(torch.float16)
    lost = int(((tensor != 0) & (half == 0)).sum())
    if lost:
        underflow.append((label, lost))
    return half.contiguous().clone()


def run_convert(src: Path, dst: Path, *, _check_pins: bool = True) -> dict:
    """Convert ``src`` to ``dst`` and return a summary.

    ``_check_pins`` exists only so the self-test can run on a fake file. It is deliberately not a
    command-line option: real data must always match the pinned size and SHA-256.
    """
    src, dst = Path(src), Path(dst)
    if _check_pins:
        require_pinned_input(src)
    elif not src.is_file():
        raise ConvertError(f"input is not a file: {src}")
    if is_same_file(src, dst):
        raise ConvertError(f"output must not be the input file (it is the same file): {dst}")

    source = load_source(src)
    dropped = [key for key in source if key not in KEPT_KEYS]
    if not isinstance(source["args"], dict):
        raise ConvertError(f"checkpoint['args'] is a {type(source['args']).__name__}, expected a dict")

    problems: list[str] = []
    underflow: list[tuple[str, int]] = []
    out: dict = {"args": copy.deepcopy(source["args"])}
    counts = {"converted": 0, "kept": 0}
    for section in WEIGHT_SECTIONS:
        converted: "OrderedDict[str, torch.Tensor]" = OrderedDict()
        for name, tensor in tensors_of(section, source[section]).items():
            was_float32 = tensor.dtype == torch.float32
            converted[name] = convert_tensor(f"{section}.{name}", tensor, problems, underflow)
            counts["converted" if was_float32 else "kept"] += 1
        out[section] = converted

    if problems:
        shown = problems[:MAX_REPORTED]
        more = len(problems) - len(shown)
        raise ConvertError(
            "float16 cannot hold these tensors, nothing was written:\n  "
            + "\n  ".join(shown)
            + (f"\n  ... and {more} more" if more else "")
        )

    dst.parent.mkdir(parents=True, exist_ok=True)
    handle, tmp_name = tempfile.mkstemp(prefix=dst.name + ".", suffix=".tmp", dir=dst.parent)
    try:
        with os.fdopen(handle, "wb") as tmp:
            torch.save(out, tmp)
            tmp.flush()
            os.fsync(tmp.fileno())
        os.replace(tmp_name, dst)
    except BaseException:
        try:
            os.unlink(tmp_name)
        except FileNotFoundError:
            pass
        raise

    size, digest = describe(dst)
    return {
        "dropped": dropped,
        "converted": counts["converted"],
        "kept": counts["kept"],
        "underflow": underflow,
        "underflow_total": sum(count for _, count in underflow),
        "output_bytes": size,
        "output_sha256": digest,
    }


def cmd_convert(args: argparse.Namespace) -> int:
    summary = run_convert(Path(args.input), Path(args.output))
    print(f"dropped top-level keys: {', '.join(summary['dropped']) or '(none)'}")
    print(f"tensors converted to float16: {summary['converted']}; kept as they were: {summary['kept']}")
    if summary["underflow"]:
        print("values that were nonzero in float32 and are zero in float16:")
        for label, count in summary["underflow"][:MAX_REPORTED]:
            print(f"  {label}: {count}")
        extra = len(summary["underflow"]) - MAX_REPORTED
        if extra > 0:
            print(f"  ... and {extra} more tensors")
    print(f"underflow total: {summary['underflow_total']}")
    print(f"output: {args.output}")
    print(f"output size: {summary['output_bytes']} bytes")
    print(f"output SHA-256: {summary['output_sha256']}")
    print(f"torch version: {torch.__version__}")
    print("next: run the verify command against the same input")
    return 0


# --------------------------------------------------------------------------- verify


def run_verify(src: Path, candidate: Path, *, _check_pins: bool = True) -> tuple[list[str], dict]:
    """Return (differences, counts). No differences means the candidate is exactly right."""
    src, candidate = Path(src), Path(candidate)
    if _check_pins:
        require_pinned_input(src)
    if not candidate.is_file():
        raise ConvertError(f"candidate is not a file: {candidate}")

    source = load_source(src)
    try:
        cand = torch.load(candidate, map_location="cpu", weights_only=True)
    except Exception as error:  # the candidate must load without running pickle code
        raise ConvertError(f"candidate does not load with weights_only=True: {error}") from error

    diffs: list[str] = []
    counts = {"tensors": 0, "float16": 0, "unchanged": 0}

    if not isinstance(cand, dict) or set(cand.keys()) != set(KEPT_KEYS):
        keys = sorted(map(str, cand.keys())) if isinstance(cand, dict) else type(cand).__name__
        diffs.append(f"top-level keys are {keys}, expected exactly {list(KEPT_KEYS)}")
        return diffs, counts

    try:
        args_equal = bool(cand["args"] == source["args"])
    except Exception:
        args_equal = False
    if not args_equal:
        diffs.append("args differ from the source's args")

    for section in WEIGHT_SECTIONS:
        src_section, cand_section = source[section], cand[section]
        if list(src_section.keys()) != list(cand_section.keys()):
            only_src = [k for k in src_section if k not in cand_section]
            only_cand = [k for k in cand_section if k not in src_section]
            detail = f"missing {only_src[:5]}, extra {only_cand[:5]}" if only_src or only_cand else "same keys, different order"
            diffs.append(f"{section}: key set or order differs ({detail})")
            continue
        for name, src_tensor in src_section.items():
            label = f"{section}.{name}"
            cand_tensor = cand_section[name]
            counts["tensors"] += 1
            if not isinstance(cand_tensor, torch.Tensor):
                diffs.append(f"{label}: not a tensor in the candidate")
                continue
            if cand_tensor.shape != src_tensor.shape:
                diffs.append(f"{label}: shape {tuple(cand_tensor.shape)} != {tuple(src_tensor.shape)}")
                continue
            if src_tensor.dtype == torch.float32:
                counts["float16"] += 1
                if cand_tensor.dtype != torch.float16:
                    diffs.append(f"{label}: dtype {cand_tensor.dtype}, expected torch.float16")
                    continue
                expected = src_tensor.to(torch.float16)
                same = torch.equal(cand_tensor.contiguous().view(torch.int16), expected.contiguous().view(torch.int16))
            else:
                counts["unchanged"] += 1
                if cand_tensor.dtype != src_tensor.dtype:
                    diffs.append(f"{label}: dtype {cand_tensor.dtype}, expected {src_tensor.dtype}")
                    continue
                same = torch.equal(cand_tensor, src_tensor)
            if not same:
                diffs.append(f"{label}: values are not bit-identical to the source")
    return diffs, counts


def cmd_verify(args: argparse.Namespace) -> int:
    diffs, counts = run_verify(Path(args.input), Path(args.candidate))
    if diffs:
        print(f"FAIL: {len(diffs)} difference(s); first {min(len(diffs), MAX_REPORTED)}:")
        for line in diffs[:MAX_REPORTED]:
            print(f"  {line}")
        return 1
    print(
        f"PASS: {counts['tensors']} tensors checked "
        f"({counts['float16']} float32 -> float16, bit-identical to source.to(float16); "
        f"{counts['unchanged']} other dtypes identical); args equal; keys and order equal"
    )
    return 0


# --------------------------------------------------------------------------- self-test


def build_fake_checkpoint(path: Path, *, big_value: float | None = None) -> None:
    weight = torch.tensor([[0.5, -1.25], [3.0e-9, 100.0]], dtype=torch.float32)  # 3e-9 underflows
    if big_value is not None:
        weight[0, 0] = big_value
    checkpoint = {
        "args": {"encoder": "swin_base", "lr": 0.0004, "nested": {"sizes": [1, 2, 3]}, "flag": True},
        "encoder": OrderedDict(
            [
                ("module.layer.weight", weight),
                ("module.layer.num_batches_tracked", torch.tensor(7, dtype=torch.int64)),
            ]
        ),
        "decoder": OrderedDict(
            [
                ("module.embed.weight", torch.linspace(-2, 2, 6, dtype=torch.float32).reshape(2, 3)),
                ("module.index", torch.arange(4, dtype=torch.int64)),
                ("plain.bias", torch.tensor([0.1, 0.2], dtype=torch.float32)),
            ]
        ),
        "optimizer": {"state": {0: {"exp_avg": torch.zeros(3)}}},
        "epoch": 12,
    }
    torch.save(checkpoint, path)


def expect(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def cmd_self_test(_args: argparse.Namespace) -> int:
    with tempfile.TemporaryDirectory(prefix="fp16-selftest-") as tmp:
        root = Path(tmp)
        src, dst = root / "fake.pth", root / "out" / "fake_fp16.pth"
        build_fake_checkpoint(src)

        # A file that is not the pinned checkpoint is refused.
        try:
            run_convert(src, dst)
        except ConvertError as error:
            expect("pinned" in str(error), "pin refusal should mention the pin")
        else:
            raise AssertionError("an unpinned input was accepted")
        expect(not dst.exists(), "refused input must not write output")

        summary = run_convert(src, dst, _check_pins=False)
        expect(sorted(summary["dropped"]) == ["epoch", "optimizer"], f"dropped keys: {summary['dropped']}")
        expect(summary["converted"] == 3 and summary["kept"] == 2, f"counts: {summary}")
        expect(summary["underflow_total"] == 1, f"underflow total: {summary['underflow_total']}")
        expect(summary["underflow"] == [("encoder.module.layer.weight", 1)], f"underflow: {summary['underflow']}")
        expect(not [p for p in dst.parent.iterdir() if p.name.endswith(".tmp")], "temp file left behind")

        loaded = torch.load(dst, map_location="cpu", weights_only=True)
        expect(list(loaded.keys()) == list(KEPT_KEYS), f"top-level keys: {list(loaded.keys())}")
        expect(list(loaded["decoder"].keys()) == ["module.embed.weight", "module.index", "plain.bias"], "key order")
        expect(loaded["encoder"]["module.layer.weight"].dtype == torch.float16, "weight not float16")
        expect(loaded["encoder"]["module.layer.num_batches_tracked"].dtype == torch.int64, "int buffer changed")
        expect(loaded["decoder"]["module.index"].dtype == torch.int64, "int buffer changed")
        expect(float(loaded["encoder"]["module.layer.weight"][1, 0]) == 0.0, "underflow value should be zero")
        expect(loaded["args"]["nested"]["sizes"] == [1, 2, 3], "args changed")

        diffs, counts = run_verify(src, dst, _check_pins=False)
        expect(not diffs, f"verify failed: {diffs}")
        expect(counts == {"tensors": 5, "float16": 3, "unchanged": 2}, f"verify counts: {counts}")

        # verify must notice a candidate that differs by a single bit.
        tampered = OrderedDict(loaded["encoder"])
        bad = tampered["module.layer.weight"].clone()
        bad[0, 0] = torch.tensor(0.75, dtype=torch.float16)
        tampered["module.layer.weight"] = bad
        bad_path = root / "tampered.pth"
        torch.save({"args": loaded["args"], "encoder": tampered, "decoder": loaded["decoder"]}, bad_path)
        diffs, _ = run_verify(src, bad_path, _check_pins=False)
        expect(any("bit-identical" in line for line in diffs), f"tamper not caught: {diffs}")

        # verify must notice a wrong dtype and a wrong set of top-level keys.
        wrong = {"args": loaded["args"], "encoder": loaded["encoder"], "decoder": loaded["decoder"], "epoch": 1}
        wrong_path = root / "wrong.pth"
        torch.save(wrong, wrong_path)
        diffs, _ = run_verify(src, wrong_path, _check_pins=False)
        expect(any("top-level keys" in line for line in diffs), f"extra key not caught: {diffs}")

        # An output that is the input under another name is refused before anything is written:
        # the same path, a case variant on a case-insensitive file system, and a hard link.
        src_identity = describe(src)
        aliases = [src, root / "." / "fake.pth"]
        case_variant = root / "FAKE.pth"
        if case_variant.exists():  # only on a case-insensitive file system
            aliases.append(case_variant)
        hard_link = root / "linked.pth"
        try:
            os.link(src, hard_link)
        except OSError as error:  # a file system without hard links
            print(f"self-test: hard links not available here, skipped that alias ({error})")
        else:
            aliases.append(hard_link)
        for alias in aliases:
            try:
                run_convert(src, alias, _check_pins=False)
            except ConvertError as error:
                expect("same file" in str(error), f"alias refusal message: {error}")
            else:
                raise AssertionError(f"wrote over the input through {alias}")
            expect(describe(src) == src_identity, f"the input changed through {alias}")
        expect(not [p for p in root.iterdir() if p.name.endswith(".tmp")], "temp file left behind after alias")
        if hard_link.exists():
            hard_link.unlink()

        # An overflow in float16 fails the conversion and writes nothing.
        big_src, big_dst = root / "big.pth", root / "big_fp16.pth"
        build_fake_checkpoint(big_src, big_value=70000.0)
        try:
            run_convert(big_src, big_dst, _check_pins=False)
        except ConvertError as error:
            expect("exceeds" in str(error), f"overflow message: {error}")
        else:
            raise AssertionError("an overflow was accepted")
        expect(not big_dst.exists(), "overflow must not write output")
        expect(not [p for p in root.iterdir() if p.name.endswith(".tmp")], "temp file left behind after overflow")

    print("self-test passed")
    return 0


# --------------------------------------------------------------------------- command line


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)

    convert = sub.add_parser("convert", help="write the float16 checkpoint")
    convert.add_argument("--input", required=True, help="the pinned swin_base_char_aux_1m.pth")
    convert.add_argument("--output", required=True, help="where to write the float16 checkpoint")
    convert.set_defaults(func=cmd_convert)

    verify = sub.add_parser("verify", help="check a candidate against the source, bit for bit")
    verify.add_argument("--input", required=True, help="the pinned swin_base_char_aux_1m.pth")
    verify.add_argument("--candidate", required=True, help="the float16 checkpoint to check")
    verify.set_defaults(func=cmd_verify)

    test = sub.add_parser("self-test", help="run convert and verify on a tiny fake checkpoint")
    test.set_defaults(func=cmd_self_test)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return args.func(args)
    except ConvertError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    except AssertionError as error:
        print(f"self-test FAILED: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
