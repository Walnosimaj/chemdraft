"""Which model file an installed OCSR engine holds, checked before the real-engine check runs it.

Standard library only, so it can be tested without the engine's venv (engineModel.test.ts).
run-real-engine-check.mjs applies the same rules (engine-model.mjs).
"""

import hashlib
import json
import os
import stat

# The two checkpoints an engine may hold: apps/desktop/src-tauri/src/ocsr_engine/pins.rs MODEL and
# LEGACY_FP32_MODEL (ACCEPTED_MODELS), with the file name, size and SHA-256 of each.
MODEL_ARTIFACTS = (
    {
        "filename": "swin_base_char_aux_1m.fp16.pth",
        "bytes": 194_273_060,
        "sha256": "62fc3d9282b10904c2ed60f67aed599ef967d490a39e1ac72595be299dfdcfb1",
    },
    {
        "filename": "swin_base_char_aux_1m.pth",
        "bytes": 1_134_940_406,
        "sha256": "6f0df56fa32b5ffc21f8c7f311ef333da522f590bf5622e966c6bcb1f2d9ea1d",
    },
)


class ModelError(Exception):
    """The engine holds no model file this check can trust; the message says why."""


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_model_file(path, artifact):
    """``path`` must be a regular file (not a directory or a symbolic link) of ``artifact``'s size and SHA-256."""
    try:
        info = os.lstat(path)
    except FileNotFoundError:
        raise ModelError("{} is missing".format(path)) from None
    if stat.S_ISLNK(info.st_mode):
        raise ModelError("{} is a symbolic link, not the model file itself".format(path))
    if not stat.S_ISREG(info.st_mode):
        raise ModelError("{} is not a regular file".format(path))
    if info.st_size != artifact["bytes"]:
        raise ModelError("{} is {} bytes; {} is {} bytes".format(
            path, info.st_size, artifact["filename"], artifact["bytes"]))
    digest = sha256_file(path)
    if digest != artifact["sha256"]:
        raise ModelError("{} has SHA-256 {}; {} has {}".format(
            path, digest, artifact["filename"], artifact["sha256"]))


def find_model(engine, artifacts=MODEL_ARTIFACTS):
    """The absolute path of the verified model file in ``engine``.

    With an install.json receipt, the model hash and size it records must both belong to one known
    artifact, and that artifact's file must be present with that size and hash. Without a receipt,
    the first known file present is used, after the same check.
    """
    engine = os.path.abspath(engine)
    receipt = os.path.join(engine, "install.json")
    if os.path.lexists(receipt):
        try:
            with open(receipt, encoding="utf-8") as handle:
                recorded = json.load(handle)
        except (OSError, ValueError) as error:
            raise ModelError("{} is unreadable: {}".format(receipt, error)) from error
        if not isinstance(recorded, dict):
            raise ModelError("{} is not a JSON object".format(receipt))
        sha, size = recorded.get("modelSha256"), recorded.get("modelBytes")
        artifact = next((candidate for candidate in artifacts
                         if isinstance(sha, str) and sha == candidate["sha256"]
                         and type(size) is int and size == candidate["bytes"]), None)
        if artifact is None:
            raise ModelError("{} records model SHA-256 {!r} and size {!r}, which are not together one known "
                             "model ({})".format(receipt, sha, size, ", ".join(
                                 "{} {} bytes".format(candidate["sha256"], candidate["bytes"])
                                 for candidate in artifacts)))
        path = os.path.join(engine, artifact["filename"])
        verify_model_file(path, artifact)
        return path
    for artifact in artifacts:
        path = os.path.join(engine, artifact["filename"])
        if os.path.lexists(path):
            verify_model_file(path, artifact)
            return path
    raise ModelError("no model file in {} (looked for {})".format(
        engine, ", ".join(artifact["filename"] for artifact in artifacts)))
