#!/usr/bin/env python3
"""MolScribe JSON-Lines sidecar for ChemDraft (protocol 2).

Stdin and stdout carry one JSON object per line; stderr is log only. The normal
path imports and loads MolScribe exactly once. `--selftest` exercises the
framing, the image preprocessing, the multi-scale vote and the output mapping
with a fake model, without torch, MolScribe or RDKit (Pillow is required).

Every image is flattened onto white before recognition: MolScribe reads images
through OpenCV, which drops the alpha channel, so a transparent background turns
black and the drawing becomes noise. Each image is then recognized at several
sizes and the answers are compared by canonical SMILES, because a single run's
answer and its confidence both swing with the image size.

While a request runs, the sidecar sends one progress line per reading, before
that reading starts and always before the request's final result or error line:
{"id", "type": "progress", "stage": "reading", "run": N, "runsPlanned": M}. M is
the first-pass count (usually 5) and grows to the full vote (usually 15) when the
first pass disagrees. Progress lines were added within protocol 2; a host that
does not read them is not affected, because the final line is unchanged.

After importing MolScribe, the sidecar replaces molscribe.chemistry._expand_functional_group with a
corrected copy (make_expand_functional_group): upstream reads bond orders from bonds it has already
removed and drops stereo at the atom an abbreviation such as Me, CHO or CO2Me is attached to. The
--selftest runs the expansion cases too when molscribe.chemistry imports (the engine venv). A stereo
mark the corrected copy still cannot carry is recorded for the prediction being made, and the
result line for the prediction the vote returns lists it under the optional "warnings" field:
[{"code": ..., "message": ...}], one code per kind of mark (DROPPED_STEREO_WARNINGS:
"ez_dropped_at_abbreviation", "atom_stereo_dropped_at_abbreviation"), at most MAX_RESULT_WARNINGS.
The same field carries "abbreviation_layout_crowded" when the atoms an expansion added could not be
placed without crowding the drawing (see the next paragraph), and, first, "abbreviation_expanded"
naming the labels expanded into atoms ("Abbreviations expanded into atoms: MeO, Boc. Check they were
read correctly."; deduplicated, at most EXPANDED_WARNING_MAX_LABELS named): with the label written
out, the app no longer sees a '*' atom and would otherwise not say an abbreviation was interpreted.
"warnings" was added within protocol 2 and is omitted when there is nothing to say.

MolScribe writes its molfile before it expands abbreviations, so each label stays a '*' atom that
the app imports as an R placeholder it cannot insert. The sidecar also wraps
molscribe.chemistry._convert_graph_to_smiles (make_convert_graph_to_smiles). First, MolScribe's
coordinates can be stretched along one axis (y about 1.8 times x on a real figure); when the bond
lengths are clearly uneven and one y scale factor in 0.4-2.5 makes them clearly even
(coordinate_correction: spread from at least 0.10 to at most 0.05 and half), the drawing is converted
corrected too, and the corrected reading is used only if it reads as the same SMILES and its molfile
as the same molecule. Then, when an abbreviation was expanded, the result's "molfile" is one of the
expanded molecule (expanded_molfile), drawn atoms at their exact (corrected) coordinates, checked to
read as exactly the returned SMILES; if it cannot be, that reading counts as invalid in the vote.
Each group's first atom stands one drawing bond length from the atom its label was bonded to,
towards the label; the other added atoms are placed clear of the drawing (no atom closer than half a
bond length, no crossing bond, bond lengths 0.8-1.25 of the drawing's median, the first atom's bond
included), trying turned and mirrored placements; when none passes, the reading is kept with the
crowded warning. Other readings keep MolScribe's molfile, unchanged unless the anisotropy correction
applies (then only its coordinates differ). The result's "atoms" keep MolScribe's own fractions.

Stdout is reserved for the protocol. Before any heavy import, file descriptor 1
is pointed at stderr, so a stray print() from MolScribe, torch or a C extension
lands in the log instead of corrupting a protocol line.
"""

import argparse
import io
import json
import os
import sys
import tempfile
import time

PROTOCOL_VERSION = 2

# Longer-side sizes (pixels) each image may be recognized at: 760 to 1240 in steps of 40. MolScribe
# squashes every image to 384 x 384, so on a large molecule a single run is chaotic: 800 x 287 was
# right and 800 x 288 wrong. Measured on brevetoxin A, a vote over these 13 sizes was exact for the
# 1920 px file and a simulated Retina screenshot (9/13 each); a tuned handful of sizes was not.
CONSENSUS_LONG_SIDES_PX = tuple(range(760, 1241, 40))
# Run these first. If at least ADAPTIVE_STOP_AGREEING of them give the same valid structure, the
# other sizes are skipped to save time. 900 and 1100 are not on the grid above, so a full vote is
# 15 runs: these five plus the grid's other ten.
FIRST_PASS_LONG_SIDES_PX = (800, 900, 1000, 1100, 1200)
ADAPTIVE_STOP_AGREEING = 4
ALL_LONG_SIDES_PX = tuple(sorted(set(CONSENSUS_LONG_SIDES_PX) | set(FIRST_PASS_LONG_SIDES_PX)))
# A drawing enlarged more than this is blurred rather than clarified, so larger targets are skipped.
MAX_UPSCALE = 2.0

# The most warnings one result line carries (the host caps them again).
MAX_RESULT_WARNINGS = 8
# Where a prediction dict carries the dropped-mark kinds recorded while it was made (see
# DroppedStereoMarks). Not a MolScribe key; map_prediction turns it into the result's "warnings".
DROPPED_STEREO_KEY = "chemdraftDroppedStereo"
# One warning per kind of mark the abbreviation expansion could not carry, and one for atoms it added
# that could not be placed without crowding: kind -> (code, message). Each kind has its own code,
# because the review keeps one warning per code.
DROPPED_STEREO_WARNINGS = {
    "double_bond": ("ez_dropped_at_abbreviation",
                    "An E/Z (cis/trans) mark on a double bond next to an abbreviation could not be kept; "
                    "check the double-bond geometry."),
    "atom": ("atom_stereo_dropped_at_abbreviation",
             "A stereo mark (wedge, hash or chirality) on or next to an abbreviation could not be kept; "
             "check the stereochemistry."),
    "layout_crowded": ("abbreviation_layout_crowded",
                       "Atoms added for an abbreviation could not be placed without crowding; tidy the drawing "
                       "after inserting it."),
}

# Where a prediction dict carries the labels of the abbreviations expanded into atoms while it was
# made (MolScribe's text for each, e.g. "MeO"); map_prediction turns them into one warning, first.
EXPANDED_LABELS_KEY = "chemdraftExpandedLabels"
EXPANDED_WARNING_CODE = "abbreviation_expanded"
# At most this many labels are named (the rest are counted), each cut to EXPANDED_LABEL_CHARS.
EXPANDED_WARNING_MAX_LABELS = 6
EXPANDED_LABEL_CHARS = 16

ALL_RUNS_INVALID_MESSAGE = (
    "The engine could not read a valid structure from this image. Try a larger or sharper image."
)

_protocol_out = sys.stdout


def claim_stdout():
    """Keep a private handle on the real stdout and send everything else to stderr."""
    global _protocol_out
    sys.stdout.flush()
    _protocol_out = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n")
    os.dup2(2, 1)
    sys.stdout = sys.stderr


def emit(payload):
    _protocol_out.write(json.dumps(payload, separators=(",", ":"), ensure_ascii=False) + "\n")
    _protocol_out.flush()


def log(message):
    print("[molscribe-sidecar] {}".format(message), file=sys.stderr, flush=True)


class InvalidImage(Exception):
    """The file could not be decoded as an image."""


class NoValidStructure(Exception):
    """Every run produced a structure that does not parse; reported as recognition_failed."""


def optional_number(value):
    """A float, or None. Never invents a value: anything absent or non-numeric is None."""
    if hasattr(value, "item"):
        value = value.item()
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


# ---------------------------------------------------------------------------------------------
# Preprocessing


def load_flattened(path):
    """Decode `path` with Pillow and return an RGB image with any transparency composited onto white.

    Applies to every image whatever its source. Raises InvalidImage when the file is not an image.
    """
    from PIL import Image, ImageOps

    try:
        with Image.open(path) as opened:
            opened.load()
            image = ImageOps.exif_transpose(opened) or opened
            image = image.copy()
    except Exception as problem:  # noqa: BLE001 - Pillow raises many types for a bad file
        raise InvalidImage(str(problem) or type(problem).__name__) from problem
    return flatten_onto_white(image)


def flatten_onto_white(image):
    """Return an RGB copy of a Pillow image, with alpha or palette transparency laid over white."""
    from PIL import Image

    if image.mode in ("I;16", "I;16B", "I;16L", "I;16N"):
        image = image.convert("I")
    if image.mode in ("I", "F"):
        # 16-bit (or float) grayscale: scale into 8 bits instead of letting convert() clip it.
        image = image.point(lambda value: value * (255.0 / 65535.0)).convert("L")
    has_transparency = image.mode in ("RGBA", "LA", "PA", "La", "RGBa") or "transparency" in image.info
    if not has_transparency:
        return image.convert("RGB")
    rgba = image.convert("RGBA")
    background = Image.new("RGB", rgba.size, (255, 255, 255))
    background.paste(rgba, mask=rgba.getchannel("A"))
    return background


def consensus_long_sides(width, height):
    """(first_pass, rest): the longer-side sizes to recognize an image of this size at, smallest first.

    Targets that would enlarge the image by more than MAX_UPSCALE are skipped. When any target is
    skipped, the original size votes too (in the second pass), so a small image still gets a second
    opinion where one is possible; an image too small for any target is recognized once, as it is.
    """
    original = max(int(width), int(height))
    if original <= 0:
        raise InvalidImage("The image has no pixels.")
    allowed = [size for size in ALL_LONG_SIDES_PX if size <= original * MAX_UPSCALE]
    first = [size for size in allowed if size in FIRST_PASS_LONG_SIDES_PX]
    rest = [size for size in allowed if size not in FIRST_PASS_LONG_SIDES_PX]
    if len(allowed) < len(ALL_LONG_SIDES_PX) and original not in allowed:
        if first:
            rest.append(original)
        else:
            first.append(original)
    return sorted(first), sorted(rest)


def resize_to_long_side(image, long_side):
    """Scale an image so its longer side is `long_side` pixels, keeping the aspect ratio (LANCZOS)."""
    from PIL import Image

    width, height = image.size
    original = max(width, height)
    if original == long_side:
        return image
    scale = long_side / float(original)
    size = (max(1, int(round(width * scale))), max(1, int(round(height * scale))))
    return image.resize(size, Image.LANCZOS)


# ---------------------------------------------------------------------------------------------
# Voting


def vote(keys, confidences):
    """Pick one run from several.

    `keys` holds each run's canonical SMILES, or None when the run failed or its SMILES did not
    parse. An invalid run never wins and never agrees with anything. The winner is the most
    frequent valid key; a tie goes to the key with the higher mean confidence (a missing confidence
    counts as 0), then to the key seen first. Returns (index, agreeing): the most confident run of
    the winning key and how many runs gave that key. Raises NoValidStructure when no key is valid.
    """
    if not keys:
        raise ValueError("vote() needs at least one run")
    groups = {}
    for index, key in enumerate(keys):
        if key is not None:
            groups.setdefault(key, []).append(index)
    if not groups:
        raise NoValidStructure(ALL_RUNS_INVALID_MESSAGE)

    def confidence_of(index):
        value = confidences[index]
        return 0.0 if value is None else value

    def rank(members):
        mean = sum(confidence_of(index) for index in members) / len(members)
        return (len(members), mean, -members[0])

    winner = max(groups.values(), key=rank)
    # Within the winner, the most confident run; ties go to the earlier (smaller) size.
    chosen = max(winner, key=lambda index: (-1.0 if confidences[index] is None else confidences[index], -index))
    return chosen, len(winner)


def top_valid_count(keys):
    """How many runs gave the most frequent valid key (0 when none is valid)."""
    counts = {}
    for key in keys:
        if key is not None:
            counts[key] = counts.get(key, 0) + 1
    return max(counts.values(), default=0)


def rdkit_canonical_smiles(smiles):
    """RDKit canonical isomeric SMILES, or None when the text does not parse."""
    from rdkit import Chem

    if not isinstance(smiles, str) or not smiles.strip():
        return None
    molecule = Chem.MolFromSmiles(smiles)
    if molecule is None:
        return None
    return Chem.MolToSmiles(molecule, isomericSmiles=True)


def recognize_consensus(predict, canonicalize, image_path, on_progress=None):
    """Recognize one image file at the consensus sizes and return (prediction, agreement).

    `predict` takes an RGB Pillow image and returns MolScribe's prediction dict. The first-pass sizes
    run first; the rest run only when fewer than ADAPTIVE_STOP_AGREEING first-pass runs agree on one
    valid structure. Raises InvalidImage for an undecodable file, re-raises the last model error if
    every run raised, and raises NoValidStructure if runs answered but none of them parsed.

    `on_progress(run, runs_planned)`, when given, is called just before each run starts: `run`
    counts from 1, and `runs_planned` is the first pass's size until the vote widens to every size.
    """
    image = load_flattened(image_path)
    first_pass, rest = consensus_long_sides(*image.size)
    sizes = []
    predictions = []
    keys = []
    confidences = []
    last_problem = None

    def run(size, runs_planned):
        nonlocal last_problem
        sizes.append(size)
        if on_progress is not None:
            on_progress(len(sizes), runs_planned)
        try:
            prediction = predict(resize_to_long_side(image, size))
            if not isinstance(prediction, dict):
                raise ValueError("MolScribe returned a non-object prediction")
        except Exception as problem:  # noqa: BLE001 - one failed size is an invalid vote
            log("recognition at {} px failed: {!r}".format(size, problem))
            last_problem = problem
            predictions.append(None)
            keys.append(None)
            confidences.append(None)
            return
        predictions.append(prediction)
        try:
            keys.append(canonicalize(prediction.get("smiles")))
        except Exception as problem:  # noqa: BLE001 - an unparsable answer is an invalid vote
            log("canonicalization failed: {!r}".format(problem))
            keys.append(None)
        confidences.append(optional_number(prediction.get("confidence")))

    for size in first_pass:
        run(size, len(first_pass))
    if top_valid_count(keys) < ADAPTIVE_STOP_AGREEING:
        for size in rest:
            run(size, len(first_pass) + len(rest))
    order = sorted(range(len(sizes)), key=lambda index: sizes[index])
    sizes = [sizes[index] for index in order]
    predictions = [predictions[index] for index in order]
    keys = [keys[index] for index in order]
    confidences = [confidences[index] for index in order]
    # One structured line per request, so a check can print the per-size table from the log.
    log("vote " + json.dumps({
        "image": os.path.basename(image_path),
        "runs": [{"px": size, "key": key, "confidence": confidence}
                 for size, key, confidence in zip(sizes, keys, confidences)],
    }, separators=(",", ":")))
    if all(prediction is None for prediction in predictions):
        raise last_problem if last_problem is not None else RuntimeError("no recognition ran")
    chosen, agreeing = vote(keys, confidences)
    invalid = sum(1 for key in keys if key is None)
    log("{} runs at {} px: chose {} px ({} agreeing, {} invalid)".format(
        len(sizes), sizes, sizes[chosen], agreeing, invalid))
    return predictions[chosen], {
        "runs": len(sizes), "agreeing": agreeing, "invalidRuns": invalid, "scalesPx": sizes}


# ---------------------------------------------------------------------------------------------
# Output mapping

# MolScribe's `predict_image(..., return_atoms_bonds=True, return_confidence=True)`
# (molscribe/interface.py at the pinned commit) returns:
#   {"smiles": str, "molfile": str, "confidence": float,
#    "atoms": [{"atom_symbol": str, "x": float, "y": float, "confidence": float}],
#    "bonds": [{"bond_type": str, "endpoint_atoms": (int, int), "confidence": float}]}
# x and y are fractions of the image width and height, so they do not depend on the size the
# image was recognized at. Each key is mapped as-is; a missing key becomes null rather than a
# guessed value.


def map_atom(raw, index):
    return {
        "index": index,
        "symbol": str(raw.get("atom_symbol") or ""),
        "x": optional_number(raw.get("x")),
        "y": optional_number(raw.get("y")),
        "confidence": optional_number(raw.get("confidence")),
    }


def map_bond(raw):
    endpoints = raw.get("endpoint_atoms")
    if not isinstance(endpoints, (list, tuple)) or len(endpoints) != 2:
        raise ValueError("MolScribe returned a bond without two endpoint atoms")
    return {
        "begin": int(endpoints[0]),
        "end": int(endpoints[1]),
        "bondType": str(raw.get("bond_type") or ""),
        "confidence": optional_number(raw.get("confidence")),
    }


def plain_label(label):
    """An abbreviation label as plain, short text: printable characters only, at most
    EXPANDED_LABEL_CHARS of them ("" when nothing printable is left)."""
    text = "".join(character for character in str(label) if character.isprintable()).strip()
    return text if len(text) <= EXPANDED_LABEL_CHARS else text[:EXPANDED_LABEL_CHARS - 1] + "\u2026"


def expanded_warning_message(labels):
    """The abbreviation_expanded message naming `labels` (deduplicated in order, at most
    EXPANDED_WARNING_MAX_LABELS named, the rest counted), or None when no label is left."""
    named = []
    for label in labels:
        text = plain_label(label)
        if text and text not in named:
            named.append(text)
    if not named:
        return None
    shown = ", ".join(named[:EXPANDED_WARNING_MAX_LABELS])
    if len(named) > EXPANDED_WARNING_MAX_LABELS:
        shown += " and {} more".format(len(named) - EXPANDED_WARNING_MAX_LABELS)
    if len(named) == 1:
        return "Abbreviation expanded into atoms: {}. Check it was read correctly.".format(shown)
    return "Abbreviations expanded into atoms: {}. Check they were read correctly.".format(shown)


def map_warnings(prediction):
    """The result's "warnings": first one abbreviation_expanded warning naming the labels expanded
    while this prediction was made, then one {code, message} per kind of stereo mark dropped (and
    the crowded layout), in a fixed order; at most MAX_RESULT_WARNINGS."""
    warnings = []
    expanded = expanded_warning_message(prediction.get(EXPANDED_LABELS_KEY) or ())
    if expanded:
        warnings.append({"code": EXPANDED_WARNING_CODE, "message": expanded})
    kinds = prediction.get(DROPPED_STEREO_KEY) or ()
    warnings += [{"code": code, "message": message}
                 for kind, (code, message) in DROPPED_STEREO_WARNINGS.items() if kind in kinds]
    return warnings[:MAX_RESULT_WARNINGS]


def map_prediction(request_id, prediction, agreement, elapsed_ms):
    if not isinstance(prediction, dict):
        raise ValueError("MolScribe returned a non-object prediction")
    result = {
        "id": request_id,
        "type": "result",
        "smiles": str(prediction.get("smiles") or ""),
        "molfile": str(prediction.get("molfile") or ""),
        "confidence": optional_number(prediction.get("confidence")),
        "atoms": [map_atom(atom, index) for index, atom in enumerate(prediction.get("atoms") or [])],
        "bonds": [map_bond(bond) for bond in prediction.get("bonds") or []],
        "agreement": {
            "runs": int(agreement["runs"]),
            "agreeing": int(agreement["agreeing"]),
            "invalidRuns": int(agreement["invalidRuns"]),
            "scalesPx": [int(size) for size in agreement["scalesPx"]],
        },
        "elapsedMs": int(elapsed_ms),
    }
    warnings = map_warnings(prediction)
    if warnings:
        result["warnings"] = warnings
    return result


def error(request_id, code, message):
    return {"id": request_id, "type": "error", "code": code, "message": message}


def progress(request_id, run, runs_planned):
    return {"id": request_id, "type": "progress", "stage": "reading", "run": int(run),
            "runsPlanned": int(runs_planned)}


def handle_line(recognize, line):
    """Answer one request line. `recognize(path, on_progress)` returns (prediction, agreement) and
    calls `on_progress(run, runs_planned)` before each reading; each call becomes a progress line.

    Returns False when the sidecar should exit.
    """
    try:
        request = json.loads(line)
    except ValueError as problem:
        emit(error(None, "recognition_failed", "Malformed request: {}".format(problem)))
        return True
    if not isinstance(request, dict):
        emit(error(None, "recognition_failed", "A request must be a JSON object."))
        return True
    if request.get("type") == "shutdown":
        return False
    request_id = request.get("id")
    if not isinstance(request_id, str):
        emit(error(None, "recognition_failed", "The request has no string id."))
        return True
    if request.get("type") != "recognize":
        emit(error(request_id, "recognition_failed", "Unsupported request type."))
        return True
    image_path = request.get("imagePath")
    if not isinstance(image_path, str) or not os.path.isabs(image_path) or not os.path.isfile(image_path):
        emit(error(request_id, "invalid_image", "The image path is not a readable absolute file."))
        return True
    started = time.monotonic()
    try:
        prediction, agreement = recognize(
            image_path, lambda run, runs_planned: emit(progress(request_id, run, runs_planned)))
        emit(map_prediction(request_id, prediction, agreement, round((time.monotonic() - started) * 1000)))
    except InvalidImage as problem:
        emit(error(request_id, "invalid_image", "The image could not be decoded: {}".format(problem)))
    except NoValidStructure as problem:
        emit(error(request_id, "recognition_failed", str(problem)))
    except Exception as problem:  # noqa: BLE001 - any model failure is reported, never fatal
        log("recognition failed: {!r}".format(problem))
        emit(error(request_id, "recognition_failed", str(problem) or type(problem).__name__))
    return True


def serve(recognize, stream):
    for line in iter(stream.readline, ""):
        line = line.strip()
        if line and not handle_line(recognize, line):
            return 0
    return 0


# ---------------------------------------------------------------------------------------------
# Abbreviation expansion (replaces molscribe.chemistry._expand_functional_group)
#
# Upstream MolScribe (commit 7296a304) turns each abbreviation atom (Me, Ph, CHO, OMe, CO2Me ...)
# into its substituent in `_expand_functional_group`. Two defects there change or lose the reading:
#
# 1. It removes the bonds to the abbreviation atom and only afterwards reads their bond orders from
#    the removed Bond objects. That is a use-after-free: RDKit 2023.9.6, 2025.9.3 and 2026.3.6 all
#    return order 0, BOND_TYPES[0] raises KeyError, and every figure with an abbreviation becomes
#    "could not read a valid structure".
# 2. It appends the bond to the substituent at the end of the neighbour's bond list without
#    touching stereo, so a tetrahedral tag can come to mean the mirror image (the tag is relative
#    to the order of the atom's bonds), and a double bond's E/Z, carried by a directional single
#    bond to the abbreviation or by stereo atoms naming it, is lost.
#
# `expand_functional_group` below keeps upstream's behaviour otherwise, using upstream's own
# helpers (get_smiles_from_symbol, convert_smiles_to_mol, BOND_TYPES, RGROUP_SYMBOLS) from the
# module it is installed into. The SMILES (review window and size vote) comes from expansion.
# Upstream writes its molfile before expansion (each label still a '*' atom), and
# `_convert_graph_to_smiles` returns an empty molfile whenever expansion raises: with upstream's
# function that was every figure with an abbreviation; with this one it is only the unreadable bond
# order below, where upstream raises too. A reading with an expanded label gets a molfile of the
# expanded molecule instead (make_convert_graph_to_smiles, expanded_molfile): this function tags
# which atoms MolScribe placed and records the molecules before and after expansion for it.
#
# Adapted from MolScribe, https://github.com/thomas0809/MolScribe, commit
# 7296a30413eb55436702011efdff78131f66d162, molscribe/chemistry.py `_expand_functional_group`.
# MIT License, Copyright (c) 2022 Yujie Qian (MolScribe authors). Changes: bond orders, directions
# and stereo are read before any bond is removed; tetrahedral parity and double-bond stereo are
# carried to the new bond. Only a bond order upstream cannot map either (its BOND_TYPES lookup
# raises KeyError) fails the reading. Stereo that cannot be carried is handled exactly as upstream
# handles it (a double bond's E/Z label is not carried, a non-tetrahedral tag is left as it was, a
# wedge that begins at the abbreviation is not copied) and one stderr line names the case; every
# other carried mark is kept. Each mark that is lost is recorded (DroppedStereoMarks) and reaches
# the review as a warning on the returned prediction, one code per kind of mark.
# Double-bond directions are rebuilt only around E/Z labels that still have stereo atoms (RDKit
# crashes on the others).
#
# Permission is hereby granted, free of charge, to any person obtaining a copy
# of this software and associated documentation files (the "Software"), to deal
# in the Software without restriction, including without limitation the rights
# to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
# copies of the Software, and to permit persons to whom the Software is
# furnished to do so, subject to the following conditions:
#
# The above copyright notice and this permission notice shall be included in all
# copies or substantial portions of the Software.
#
# THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
# IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
# FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
# AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
# LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
# OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
# SOFTWARE.

EXPANSION_HELPERS = ("get_smiles_from_symbol", "convert_smiles_to_mol", "BOND_TYPES", "RGROUP_SYMBOLS")


class ExpansionError(ValueError):
    """A bond to an abbreviation has an order upstream cannot expand either; the reading is invalid."""


class CollectedMarks(list):
    """The kinds recorded during one collect(), in order; `labels` holds the abbreviation labels
    recorded there with record_expanded (in order, without repeats)."""

    def __init__(self, *args):
        super().__init__(*args)
        self.labels = []


class DroppedStereoMarks:
    """The kinds of stereo mark ("double_bond", "atom") the expansion could not carry, per prediction,
    LAYOUT_CROWDED_KIND when the expanded molfile's added atoms could not be placed uncrowded, and
    the labels of the abbreviations expanded into atoms (record_expanded).

    The patched expansion calls record(); a mark counts only inside collect(), which starts an empty
    list for one prediction and closes it when that prediction is made, so nothing recorded for one
    image size can reach another size's (or another request's) result. collect() nests: an inner
    collection hides what is recorded in it from the outer one (the convert wrapper uses that to keep
    only the marks of the reading it returns, then records them again outside).
    """

    def __init__(self):
        self._current = None

    def record(self, kind):
        if kind not in DROPPED_STEREO_WARNINGS:
            raise ValueError("unknown dropped stereo kind {!r}".format(kind))
        if self._current is not None and kind not in self._current:
            self._current.append(kind)

    def record_expanded(self, labels):
        if self._current is not None:
            for label in labels:
                if label not in self._current.labels:
                    self._current.labels.append(label)

    def replay(self, marks):
        """Record `marks` (a CollectedMarks from an inner collect()) in the current collection."""
        for kind in marks:
            self.record(kind)
        self.record_expanded(getattr(marks, "labels", ()))

    def collect(self):
        import contextlib

        @contextlib.contextmanager
        def collecting():
            marks = CollectedMarks()
            previous, self._current = self._current, marks
            try:
                yield marks
            finally:
                self._current = previous

        return collecting()


def recording_dropped_stereo(predict, dropped_stereo):
    """Wrap `predict(image)` so the marks recorded while it runs go onto the prediction it returns
    (kinds under DROPPED_STEREO_KEY, expanded labels under EXPANDED_LABELS_KEY). A prediction
    without either is returned unchanged."""

    def predict_recording(image):
        with dropped_stereo.collect() as marks:
            prediction = predict(image)
        if (marks or marks.labels) and isinstance(prediction, dict):
            prediction = dict(prediction)
            if marks:
                prediction[DROPPED_STEREO_KEY] = list(marks)
            if marks.labels:
                prediction[EXPANDED_LABELS_KEY] = list(marks.labels)
        return prediction

    return predict_recording


# Atom properties the patched expansion sets on its working copy, so the expanded molfile can tell
# the atoms MolScribe placed from the ones expansion added. Cleared before the molecule is returned.
SOURCE_ATOM_PROP = "_chemdraftSourceAtom"  # on an atom MolScribe built: its index before expansion
REPLACED_ATOM_PROP = "_chemdraftReplacedAtom"  # on a group's first atom: the abbreviation atom's index
# RDKit's 2D depiction places new atoms at this bond length (RDDepict::BOND_LEN).
DEPICTION_BOND_LENGTH = 1.5
# How far (in the depiction's units) a coordMap atom may end up from where it was pinned.
PINNED_ATOM_TOLERANCE = 1e-3


class ExpandedMolecules:
    """The molecule before and after the last expansion that replaced an abbreviation, per conversion.

    Like DroppedStereoMarks: the patched expansion calls record(); only a record made inside
    collect() is kept, so nothing from one conversion reaches another.
    """

    def __init__(self):
        self._current = None

    @property
    def collecting(self):
        return self._current is not None

    def record(self, before, expanded):
        if self._current is not None:
            self._current[:] = [(before, expanded)]

    def collect(self):
        import contextlib

        @contextlib.contextmanager
        def collecting():
            records = []
            previous, self._current = self._current, records
            try:
                yield records
            finally:
                self._current = previous

        return collecting()


class MolfileError(ValueError):
    """No molfile that agrees with the expanded SMILES could be written; the reading is invalid."""


# Placement checks for the atoms an expansion adds (the group's atoms after its first), in multiples
# of the drawing's median bond length: each new atom at least NEW_ATOM_MIN_SEPARATION from every other
# atom and from every bond it is not part of, and every drawn atom as far from each new bond, unless
# it is bonded to that bond's atoms (a drawn neighbour of the label's atom always lies within one
# bond of a bond leaving it); each new bond within NEW_BOND_LENGTH_RANGE; no new bond crossing
# another bond.
NEW_ATOM_MIN_SEPARATION = 0.5
NEW_BOND_LENGTH_RANGE = (0.8, 1.25)
# Alternatives tried when RDKit's own placement fails the checks: each group of new atoms turned about
# its attachment atom in these steps (smallest turns first), then mirrored and turned again; then the
# same from RDKit placements with rotatable bonds flipped at random from these seeds.
PLACEMENT_ROTATION_STEP_DEGREES = 30
PLACEMENT_SEEDS = (1, 7, 13, 29, 42, 101)
# The warning kind recorded (with the dropped stereo marks) when no placement passes the checks.
LAYOUT_CROWDED_KIND = "layout_crowded"


# MolScribe's predicted coordinates can be stretched along one axis: on a 456 x 408 figure of toluene
# its y fractions came out about 1.8 times too large relative to x (its own prediction; the sidecar's
# resizing keeps the aspect ratio), so the ring's diagonal bonds were 4.6-4.7 units and its
# horizontal ones 2.6-2.9. Before a reading is converted, the y coordinates are scaled by the factor
# in ANISOTROPY_SCALE_RANGE that makes the bond lengths most even (least coefficient of variation:
# standard deviation over mean) - only when the drawing's bonds are clearly uneven, at least
# ANISOTROPY_MIN_SPREAD_BEFORE, and the scaling makes them clearly even, at most
# ANISOTROPY_MAX_SPREAD_AFTER and at most half the spread before, and only when the best factor is
# inside the range, not at its ends. Bonds to an abbreviation or R-group label are not measured (a
# label's position is its text's centre). A positive scaling of one axis keeps every atom on the
# same side of every bond, so it cannot change wedge-based tetrahedral stereo or E/Z geometry; the
# corrected reading is used only when it reads as the same SMILES as the uncorrected one and its
# molfile reads as the same molecule (make_convert_graph_to_smiles); otherwise MolScribe's own
# reading is kept unchanged.
ANISOTROPY_SCALE_RANGE = (0.4, 2.5)
ANISOTROPY_GRID_STEPS = 240  # factors tried, evenly spaced in log scale, before a golden-section refinement
ANISOTROPY_MIN_SPREAD_BEFORE = 0.10
ANISOTROPY_MAX_SPREAD_AFTER = 0.05
ANISOTROPY_MIN_BONDS = 3


def bond_length_spread(points, bonds, y_scale=1.0):
    """The coefficient of variation (population standard deviation / mean) of the lengths of `bonds`
    [(i, j)] between `points` [(x, y)] with every y multiplied by `y_scale`; None without a length."""
    lengths = [((points[i][0] - points[j][0]) ** 2 + ((points[i][1] - points[j][1]) * y_scale) ** 2) ** 0.5
               for i, j in bonds]
    if not lengths:
        return None
    mean = sum(lengths) / len(lengths)
    if mean <= 1e-12:
        return None
    return (sum((length - mean) ** 2 for length in lengths) / len(lengths)) ** 0.5 / mean


def anisotropy_scale(points, bonds):
    """(y factor, spread before, spread after) when scaling y by the factor clearly evens the bond
    lengths (see ANISOTROPY_SCALE_RANGE), else None. `points` are [(x, y)] in one unit on both axes."""
    import math

    bonds = [(i, j) for i, j in bonds if i != j]
    if len(bonds) < ANISOTROPY_MIN_BONDS:
        return None
    before = bond_length_spread(points, bonds)
    if before is None or before < ANISOTROPY_MIN_SPREAD_BEFORE:
        return None
    low, high = (math.log(bound) for bound in ANISOTROPY_SCALE_RANGE)
    grid = [math.exp(low + (high - low) * k / ANISOTROPY_GRID_STEPS) for k in range(ANISOTROPY_GRID_STEPS + 1)]
    spreads = [bond_length_spread(points, bonds, factor) for factor in grid]
    if any(spread is None for spread in spreads):
        return None
    best = min(range(len(grid)), key=lambda k: spreads[k])
    if best in (0, len(grid) - 1):
        return None  # the most even lengths lie at or beyond the range: not a plain stretch
    # Golden-section search between the best factor's neighbours on the grid.
    a, b = math.log(grid[best - 1]), math.log(grid[best + 1])
    ratio = (5 ** 0.5 - 1) / 2
    for _ in range(40):
        c, d = b - ratio * (b - a), a + ratio * (b - a)
        if bond_length_spread(points, bonds, math.exp(c)) <= bond_length_spread(points, bonds, math.exp(d)):
            b = d
        else:
            a = c
    factor = math.exp((a + b) / 2)
    after = bond_length_spread(points, bonds, factor)
    if after > spreads[best]:
        factor, after = grid[best], spreads[best]
    if after > ANISOTROPY_MAX_SPREAD_AFTER or after > before / 2:
        return None
    return factor, before, after


def drawn_bonds(symbols, edges, is_label):
    """[(i, j)] for every bond in MolScribe's edge matrix (codes 1-6) between two atoms that are not
    labels (`is_label(symbol)`)."""
    count = len(symbols)
    return [(i, j) for i in range(count) for j in range(i + 1, count)
            if edges[i][j] in (1, 2, 3, 4, 5, 6) and not is_label(symbols[i]) and not is_label(symbols[j])]


def label_predicate(label_names=()):
    """`is_label(symbol)`: True for a symbol MolScribe's _convert_graph_to_smiles makes a '*' atom - a
    name in `label_names` (its RGROUP_SYMBOLS and ABBREVIATIONS), brackets stripped, or anything
    RDKit cannot read as one atom."""
    names = frozenset(label_names)

    def is_label(symbol):
        from rdkit import Chem

        symbol = str(symbol)
        bare = symbol[1:-1] if symbol.startswith("[") and symbol.endswith("]") else symbol
        if bare in names:
            return True
        try:
            return Chem.AtomFromSmiles(symbol) is None
        except Exception:  # noqa: BLE001 - unreadable: upstream makes it a '*' atom
            return True

    return is_label


def coordinate_correction(coords, symbols, edges, image, is_label):
    """(corrected coords, factor, spread before, spread after) for one conversion's input, or None when
    the coordinates are left as they are. The spread is measured as upstream scales the coordinates
    (x by the image's width / height when an image is given), and only y is scaled."""
    if not isinstance(coords, (list, tuple)) or not len(coords) == len(symbols) == len(edges):
        return None
    shape = getattr(image, "shape", None)
    ratio = shape[1] / shape[0] if shape is not None else 1.0
    points = [(float(x) * ratio, float(y)) for x, y in coords]
    found = anisotropy_scale(points, drawn_bonds(symbols, edges, is_label))
    if found is None:
        return None
    factor, before, after = found
    return [[x, y * factor] for x, y in coords], factor, before, after


def _distance(p, q):
    return ((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2) ** 0.5


def _point_segment_distance(p, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    length_sq = dx * dx + dy * dy
    if length_sq <= 1e-12:
        return _distance(p, a)
    t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length_sq))
    return _distance(p, (a[0] + t * dx, a[1] + t * dy))


def _segments_cross(a, b, c, d):
    """True when segments ab and cd cross at a point inside both (they share no end atom)."""
    def side(p, q, r):
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])

    return side(a, b, c) * side(a, b, d) < 0 and side(c, d, a) * side(c, d, b) < 0


def placement_problems(positions, bonds, new_atoms, bond_length, considered=None):
    """What is wrong with where `new_atoms` stand, as a list of short strings (empty: nothing).

    `positions` maps atom index -> (x, y); `bonds` is [(begin, end)]; `bond_length` is the drawing's
    median bond length, in the same units. Only atoms in `considered` (default: all in `positions`)
    and bonds between them are looked at, so groups can be placed one at a time.
    """
    atoms = set(positions) if considered is None else set(considered)
    bonds = [(u, v) for u, v in bonds if u in atoms and v in atoms]
    new_atoms = set(new_atoms) & atoms
    new_bonds = [(u, v) for u, v in bonds if u in new_atoms or v in new_atoms]
    neighbours = {atom: set() for atom in atoms}
    for u, v in bonds:
        neighbours[u].add(v)
        neighbours[v].add(u)
    least = NEW_ATOM_MIN_SEPARATION * bond_length
    shortest, longest = (factor * bond_length for factor in NEW_BOND_LENGTH_RANGE)
    problems = []
    for atom in sorted(new_atoms):
        for other in sorted(atoms):
            if other != atom and (other not in new_atoms or other > atom) \
                    and _distance(positions[atom], positions[other]) < least:
                problems.append("atom {} within {:.2f} of atom {}".format(atom, least, other))
        for u, v in bonds:
            if atom not in (u, v) and _point_segment_distance(positions[atom], positions[u], positions[v]) < least:
                problems.append("atom {} within {:.2f} of bond {}-{}".format(atom, least, u, v))
    for u, v in new_bonds:
        for atom in sorted(atoms - new_atoms - {u, v} - neighbours[u] - neighbours[v]):
            if _point_segment_distance(positions[atom], positions[u], positions[v]) < least:
                problems.append("atom {} within {:.2f} of bond {}-{}".format(atom, least, u, v))
        length = _distance(positions[u], positions[v])
        if not shortest <= length <= longest:
            problems.append("bond {}-{} is {:.2f} long, not {:.2f} to {:.2f}".format(u, v, length, shortest, longest))
        for p, q in bonds:
            if {p, q} & {u, v} or ((p in new_atoms or q in new_atoms) and (p, q) <= (u, v)):
                continue  # adjacent, or a pair of new bonds already compared the other way round
            if _segments_cross(positions[u], positions[v], positions[p], positions[q]):
                problems.append("bond {}-{} crosses bond {}-{}".format(u, v, p, q))
    return problems


def _molfile_at(mol, positions):
    from rdkit import Chem

    placed = Chem.Mol(mol)
    conformer = Chem.Conformer(placed.GetNumAtoms())
    conformer.Set3D(False)
    for index, (x, y) in positions.items():
        conformer.SetAtomPosition(index, (x, y, 0.0))
    placed.RemoveAllConformers()
    placed.AddConformer(conformer, assignId=True)
    return Chem.MolToMolBlock(placed)


def _molfile_smiles(molfile):
    from rdkit import Chem

    parsed = Chem.MolFromMolBlock(molfile)
    return Chem.MolToSmiles(parsed) if parsed is not None else None


def _depicted_new_atoms(mol, coord_map, scale, seed=None):
    """RDKit's placement of the atoms not in `coord_map`, scaled back to the drawing ({index: (x, y)}),
    or None when the depiction fails or moves a pinned atom. `seed` flips rotatable bonds at random."""
    from rdkit import Chem
    from rdkit.Chem import rdDepictor

    placed = Chem.Mol(mol)
    options = {} if seed is None else {"nFlipsPerSample": 1, "nSample": 10, "sampleSeed": seed}
    try:
        rdDepictor.Compute2DCoords(placed, coordMap=coord_map, canonOrient=False, clearConfs=True, **options)
    except Exception:  # noqa: BLE001 - the caller tries another placement, or refuses the molfile
        return None
    conformer = placed.GetConformer()
    for index, point in coord_map.items():
        got = conformer.GetAtomPosition(index)
        if abs(got.x - point.x) > PINNED_ATOM_TOLERANCE or abs(got.y - point.y) > PINNED_ATOM_TOLERANCE:
            return None
    return {index: (conformer.GetAtomPosition(index).x / scale, conformer.GetAtomPosition(index).y / scale)
            for index in range(mol.GetNumAtoms()) if index not in coord_map}


def _new_atom_groups(mol, new_atoms):
    """[(group atoms, attachment atom or None)]: the new atoms in connected groups, each with the one
    pinned atom it is bonded to (None when it is bonded to more than one, or to none)."""
    groups = []
    seen = set()
    for start in sorted(new_atoms):
        if start in seen:
            continue
        group, stack = set(), [start]
        while stack:
            index = stack.pop()
            if index in group:
                continue
            group.add(index)
            stack.extend(n.GetIdx() for n in mol.GetAtomWithIdx(index).GetNeighbors() if n.GetIdx() in new_atoms)
        seen |= group
        anchors = {n.GetIdx() for index in group for n in mol.GetAtomWithIdx(index).GetNeighbors()
                   if n.GetIdx() not in new_atoms}
        groups.append((group, anchors.pop() if len(anchors) == 1 else None))
    return groups


def _group_placements(mol, group, anchor, base, positions):
    """Where `group` may stand: as `base` places it, then turned about `anchor` in
    PLACEMENT_ROTATION_STEP_DEGREES steps (smallest turns first), then mirrored across the line from
    `anchor` towards its other neighbours and turned again. Each is {index: (x, y)}."""
    import math

    yield {index: base[index] for index in group}
    if anchor is None:
        return
    ax, ay = positions[anchor]
    others = [positions[n.GetIdx()] for n in mol.GetAtomWithIdx(anchor).GetNeighbors()
              if n.GetIdx() not in group and n.GetIdx() in positions]
    if others:
        ux = sum(x for x, _ in others) / len(others) - ax
        uy = sum(y for _, y in others) / len(others) - ay
    else:
        ux = sum(base[index][0] for index in group) / len(group) - ax
        uy = sum(base[index][1] for index in group) / len(group) - ay
    norm = math.hypot(ux, uy)
    ux, uy = (ux / norm, uy / norm) if norm > 1e-9 else (1.0, 0.0)
    steps = 360 // PLACEMENT_ROTATION_STEP_DEGREES
    turns = [0] + [sign * k for k in range(1, steps // 2 + 1) for sign in (1, -1)][:steps - 1]
    for mirrored in (False, True):
        for turn in turns:
            if turn == 0 and not mirrored:
                continue
            angle = math.radians(turn * PLACEMENT_ROTATION_STEP_DEGREES)
            cos, sin = math.cos(angle), math.sin(angle)
            placement = {}
            for index in group:
                dx, dy = base[index][0] - ax, base[index][1] - ay
                if mirrored:
                    along = dx * ux + dy * uy
                    dx, dy = 2 * along * ux - dx, 2 * along * uy - dy
                placement[index] = (ax + dx * cos - dy * sin, ay + dx * sin + dy * cos)
            yield placement


def _place_new_atoms(mol, pinned, coord_map, scale, want, checked=()):
    """(molfile, crowded) for the expanded molecule with the atoms not in `pinned` placed, or None when
    no placement tried reads as `want`. The pinned atoms in `checked` (each group's first atom, placed
    by expanded_molfile) are checked with the placed ones.

    RDKit's placement comes first, then (for each group of new atoms in turn) the alternatives of
    _group_placements, then RDKit placements from PLACEMENT_SEEDS with the same alternatives. The
    first whose atoms pass placement_problems and whose molfile reads as `want` is returned with
    crowded False. When none passes, the one that reads as `want` with the fewest problems is
    returned with crowded True (the chemistry is right; only the drawing is cramped).
    """
    bonds = [(bond.GetBeginAtomIdx(), bond.GetEndAtomIdx()) for bond in mol.GetBonds()]
    new_atoms = set(range(mol.GetNumAtoms())) - set(pinned)
    bond_length = DEPICTION_BOND_LENGTH / scale
    groups = _new_atom_groups(mol, new_atoms)
    fallback = None  # (problem count, molfile)
    for seed in (None,) + PLACEMENT_SEEDS:
        base = _depicted_new_atoms(mol, coord_map, scale, seed)
        if base is None:
            if seed is None:
                return None  # RDKit could not place the group at all, or moved a drawn atom
            continue
        positions = dict(pinned)
        positions.update(base)
        considered = set(pinned)
        for group, anchor in groups:
            considered |= group
            best = None  # (problem count, placement)
            for placement in _group_placements(mol, group, anchor, base, positions):
                trial = dict(positions)
                trial.update(placement)
                problems = len(placement_problems(trial, bonds, group, bond_length, considered))
                if best is not None and problems >= best[0]:
                    continue
                if _molfile_smiles(_molfile_at(mol, trial)) != want:
                    continue
                best = (problems, placement)
                if not problems:
                    break
            if best is not None:
                positions.update(best[1])
        molfile = _molfile_at(mol, positions)
        if _molfile_smiles(molfile) != want:
            continue
        problems = len(placement_problems(positions, bonds, new_atoms | set(checked), bond_length))
        if not problems:
            return molfile, False
        if fallback is None or problems < fallback[0]:
            fallback = (problems, molfile)
    return None if fallback is None else (fallback[1], True)


def _first_atom_position(before, drawn, label, labels, bond_length):
    """Where the first atom of the group replacing label atom `label` stands: one `bond_length` from
    the label's one drawn neighbour, towards where the label was drawn (so the side it lies on, and
    any E/Z read from it, is the drawing's). A label bonded to anything but exactly one drawn atom
    (`labels` are the expanded label atoms) keeps the label's position. Returns ((x, y), placed)."""
    point = drawn.GetAtomPosition(label)
    at = (point.x, point.y)
    neighbours = [atom.GetIdx() for atom in before.GetAtomWithIdx(label).GetNeighbors()]
    if len(neighbours) != 1 or neighbours[0] in labels:
        return at, False
    anchor = drawn.GetAtomPosition(neighbours[0])
    dx, dy = at[0] - anchor.x, at[1] - anchor.y
    span = (dx * dx + dy * dy) ** 0.5
    if span <= 1e-9 or bond_length <= 0:
        return at, False
    return (anchor.x + dx * bond_length / span, anchor.y + dy * bond_length / span), True


def expanded_molfile(before, expanded, smiles, on_crowded=None):
    """A V2000 molfile of the expanded molecule that describes exactly `smiles`, or MolfileError.

    `before` is the molecule `_convert_graph_to_smiles` wrote its own molfile from (it holds the 2D
    conformer MolScribe built from the drawing, anisotropy-corrected when that applied, with a '*'
    atom per abbreviation); `expanded` is the patched expansion's result, its atoms carrying
    SOURCE_ATOM_PROP / REPLACED_ATOM_PROP. Every atom MolScribe placed keeps exactly its coordinates.
    Each group's first atom stands one drawing bond length (the median of the bonds between drawn
    atoms) from the atom the label was bonded to, towards the label (_first_atom_position): a label's
    position is its text's centre, which is rarely a bond length out, so the first atom is not left a
    stub or stretched, and it stays on the drawing's side of the bond (any E/Z read from it is the
    drawing's). The group's other atoms are placed by RDKit's 2D depiction with every other atom
    pinned (coordMap), at that same bond length, then checked with the first atom and its bond
    (placement_problems) and, if they crowd the drawing, placed again (_place_new_atoms). When no
    placement passes, the least crowded one that reads as `smiles` is used and `on_crowded()` is
    called (also when a one-atom group's atom crowds the drawing). Wedges come from the chiral tags
    the expansion carried; E/Z lives in the 2D geometry, and a double bond with no E/Z in `smiles`
    is written as "either" (RDKit's own default for an unlabelled one; set here for a label left
    without stereo atoms, which MolToSmiles does not write). The result is read back and refused
    unless RDKit's canonical isomeric SMILES of it equals that of `smiles`.
    """
    import statistics

    from rdkit import Chem, Geometry

    if before.GetNumConformers() == 0:
        raise MolfileError("MolScribe's molecule has no 2D coordinates")
    drawn = before.GetConformer()
    mol = Chem.RWMol(expanded)
    sources, firsts = {}, {}
    for atom in mol.GetAtoms():
        if atom.HasProp(SOURCE_ATOM_PROP):
            sources[atom.GetIdx()] = atom.GetIntProp(SOURCE_ATOM_PROP)
        elif atom.HasProp(REPLACED_ATOM_PROP):
            firsts[atom.GetIdx()] = atom.GetIntProp(REPLACED_ATOM_PROP)
        atom.ClearProp(SOURCE_ATOM_PROP)
        atom.ClearProp(REPLACED_ATOM_PROP)
    replaced = set(firsts.values())

    # The drawing's bond length: bonds between atoms MolScribe drew, not to an abbreviation's label
    # (a label's position is its text's centre, so those bonds read long or short).
    def length(bond):
        return (drawn.GetAtomPosition(bond.GetBeginAtomIdx()) - drawn.GetAtomPosition(bond.GetEndAtomIdx())).Length()

    lengths = [length(bond) for bond in before.GetBonds()
               if bond.GetBeginAtomIdx() not in replaced and bond.GetEndAtomIdx() not in replaced]
    lengths = [value for value in lengths or [length(bond) for bond in before.GetBonds()] if value > 1e-6]
    bond_length = statistics.median(lengths) if lengths else DEPICTION_BOND_LENGTH
    scale = DEPICTION_BOND_LENGTH / bond_length

    positions = {}
    for index, source in sources.items():
        point = drawn.GetAtomPosition(source)
        positions[index] = (point.x, point.y)
    checked = set()  # first atoms placed a bond length out: checked with the atoms RDKit places
    for index, label in firsts.items():
        positions[index], placed = _first_atom_position(before, drawn, label, replaced, bond_length)
        if placed:
            checked.add(index)

    try:
        Chem.SanitizeMol(mol)
    except Exception as problem:  # noqa: BLE001 - an unsanitizable expansion has no molfile
        raise MolfileError("the expanded molecule does not sanitize: {}".format(problem))
    # A double bond labelled E/Z without stereo atoms (upstream's _verify_chirality leaves these; see
    # FALLBACK_CASES) has no E/Z in the SMILES, but its drawn geometry would give it one in a
    # molfile: write it as "either", as the SMILES has it. The review already warns of that mark.
    for bond in mol.GetBonds():
        if bond.GetStereo() != Chem.BondStereo.STEREONONE and len(bond.GetStereoAtoms()) != 2:
            bond.SetStereo(Chem.BondStereo.STEREOANY)
    # RDKit 2023.9.6's CombineMols leaves an empty absolute stereo group, which alone makes
    # MolToMolBlock write V3000; an empty group says nothing, so it is dropped (others are kept).
    groups = list(mol.GetStereoGroups())
    if any(not group.GetAtoms() for group in groups):
        mol.SetStereoGroups([group for group in groups if group.GetAtoms()])
    want = rdkit_canonical_smiles(smiles)
    if len(positions) == mol.GetNumAtoms():
        molfile = _molfile_at(mol, positions)
        got = _molfile_smiles(molfile)
        if want is None or got != want:
            raise MolfileError("the expanded molfile reads as {} but the SMILES is {}".format(got, want))
        bonds = [(bond.GetBeginAtomIdx(), bond.GetEndAtomIdx()) for bond in mol.GetBonds()]
        if checked and placement_problems(positions, bonds, checked, bond_length) and on_crowded is not None:
            on_crowded()
        return molfile
    coord_map = {index: Geometry.Point2D(x * scale, y * scale) for index, (x, y) in positions.items()}
    placement = _place_new_atoms(mol, positions, coord_map, scale, want, checked)
    if placement is None:
        raise MolfileError("no placement of the expanded atoms reads as the SMILES {}".format(want))
    molfile, crowded = placement
    if crowded and on_crowded is not None:
        on_crowded()
    return molfile


def expanded_labels(before, expanded):
    """The labels (MolScribe's text, e.g. "MeO") of the abbreviations `expanded` replaced, in the
    order of their atoms in `before`."""
    from rdkit import Chem

    indices = sorted({atom.GetIntProp(REPLACED_ATOM_PROP) for atom in expanded.GetAtoms()
                      if atom.HasProp(REPLACED_ATOM_PROP)})
    labels = []
    for index in indices:
        atom = before.GetAtomWithIdx(index)
        label = atom.GetProp("molFileAlias") if atom.HasProp("molFileAlias") else Chem.GetAtomAlias(atom)
        if label:
            labels.append(label)
    return labels


def make_convert_graph_to_smiles(original, expanded_molecules, dropped_stereo=None, label_names=()):
    """Wrap `molscribe.chemistry._convert_graph_to_smiles`: correct stretched coordinates, and return an
    expanded molfile for a reading with an expanded abbreviation.

    Coordinates: when MolScribe's coordinates are stretched along one axis (coordinate_correction,
    ANISOTROPY_SCALE_RANGE; bonds to labels in `label_names`, MolScribe's RGROUP_SYMBOLS and
    ABBREVIATIONS, are not measured), the drawing is converted twice, as given and corrected, and
    the corrected reading is returned only when it is valid, reads as the same canonical SMILES and
    its molfile reads as the same molecule (for an expanded reading, expanded_molfile has already
    checked that); otherwise the reading as given is returned and the reason logged. A reading whose
    coordinates are not corrected is converted once, as before.

    Molfile: upstream writes the molfile before expanding abbreviations, so each abbreviation stays a
    '*' atom with an alias, which the app imports as an R placeholder that cannot be inserted. When
    the patched expansion replaced at least one abbreviation, the molfile is rewritten by
    expanded_molfile and the labels are recorded for the abbreviation_expanded warning; if that
    fails, or its molecule is not the SMILES's, the reading is returned as upstream returns a failed
    one ('<invalid>', no molfile), so the size vote uses another size, and the reason is logged. A
    reading with nothing expanded (no abbreviation, or only R-group labels) keeps upstream's molfile
    (of the corrected coordinates when the correction applied). When the added atoms could only be
    placed crowded, LAYOUT_CROWDED_KIND is recorded in `dropped_stereo` (a DroppedStereoMarks), so the
    prediction carries that warning. Only the marks and labels of the reading returned are recorded.
    """
    notes = dropped_stereo if dropped_stereo is not None else DroppedStereoMarks()
    is_label = label_predicate(label_names)

    def crowded():
        notes.record(LAYOUT_CROWDED_KIND)

    def finish(result, records):
        """(reading, problem): the reading with its expanded molfile, or invalid with why."""
        if not records or not result[-1]:
            return result, None
        before, expanded = records[-1]
        try:
            molfile = expanded_molfile(before, expanded, result[0], on_crowded=crowded)
        except MolfileError as problem:
            return ("<invalid>", "") + tuple(result[2:-1]) + (False,), problem
        notes.record_expanded(expanded_labels(before, expanded))
        return (result[0], molfile) + tuple(result[2:]), None

    def attempt(coords, symbols, edges, image, debug):
        with notes.collect() as marks:
            with expanded_molecules.collect() as records:
                raw = original(coords, symbols, edges, image, debug)
            finished, problem = finish(raw, records)
        return raw, finished, problem, marks, bool(records)

    def correction(coords, symbols, edges, image):
        try:
            return coordinate_correction(coords, symbols, edges, image, is_label)
        except Exception as problem:  # noqa: BLE001 - an input the correction cannot read is left as is
            log("coordinate correction skipped: {!r}".format(problem))
            return None

    def why_not(raw, finished, problem, expanded, plain_raw, plain):
        if not raw[-1]:
            return "the corrected drawing is not a valid reading"
        if rdkit_canonical_smiles(raw[0]) != rdkit_canonical_smiles(plain_raw[0]):
            return "it reads as {} instead of {}".format(raw[0], plain_raw[0])
        if problem is not None or not finished[-1]:
            return "no expanded molfile ({})".format(problem)
        if not expanded:
            got, kept = _molfile_smiles(finished[1]), _molfile_smiles(plain[1])
            if got is None or got != kept:
                return "its molfile reads as {} instead of {}".format(got, kept)
        return None

    def convert_graph_to_smiles(coords, symbols, edges, image=None, debug=False):
        plain_raw, plain, plain_problem, plain_marks, _ = attempt(coords, symbols, edges, image, debug)
        chosen, problem, marks = plain, plain_problem, plain_marks
        corrected = correction(coords, symbols, edges, image) if plain_raw[-1] else None
        if corrected is not None:
            points, factor, spread_before, spread_after = corrected
            try:
                raw, finished, finished_problem, corrected_marks, expanded = attempt(
                    points, symbols, edges, image, debug)
                refused = why_not(raw, finished, finished_problem, expanded, plain_raw, plain)
            except Exception as failure:  # noqa: BLE001 - the plain reading is already valid: keep it
                log("coordinate correction failed, plain reading kept: {!r}".format(failure))
            else:
                if refused is None:
                    chosen, problem, marks = finished, None, corrected_marks
                else:
                    log("coordinate correction (y x {:.3f}, bond length spread {:.3f} -> {:.3f}) not used: "
                        "{}".format(factor, spread_before, spread_after, refused))
        if problem is not None:
            log("abbreviation expansion: no molfile agrees with the expanded reading {!r} ({}); the reading "
                "is counted as invalid".format(plain_raw[0], problem))
        notes.replay(marks)
        return chosen

    convert_graph_to_smiles.chemdraftPatched = True
    convert_graph_to_smiles.original = original
    return convert_graph_to_smiles


def _permutation_is_odd(reference, permuted):
    """True when `permuted` is an odd permutation of `reference` (both hold the same distinct items)."""
    position = {item: index for index, item in enumerate(reference)}
    order = [position[item] for item in permuted]
    odd = False
    seen = [False] * len(order)
    for start in range(len(order)):
        if seen[start]:
            continue
        length = 0
        index = start
        while not seen[index]:
            seen[index] = True
            index = order[index]
            length += 1
        if length % 2 == 0:
            odd = not odd
    return odd


def make_expand_functional_group(chemistry, dropped_stereo=None, expanded_molecules=None):
    """Return a drop-in replacement for `chemistry._expand_functional_group`.

    `chemistry` is the molscribe.chemistry module (or anything with the same helpers); its helpers
    are looked up when the function runs, so the replacement follows that module's tables. Each
    stereo mark it cannot carry is recorded in `dropped_stereo` (a DroppedStereoMarks, created when
    not given and exposed as the function's `dropped_stereo` attribute). When it replaces at least one
    abbreviation, the molecule before and after expansion is recorded in `expanded_molecules` (an
    ExpandedMolecules, likewise created and exposed as `expanded_molecules`).
    """
    from rdkit import Chem

    if dropped_stereo is None:
        dropped_stereo = DroppedStereoMarks()
    if expanded_molecules is None:
        expanded_molecules = ExpandedMolecules()

    bond_dir = Chem.rdchem.BondDir
    bond_stereo = Chem.rdchem.BondStereo
    chiral = Chem.rdchem.ChiralType
    flipped_end_dir = {bond_dir.ENDUPRIGHT: bond_dir.ENDDOWNRIGHT, bond_dir.ENDDOWNRIGHT: bond_dir.ENDUPRIGHT}
    carried_stereo = (bond_stereo.STEREOE, bond_stereo.STEREOZ, bond_stereo.STEREOCIS, bond_stereo.STEREOTRANS)
    tetrahedral = (chiral.CHI_TETRAHEDRAL_CW, chiral.CHI_TETRAHEDRAL_CCW)
    inverted_tag = {chiral.CHI_TETRAHEDRAL_CW: chiral.CHI_TETRAHEDRAL_CCW,
                    chiral.CHI_TETRAHEDRAL_CCW: chiral.CHI_TETRAHEDRAL_CW}

    def neighbour_order(mol, index):
        return [bond.GetOtherAtomIdx(index) for bond in mol.GetAtomWithIdx(index).GetBonds()]

    def carried_direction(direction, dummy_was_begin):
        """The direction for the new bond, which begins at the neighbour, or None to leave it unset."""
        if direction in flipped_end_dir:
            # ENDUPRIGHT / ENDDOWNRIGHT are read from the bond's begin atom: reversing the bond
            # reverses the direction.
            return flipped_end_dir[direction] if dummy_was_begin else direction
        if direction in (bond_dir.BEGINWEDGE, bond_dir.BEGINDASH):
            # A wedge keeps its meaning only if it still starts at the same atom. One starting at
            # the neighbour: its chiral tag was already assigned from the wedges and is carried
            # below, so nothing is lost. One starting at the abbreviation is not carried; the
            # caller records that mark as dropped.
            return None if dummy_was_begin else direction
        if direction == bond_dir.NONE:
            return None
        return direction  # UNKNOWN (wavy) or EITHERDOUBLE: symmetric marks, kept as drawn

    def upstream_fallback(case, dropped=None):
        """Stereo that cannot be carried is left as upstream leaves it; say so on stderr. `dropped`
        names the kind of mark lost ("double_bond", "atom"), recorded for the prediction's warnings,
        or is None when the mark is still read from what was carried (checked by the caller)."""
        log("abbreviation expansion: {}; handled as upstream MolScribe does".format(case))
        if dropped is not None:
            dropped_stereo.record(dropped)

    def has_directional_side(mol, bond, end_atom):
        return any(side.GetIdx() != bond.GetIdx() and side.GetBondDir() in flipped_end_dir
                   for side in mol.GetAtomWithIdx(end_atom).GetBonds())

    def expand_functional_group(mol, mappings, debug=False):
        get_smiles_from_symbol = chemistry.get_smiles_from_symbol
        convert_smiles_to_mol = chemistry.convert_smiles_to_mol
        bond_types = chemistry.BOND_TYPES
        rgroup_symbols = chemistry.RGROUP_SYMBOLS

        def _need_expand(mol, mappings):
            return any([len(Chem.GetAtomAlias(atom)) > 0 for atom in mol.GetAtoms()]) or len(mappings) > 0

        if not _need_expand(mol, mappings):
            return Chem.MolToSmiles(mol), mol

        mol_w = Chem.RWMol(mol)
        num_atoms = mol_w.GetNumAtoms()
        for atom in mol_w.GetAtoms():  # reset radical electrons
            atom.SetNumRadicalElectrons(0)
            # Which drawn atom each atom is, for the expanded molfile (see expanded_molfile).
            atom.SetIntProp(SOURCE_ATOM_PROP, atom.GetIdx())

        atoms_to_remove = []
        rebuild_directions = False
        # New double bonds whose E/Z label was not carried: the mark survives only if both ends
        # keep a directional single bond, checked once every bond is in place.
        unlabelled_double_bonds = []
        for i in range(num_atoms):
            atom = mol_w.GetAtomWithIdx(i)
            if atom.GetSymbol() != '*':
                continue
            symbol = Chem.GetAtomAlias(atom)
            isotope = atom.GetIsotope()
            if isotope > 0 and isotope in mappings:
                symbol = mappings[isotope]
            if not (isinstance(symbol, str) and len(symbol) > 0):
                continue
            # rgroups do not need to be expanded
            if symbol in rgroup_symbols:
                continue

            bonds = list(atom.GetBonds())
            sub_smiles = get_smiles_from_symbol(symbol, mol_w, atom, bonds)
            # create mol object for abbreviation/condensed formula from its SMILES
            mol_r = convert_smiles_to_mol(sub_smiles)
            if mol_r is None:
                atom.SetIsotope(0)
                continue

            # Read everything about the bonds to the abbreviation while they still exist.
            links = []
            for bond in bonds:
                neighbour = bond.GetOtherAtomIdx(i)
                order = bond.GetBondTypeAsDouble()
                if int(order) not in bond_types:
                    raise ExpansionError("bond {}-{} to abbreviation {!r} has order {}, which cannot be "
                                         "expanded".format(neighbour, i, symbol, order))
                if bond.GetBondDir() in (bond_dir.BEGINWEDGE, bond_dir.BEGINDASH) and bond.GetBeginAtomIdx() == i:
                    # The wedge marks stereo at the abbreviation, which the new group does not get.
                    upstream_fallback("wedge or hash bond {}-{} begins at abbreviation {!r}; the mark is not "
                                      "carried".format(i, neighbour, symbol), "atom")
                unlabelled = bond.GetStereo() in carried_stereo
                if unlabelled:
                    # Upstream adds the new double bond without a stereo label. Bond directions
                    # beside it are carried as for any bond, and RDKit may read E/Z from them.
                    upstream_fallback("double bond {}={} to abbreviation {!r} carries {}, which cannot be "
                                      "carried; the new double bond gets no E/Z label".format(
                                          neighbour, i, symbol, bond.GetStereo()))
                links.append({
                    "neighbour": neighbour,
                    "bondType": bond_types[int(order)],
                    "direction": carried_direction(bond.GetBondDir(), bond.GetBeginAtomIdx() == i),
                    "unlabelled": unlabelled,
                })
            neighbours = [link["neighbour"] for link in links]
            centres = {}
            for neighbour in neighbours:
                tag = mol_w.GetAtomWithIdx(neighbour).GetChiralTag()
                if tag in tetrahedral:
                    centres[neighbour] = (tag, neighbour_order(mol_w, neighbour))
                elif tag != chiral.CHI_UNSPECIFIED:
                    # Upstream leaves the tag untouched.
                    upstream_fallback("atom {} next to abbreviation {!r} has chirality {}, which cannot be "
                                      "carried; its tag is left as it was".format(neighbour, symbol, tag),
                                      "atom")
            # Stereo double bonds at the neighbours (not the bonds to the abbreviation): RDKit may
            # clear their stereo atoms when a bond next to them is removed, and any that name the
            # abbreviation atom must name the new attachment atom instead.
            double_bonds = []
            for neighbour in neighbours:
                for bond in mol_w.GetAtomWithIdx(neighbour).GetBonds():
                    if bond.GetOtherAtomIdx(neighbour) == i or bond.GetStereo() not in carried_stereo:
                        continue
                    stereo_atoms = list(bond.GetStereoAtoms())
                    if len(stereo_atoms) != 2:
                        # Seen when upstream's _verify_chirality re-adds a wedge to an atom of this
                        # double bond: RDKit clears the stereo atoms but keeps the label, and
                        # MolToSmiles then writes no E/Z. Leave the bond to upstream's handling.
                        upstream_fallback("double bond {}={} has {} without two stereo atoms; its E/Z is "
                                          "not carried".format(bond.GetBeginAtomIdx(), bond.GetEndAtomIdx(),
                                                               bond.GetStereo()),
                                          "double_bond")
                        continue
                    double_bonds.append((bond.GetBeginAtomIdx(), bond.GetEndAtomIdx(), bond.GetStereo(),
                                         stereo_atoms))

            # remove bonds connected to abbreviation/condensed formula
            for neighbour in neighbours:
                mol_w.RemoveBond(i, neighbour)

            # assume indices are concatenated after combining mol_w and mol_r
            attach = mol_w.GetNumAtoms()
            bonding_atoms_r = [attach]
            for atm in mol_r.GetAtoms():
                if atm.GetNumRadicalElectrons() and atm.GetIdx() > 0:
                    bonding_atoms_r.append(attach + atm.GetIdx())

            # combine main body and substituent into a single molecule object, then connect the
            # substituent's first atom to every former neighbour of the abbreviation
            mol_w = Chem.RWMol(Chem.CombineMols(mol_w, mol_r))
            # The group's first atom stands where the abbreviation's label was (expanded_molfile).
            mol_w.GetAtomWithIdx(attach).SetIntProp(REPLACED_ATOM_PROP, i)
            for link in links:
                mol_w.AddBond(link["neighbour"], attach, order=link["bondType"])
                if link["direction"] is not None:
                    mol_w.GetBondBetweenAtoms(link["neighbour"], attach).SetBondDir(link["direction"])
                if link["unlabelled"]:
                    # Atom indices, not the bond: mol_w is rebuilt for the next abbreviation.
                    unlabelled_double_bonds.append((link["neighbour"], attach))

            # Tetrahedral tags are relative to the order of the centre's bonds: compare the order
            # the tag was written for (abbreviation replaced by the attachment atom) with the
            # order now, and invert the tag on an odd permutation.
            for centre, (tag, before) in centres.items():
                expected = [attach if index == i else index for index in before]
                after = neighbour_order(mol_w, centre)
                if sorted(expected) != sorted(after):
                    upstream_fallback("neighbours of stereocentre {} changed unexpectedly; its tag is left "
                                      "as it was".format(centre), "atom")
                    continue
                odd = _permutation_is_odd(expected, after)
                mol_w.GetAtomWithIdx(centre).SetChiralTag(inverted_tag[tag] if odd else tag)

            for begin, end, stereo, stereo_atoms in double_bonds:
                bond = mol_w.GetBondBetweenAtoms(begin, end)
                if bond is None:
                    upstream_fallback("double bond {}={} disappeared during expansion".format(begin, end),
                                      "double_bond")
                    continue
                first, second = [attach if index == i else index for index in stereo_atoms]
                if (mol_w.GetBondBetweenAtoms(bond.GetBeginAtomIdx(), first) is None
                        or mol_w.GetBondBetweenAtoms(bond.GetEndAtomIdx(), second) is None):
                    upstream_fallback("stereo atoms of double bond {}={} are no longer its neighbours; its "
                                      "E/Z is left as RDKit left it".format(begin, end), "double_bond")
                    continue
                bond.SetStereoAtoms(first, second)
                bond.SetStereo(stereo)
                # RDKit writes double-bond stereo from the directions of the single bonds beside
                # it (the molecule is re-perceived once edited). If a side has none, for example
                # when the stereo atoms alone named the abbreviation, the directions are rebuilt
                # from the stereo atoms after expansion.
                for end_atom in (bond.GetBeginAtomIdx(), bond.GetEndAtomIdx()):
                    if not has_directional_side(mol_w, bond, end_atom):
                        rebuild_directions = True

            # reset radical electrons
            for neighbour in neighbours:
                mol_w.GetAtomWithIdx(neighbour).SetNumRadicalElectrons(0)
            for atm in bonding_atoms_r:
                mol_w.GetAtomWithIdx(atm).SetNumRadicalElectrons(0)
            atoms_to_remove.append(i)

        # Remove atoms at the end, otherwise the ids change; larger ids first. Each has no bonds
        # left, so removing it changes no neighbour order.
        atoms_to_remove.sort(reverse=True)
        for i in atoms_to_remove:
            mol_w.RemoveAtom(i)
        if rebuild_directions:
            # SetDoubleBondNeighborDirections crashes the process (segmentation fault, RDKit
            # 2023.9.6 and 2026.3.6) on a double bond labelled E/Z without stereo atoms, which
            # upstream's _verify_chirality can leave anywhere in the molecule. Hide those labels
            # from it and put them back afterwards, so those bonds stay exactly as upstream has them.
            unanchored = [(bond, bond.GetStereo()) for bond in mol_w.GetBonds()
                          if bond.GetStereo() != bond_stereo.STEREONONE and len(bond.GetStereoAtoms()) != 2]
            for bond, _ in unanchored:
                bond.SetStereo(bond_stereo.STEREONONE)
            Chem.SetDoubleBondNeighborDirections(mol_w)
            for bond, stereo in unanchored:
                bond.SetStereo(stereo)
        # An E/Z label not carried onto a new double bond is lost unless RDKit can still read the
        # geometry from directional bonds at both of its ends (MolToSmiles re-perceives it). The
        # removed atoms shifted the indices after them; a bond not found (its neighbour was itself
        # an abbreviation, expanded later) counts as lost.
        for begin, end in unlabelled_double_bonds:
            if begin in atoms_to_remove or end in atoms_to_remove:
                dropped_stereo.record("double_bond")
                continue
            begin -= sum(1 for removed in atoms_to_remove if removed < begin)
            end -= sum(1 for removed in atoms_to_remove if removed < end)
            bond = mol_w.GetBondBetweenAtoms(begin, end)
            if bond is None or not (has_directional_side(mol_w, bond, begin)
                                    and has_directional_side(mol_w, bond, end)):
                dropped_stereo.record("double_bond")
        smiles = Chem.MolToSmiles(mol_w)
        if atoms_to_remove and expanded_molecules.collecting:
            # At least one abbreviation became atoms: the molfile _convert_graph_to_smiles wrote
            # before this call still holds its '*'. Hand both molecules to the wrapper installed
            # around it (make_convert_graph_to_smiles), which writes the expanded molfile.
            expanded_molecules.record(Chem.Mol(mol), Chem.Mol(mol_w))
        for atom in mol_w.GetAtoms():
            atom.ClearProp(SOURCE_ATOM_PROP)
            atom.ClearProp(REPLACED_ATOM_PROP)
        return smiles, mol_w.GetMol()

    expand_functional_group.chemdraftPatched = True
    expand_functional_group.dropped_stereo = dropped_stereo
    expand_functional_group.expanded_molecules = expanded_molecules
    return expand_functional_group


def install_expansion_patch(chemistry):
    """Replace `chemistry._expand_functional_group` with the corrected copy, and wrap
    `chemistry._convert_graph_to_smiles` so a reading with an expanded abbreviation returns a molfile
    of the expanded molecule (make_convert_graph_to_smiles). Returns True when done.

    MolScribe's `_convert_graph_to_smiles` looks the expansion up as a module global at call time,
    `convert_graph_to_smiles` does the same with `_convert_graph_to_smiles`, and `predict_image`
    converts in-process, so assigning the module attributes is enough. A module without either
    function or the helpers (a different MolScribe) is left alone and logged. The installed
    expansion's `dropped_stereo` records the marks it could not carry (see recording_dropped_stereo).
    """
    missing = [name for name in ("_expand_functional_group", "_convert_graph_to_smiles") + EXPANSION_HELPERS
               if not hasattr(chemistry, name)]
    if missing:
        log("abbreviation expansion patch NOT applied: molscribe.chemistry has no {}".format(", ".join(missing)))
        return False
    if getattr(chemistry._expand_functional_group, "chemdraftPatched", False):
        return True
    expand = make_expand_functional_group(chemistry)
    label_names = set(getattr(chemistry, "RGROUP_SYMBOLS", ())) | set(getattr(chemistry, "ABBREVIATIONS", {}))
    chemistry._convert_graph_to_smiles = make_convert_graph_to_smiles(
        chemistry._convert_graph_to_smiles, expand.expanded_molecules, expand.dropped_stereo, label_names)
    chemistry._expand_functional_group = expand
    log("abbreviation expansion patch active: molscribe.chemistry._expand_functional_group replaced "
        "(bond orders read before removal; tetrahedral and E/Z stereo carried) and "
        "_convert_graph_to_smiles wrapped (an expanded reading returns an expanded molfile)")
    return True


# Cases for the corrected expansion, run without a model by --selftest (when molscribe.chemistry
# imports) and by packages/fixtures/ocsr/abbreviation_expansion_check.py. Each is
# (name, input SMILES with '*' or '[n*]' abbreviation atoms, aliases for the '*' atoms in order,
# isotope mappings, expected SMILES). The input is parsed without sanitizing, as MolScribe builds
# its molecules; expected and actual are compared as RDKit canonical isomeric SMILES.
EXPANSION_CASES = (
    ("ledger: tetrahedral, Me", "N[C@](F)(*)O", ("Me",), {}, "C[C@@](N)(O)F"),
    ("ledger: E double bond, Me", "F/C=C/*", ("Me",), {}, "C/C=C/F"),
    ("mirror: tetrahedral, Me", "N[C@@](F)(*)O", ("Me",), {}, "C[C@](N)(O)F"),
    ("mirror: Z double bond, Me", "F/C=C\\*", ("Me",), {}, "C/C=C\\F"),
    ("tetrahedral, * written first", "*[C@](N)(F)O", ("Me",), {}, "C[C@](N)(F)O"),
    ("tetrahedral, * written last", "N[C@](F)(O)*", ("Me",), {}, "N[C@](F)(O)C"),
    ("tetrahedral, * in a ring-closure order", "[C@]1(*)(N)CCO1", ("Me",), {}, "[C@]1(C)(N)CCO1"),
    ("tetrahedral, implicit H", "N[C@H](*)O", ("Me",), {}, "N[C@H](C)O"),
    ("double bond, * written first", "*/C=C/F", ("Me",), {}, "C/C=C/F"),
    ("double bond, * as branch", "F/C=C(/*)Cl", ("Me",), {}, "F/C=C(/C)Cl"),
    ("double bond, * on the far side", "*\\C(C)=C/F", ("Et",), {}, "CC\\C(C)=C/F"),
    ("stereocentre with two abbreviations", "N[C@](*)(*)O", ("Me", "Et"), {}, "N[C@](C)(CC)O"),
    ("stereocentre with two abbreviations, swapped", "N[C@](*)(*)O", ("Et", "Me"), {}, "N[C@](CC)(C)O"),
    ("Ph", "O=C*", ("Ph",), {}, "O=Cc1ccccc1"),
    ("CHO, (E)-cinnamaldehyde", "c1ccccc1/C=C/*", ("CHO",), {}, "O=C/C=C/c1ccccc1"),
    ("CHO, (Z)-cinnamaldehyde", "c1ccccc1/C=C\\*", ("CHO",), {}, "O=C\\C=C/c1ccccc1"),
    ("OMe", "c1ccccc1*", ("OMe",), {}, "COc1ccccc1"),
    ("Boc", "C1CCN(*)CC1", ("Boc",), {}, "CC(C)(C)OC(=O)N1CCCCC1"),
    ("CF3", "c1ccccc1*", ("CF3",), {}, "FC(F)(F)c1ccccc1"),
    ("CO2H", "CC*", ("CO2H",), {}, "CCC(=O)O"),
    ("NHBn (condensed formula)", "O=C(C)*", ("NHBn",), {}, "CC(=O)NCc1ccccc1"),
    ("CO2Me (condensed formula) at a stereocentre", "O[C@@H](c1ccccc1)*", ("CO2Me",), {},
     "O[C@@H](c1ccccc1)C(=O)OC"),
    ("isotope-mapped dummy", "N[C@](F)([50*])O", (), {50: "Me"}, "C[C@@](N)(O)F"),
    ("double bond to the abbreviation keeps order 2", "CC=*", ("CH2",), {}, "CC=C"),
    ("R group is not expanded", "N[C@](F)(*)O", ("R1",), {}, "N[C@](F)(*)O"),
    ("no abbreviation: unchanged", "N[C@](F)(Cl)O", (), {}, "N[C@](F)(Cl)O"),
    ("no abbreviation: E double bond unchanged", "F/C=C/Cl", (), {}, "F/C=C/Cl"),
)


# Double-bond stereo held only as stereo atoms and a STEREOE/Z label, with no bond directions: the
# input is sanitized (which records the stereo atoms) and then every bond direction is cleared.
STEREO_ATOM_CASES = (
    ("stereo atoms only: E, * is a stereo atom", "F/C=C/*", ("Me",), {}, "C/C=C/F"),
    ("stereo atoms only: Z, * is a stereo atom", "F/C=C\\*", ("Me",), {}, "C/C=C\\F"),
    ("stereo atoms only: * beside the stereo atom", "*/C(C)=C/F", ("Et",), {}, "CC/C(C)=C/F"),
    ("stereo atoms only: (E)-cinnamaldehyde, CHO", "c1ccccc1/C=C/*", ("CHO",), {}, "O=C/C=C/c1ccccc1"),
)


# Stereo that cannot be carried, read the way upstream reads it: the reading stays valid, that one
# mark is handled as upstream handles it, every other mark is carried, and one stderr line naming
# the case is logged. Each is (name, input SMILES, aliases, preparation, expected SMILES, words the
# one fallback line holds, or None for no fallback line, the kinds of dropped mark recorded for the
# prediction's warnings). A fallback line without a recorded kind means the mark is still read
# from what was carried (the E/Z on the bond to the group, from the bond directions beside it); a
# case outside this table must record nothing. Preparation None parses the input
# unsanitized; otherwise it is (bonds, clear directions): the input is sanitized (which records E/Z
# labels and stereo atoms), every bond direction is cleared if asked, and each bond (a, b) is
# removed and re-added as a plain single bond, as upstream's _verify_chirality does to every wedge
# at a stereocentre: RDKit then clears the stereo atoms of a double bond at either end but keeps its
# E/Z label. With directions cleared, the carried E/Z needs its directions rebuilt, which is where
# RDKit would crash on the label left without stereo atoms (see expand_functional_group).
FALLBACK_CASES = (
    ("E/Z label without stereo atoms beside Me: E/Z dropped, stereocentre kept",
     "*/C=C/C[C@H](F)O", ("Me",), (((2, 3),), False), "CC=CC[C@H](F)O", "without two stereo atoms",
     ("double_bond",)),
    ("E/Z label without stereo atoms beside Me, E/Z beside Et carried",
     "*/C=C/C/C=C/*", ("Me", "Et"), (((2, 3),), False), "CC=CC/C=C/CC", "without two stereo atoms",
     ("double_bond",)),
    ("E/Z label without stereo atoms beside Me, E/Z beside Et carried and its directions rebuilt",
     "*/C=C/C/C=C/*", ("Me", "Et"), (((2, 3),), True), "CC=CC/C=C/CC", "without two stereo atoms",
     ("double_bond",)),
    # Lost before expansion (upstream's _verify_chirality) and not next to an abbreviation: the
    # expansion neither logs nor records it.
    ("E/Z label without stereo atoms away from the abbreviation while directions are rebuilt",
     "F/C=C/C/C=C/*", ("Me",), (((2, 3),), True), "FC=CC/C=C/C", None, ()),
    ("E/Z label on the double bond to the abbreviation: label not carried, bond directions are",
     "F/C=*/Cl", ("CH",), ((), False), "F/C=C/Cl", "to abbreviation 'CH' carries", ()),
    ("E/Z label on the double bond to the abbreviation, no bond directions: E/Z dropped",
     "F/C=*/Cl", ("CH",), ((), True), "FC=CCl", "to abbreviation 'CH' carries", ("double_bond",)),
    ("square-planar tag next to Me: left as it was",
     "*[Pt@SP1](F)(Cl)Br", ("Me",), None, "[Pt@SP1](F)(Cl)(Br)C", "CHI_SQUAREPLANAR", ("atom",)),
)

FALLBACK_MARKER = "handled as upstream MolScribe does"


def run_expansion_cases(chemistry, report):
    """Run EXPANSION_CASES, STEREO_ATOM_CASES and FALLBACK_CASES against `chemistry._expand_functional_group`.

    `report(line)` receives one line per case. Returns the number of failed cases. The function
    must already be patched. A case also fails if the number of fallback lines it logs is not the
    one expected (none, except where a FALLBACK_CASES entry names one), or if the dropped-mark kinds
    it records for the prediction's warnings are not the ones expected (none, except where a
    FALLBACK_CASES entry names them). Unpatched (no `dropped_stereo`), recorded kinds read as none.
    """
    import contextlib
    import io

    from rdkit import Chem

    failures = 0
    expand = chemistry._expand_functional_group
    dropped_stereo = getattr(expand, "dropped_stereo", None) or DroppedStereoMarks()
    cases = ([case + ("unsanitized", None, ()) for case in EXPANSION_CASES]
             + [case + ("stereo atoms only", None, ()) for case in STEREO_ATOM_CASES]
             + [(name, smiles, aliases, {}, expected,
                 "unsanitized" if preparation is None else ("sanitized",) + preparation, fallback, dropped)
                for name, smiles, aliases, preparation, expected, fallback, dropped in FALLBACK_CASES])
    for name, smiles, aliases, mappings, expected, prepare, fallback, want_dropped in cases:
        try:
            if prepare == "stereo atoms only":
                mol = Chem.RWMol(Chem.MolFromSmiles(smiles))
                for bond in mol.GetBonds():
                    bond.SetBondDir(Chem.BondDir.NONE)
            elif prepare == "unsanitized":
                mol = Chem.RWMol(Chem.MolFromSmiles(smiles, sanitize=False))
            else:
                _, bonds, clear_directions = prepare
                mol = Chem.RWMol(Chem.MolFromSmiles(smiles))
                if clear_directions:
                    for bond in mol.GetBonds():
                        bond.SetBondDir(Chem.BondDir.NONE)
                for begin, end in bonds:
                    mol.RemoveBond(begin, end)
                    mol.AddBond(begin, end, Chem.BondType.SINGLE)
            dummies = [atom for atom in mol.GetAtoms() if atom.GetSymbol() == "*" and atom.GetIsotope() == 0]
            assert len(dummies) == len(aliases), "{} '*' atoms for {} aliases".format(len(dummies), len(aliases))
            for atom, alias in zip(dummies, aliases):
                Chem.SetAtomAlias(atom, alias)
            captured = io.StringIO()
            with contextlib.redirect_stderr(captured), dropped_stereo.collect() as dropped:
                got, _ = expand(mol, dict(mappings))
            fallback_lines = [line for line in captured.getvalue().splitlines() if FALLBACK_MARKER in line]
            got_key = Chem.CanonSmiles(got)
            want_key = Chem.CanonSmiles(expected)
            want_lines = 0 if fallback is None else 1
            ok = (got_key == want_key and len(fallback_lines) == want_lines
                  and all(fallback in line for line in fallback_lines)
                  and sorted(dropped) == sorted(want_dropped))
            if ok:
                detail = got_key + ("" if fallback is None else " (logged: {})".format(fallback))
                detail += "" if not dropped else " (warns: {})".format(", ".join(dropped))
            else:
                detail = ("{} (expected {}); fallback lines {!r}, expected {} holding {!r}; dropped marks "
                          "{!r}, expected {!r}").format(got_key, want_key, fallback_lines, want_lines, fallback,
                                                        dropped, list(want_dropped))
        except Exception as problem:  # noqa: BLE001 - a raising case is a failed case
            ok = False
            detail = "raised {!r}".format(problem)
        failures += 0 if ok else 1
        report("{}  {}: {} -> {}".format("PASS" if ok else "FAIL", name, smiles, detail))
    return failures


# ---------------------------------------------------------------------------------------------
# Self-test (no model)


def _selftest_canonicalize(smiles):
    """Stand-in for RDKit when it is not installed: text is its own key, 'INVALID' does not parse."""
    if not isinstance(smiles, str) or not smiles.strip() or smiles == "INVALID":
        return None
    return smiles.strip()


def _selftest_preprocessing(directory):
    from PIL import Image

    # A black line on a fully transparent background (gray + alpha), as Wikimedia ships drawings.
    la = Image.new("LA", (40, 20), (0, 0))
    for x in range(5, 35):
        la.putpixel((x, 10), (0, 255))
    la_path = os.path.join(directory, "transparent-la.png")
    la.save(la_path)
    flat = load_flattened(la_path)
    assert flat.mode == "RGB" and flat.size == (40, 20)
    assert flat.getpixel((0, 0)) == (255, 255, 255), "transparent background must become white"
    assert flat.getpixel((10, 10)) == (0, 0, 0), "opaque ink must stay black"

    # Half-transparent red over white blends toward white; RGBA input.
    rgba = Image.new("RGBA", (4, 4), (255, 0, 0, 128))
    rgba_path = os.path.join(directory, "half.png")
    rgba.save(rgba_path)
    red, green, blue = load_flattened(rgba_path).getpixel((1, 1))
    assert red == 255 and 120 <= green <= 135 and green == blue, (red, green, blue)

    # Palette image whose transparent index is black: it must come out white, not black.
    palette = Image.new("P", (4, 4), 0)
    palette.putpalette([0, 0, 0, 10, 20, 30] + [0] * (256 * 3 - 6))
    palette.putpixel((2, 2), 1)
    palette_path = os.path.join(directory, "palette.png")
    palette.save(palette_path, transparency=0)
    flat_palette = load_flattened(palette_path)
    assert flat_palette.getpixel((0, 0)) == (255, 255, 255)
    assert flat_palette.getpixel((2, 2)) == (10, 20, 30)

    # Opaque images pass through as RGB unchanged; 16-bit gray is scaled, not clipped.
    gray = Image.new("L", (3, 3), 77)
    gray_path = os.path.join(directory, "gray.png")
    gray.save(gray_path)
    assert load_flattened(gray_path).getpixel((1, 1)) == (77, 77, 77)
    deep = Image.new("I;16", (3, 3), 65535)
    deep_path = os.path.join(directory, "deep.png")
    deep.save(deep_path)
    assert load_flattened(deep_path).getpixel((1, 1)) == (255, 255, 255)

    # WebP reaches the sidecar undecoded (the app's Rust image decoder has no WebP support), so
    # Pillow must read it; transparency is flattened like any other format.
    webp = Image.new("RGBA", (6, 4), (0, 0, 0, 0))
    webp.putpixel((3, 2), (0, 0, 0, 255))
    webp_path = os.path.join(directory, "drawing.webp")
    webp.save(webp_path, "WEBP", lossless=True)
    flat_webp = load_flattened(webp_path)
    assert flat_webp.mode == "RGB" and flat_webp.size == (6, 4)
    assert flat_webp.getpixel((0, 0)) == (255, 255, 255)
    assert flat_webp.getpixel((3, 2)) == (0, 0, 0)

    garbage = os.path.join(directory, "garbage.png")
    with open(garbage, "wb") as handle:
        handle.write(b"not an image")
    try:
        load_flattened(garbage)
    except InvalidImage:
        pass
    else:
        raise AssertionError("an undecodable file must raise InvalidImage")

    # Scale selection: first pass, then the rest; never enlarge more than 2x; the original size
    # votes when any target is skipped.
    grid_rest = [760, 840, 880, 920, 960, 1040, 1080, 1120, 1160, 1240]
    assert CONSENSUS_LONG_SIDES_PX == (760, 800, 840, 880, 920, 960, 1000, 1040, 1080, 1120, 1160, 1200, 1240)
    assert consensus_long_sides(1920, 690) == ([800, 900, 1000, 1100, 1200], grid_rest)
    assert consensus_long_sides(690, 1920) == ([800, 900, 1000, 1100, 1200], grid_rest)
    assert consensus_long_sides(620, 200) == ([800, 900, 1000, 1100, 1200], grid_rest)  # 1240 is 2x
    assert consensus_long_sides(600, 200) == ([800, 900, 1000, 1100, 1200], [600] + grid_rest[:-1])
    assert consensus_long_sides(550, 100) == (
        [800, 900, 1000, 1100], [550, 760, 840, 880, 920, 960, 1040, 1080])
    assert consensus_long_sides(450, 100) == ([800, 900], [450, 760, 840, 880])
    assert consensus_long_sides(390, 100) == ([390], [760])
    assert consensus_long_sides(300, 100) == ([300], [])
    resized = resize_to_long_side(Image.new("RGB", (1920, 690), "white"), 800)
    assert resized.size == (800, 288), resized.size
    assert resize_to_long_side(resized, 800) is resized


def _selftest_voting():
    # Unanimous.
    assert vote(["A", "A", "A"], [0.5, 0.9, 0.2]) == (1, 3)
    # Majority wins even when the dissenting run is more confident (the 500 px brevetoxin case).
    assert vote(["B", "A", "A"], [0.95, 0.5, 0.7]) == (2, 2)
    # Plurality, not majority: the most frequent valid key wins.
    assert vote(["A", "B", "B", "C", "D"], [0.9, 0.2, 0.3, 0.9, 0.9]) == (2, 2)
    # All different: a tie on count goes to the most confident key.
    assert vote(["A", "B", "C"], [0.3, 0.8, 0.5]) == (1, 1)
    # Ties on count go to the higher MEAN confidence, not the single most confident run.
    assert vote(["A", "A", "B", "B"], [0.99, 0.1, 0.6, 0.6]) == (2, 2)
    # Invalid runs never win and never agree, however many and however confident.
    assert vote([None, None, None, "A"], [0.99, 0.99, 0.99, 0.1]) == (3, 1)
    assert vote([None, None, "A", "B", "B"], [0.9, 0.9, 0.1, 0.2, 0.3]) == (4, 2)
    try:
        vote([None, None, None], [0.2, 0.9, 0.5])
    except NoValidStructure as problem:
        assert str(problem) == ALL_RUNS_INVALID_MESSAGE
    else:
        raise AssertionError("all-invalid runs must raise NoValidStructure")
    # Missing confidence ranks below any real one; exact ties go to the earlier run.
    assert vote(["A", "A", "B"], [None, 0.1, 0.99]) == (1, 2)
    assert vote(["A", "A", "A"], [0.5, 0.5, 0.5]) == (0, 3)
    assert vote(["A", "B"], [0.5, 0.5]) == (0, 1)
    assert vote(["A"], [None]) == (0, 1)
    assert top_valid_count([None, "A", "B", "A", None]) == 2
    assert top_valid_count([None, None]) == 0


def _selftest_rdkit():
    """Checked only where RDKit is installed (the engine venv); the stub stands in elsewhere."""
    try:
        import rdkit  # noqa: F401
    except ImportError:
        return False
    assert rdkit_canonical_smiles("OC") == rdkit_canonical_smiles("CO") == "CO"
    assert rdkit_canonical_smiles("C[C@H](N)O") != rdkit_canonical_smiles("C[C@@H](N)O")
    assert rdkit_canonical_smiles("[C@]1([H])(C)CCO1") == rdkit_canonical_smiles("C[C@@H]1CCO1")
    assert rdkit_canonical_smiles("C1CC") is None
    assert rdkit_canonical_smiles("C(C)(C)(C)(C)C") is None  # pentavalent carbon does not parse
    assert rdkit_canonical_smiles("") is None
    _selftest_expanded_molfile()
    _selftest_coordinate_correction()
    return True


def _selftest_coordinate_correction():
    """The convert wrapper's anisotropy correction, with a stand-in for upstream that writes a real
    benzene molfile from the coordinates it is given (RDKit only)."""
    import math

    from rdkit import Chem

    regular = [[0.5 + 0.1 * math.cos(math.radians(60 * k)), 0.5 + 0.1 * math.sin(math.radians(60 * k))]
               for k in range(6)]
    stretched = [[x, 0.5 + (y - 0.5) * 1.8] for x, y in regular]  # y 1.8 times too long, as on the MacBook
    symbols = ["C"] * 6
    edges = [[0] * 6 for _ in range(6)]
    for k in range(6):
        edges[k][(k + 1) % 6] = edges[(k + 1) % 6][k] = 4
    calls = []

    def upstream(reading_for=None):
        def convert(coords, symbols, edges, image=None, debug=False):
            calls.append([list(point) for point in coords])
            mol = Chem.RWMol(Chem.MolFromSmiles("c1ccccc1"))
            conformer = Chem.Conformer(6)
            for index, (x, y) in enumerate(coords):
                conformer.SetAtomPosition(index, (x * 10, -y * 10, 0.0))
            mol.AddConformer(conformer)
            smiles = reading_for(coords) if reading_for else "c1ccccc1"
            return smiles, Chem.MolToMolBlock(mol), True
        return convert

    def lengths(molfile):
        mol = Chem.MolFromMolBlock(molfile)
        conformer = mol.GetConformer()
        return [(conformer.GetAtomPosition(bond.GetBeginAtomIdx()) - conformer.GetAtomPosition(bond.GetEndAtomIdx())).Length()
                for bond in mol.GetBonds()]

    # The search itself: a stretched ring is evened by about 1/1.8; a regular one, a ring of two bond
    # directions only and a drawing of fewer than three bonds are left alone.
    ring_bonds = [(k, (k + 1) % 6) for k in range(6)]
    factor, before, after = anisotropy_scale([tuple(point) for point in stretched], ring_bonds)
    assert abs(factor - 1 / 1.8) < 1e-3 and before > 0.15 and after < 1e-3, (factor, before, after)
    assert anisotropy_scale([tuple(point) for point in regular], ring_bonds) is None
    assert anisotropy_scale([(0, 0), (1, 0), (1, 3)], [(0, 1), (1, 2)]) is None
    square = [(0.0, 0.0), (1.0, 0.0), (1.0, 2.0), (0.0, 2.0)]  # evened at a factor of 1/2: in range
    assert abs(anisotropy_scale(square, [(0, 1), (1, 2), (2, 3), (3, 0)])[0] - 1 / 2) < 1e-3
    tall = [(0.0, 0.0), (1.0, 0.0), (1.0, 4.0), (0.0, 4.0)]  # would need 1/4, below the range
    assert anisotropy_scale(tall, [(0, 1), (1, 2), (2, 3), (3, 0)]) is None
    # A label's bonds are not measured: an R-group label drawn far out does not trigger a correction.
    is_label = label_predicate({"R"})
    assert is_label("[R]") and is_label("[Boc]") and not is_label("C") and not is_label("[NH+]")
    assert drawn_bonds(["C", "C", "[R]"], [[0, 1, 0], [1, 0, 1], [0, 1, 0]], is_label) == [(0, 1)]

    # Well proportioned: converted once, upstream's molfile returned as it is.
    plain = upstream()
    wrapped = make_convert_graph_to_smiles(plain, ExpandedMolecules())
    assert wrapped(regular, symbols, edges) == plain(regular, symbols, edges)
    calls.clear()
    wrapped(regular, symbols, edges)
    assert calls == [regular], calls
    # Stretched: converted as given and corrected; the corrected molfile, with even bonds, is returned.
    calls.clear()
    smiles, molfile, ok = wrapped(stretched, symbols, edges)
    assert ok and smiles == "c1ccccc1" and len(calls) == 2, calls
    spread = max(lengths(molfile)) / min(lengths(molfile))
    assert spread < 1.01 and Chem.MolToSmiles(Chem.MolFromMolBlock(molfile)) == "c1ccccc1", lengths(molfile)
    # With an image, the spread is measured as upstream scales it (x by width / height).
    class Image:
        shape = (100, 180, 3)  # 1.8 times wider than tall: x stretched to match, nothing to correct

    calls.clear()
    wrapped(stretched, symbols, edges, Image())
    assert len(calls) == 1, calls
    # A corrected drawing that reads as another SMILES is never used: upstream's reading is kept.
    disagreeing = make_convert_graph_to_smiles(
        upstream(lambda coords: "c1ccccc1" if coords == stretched else "C1CCCCC1"), ExpandedMolecules())
    real_log = globals()["log"]
    logged = []
    globals()["log"] = logged.append
    try:
        assert disagreeing(stretched, symbols, edges) == plain(stretched, symbols, edges)
    finally:
        globals()["log"] = real_log
    assert len(logged) == 1 and "not used" in logged[0], logged


def _selftest_expanded_molfile():
    """expanded_molfile and the _convert_graph_to_smiles wrapper on hand-built molecules (RDKit only)."""
    from rdkit import Chem, RDLogger

    RDLogger.DisableLog("rdApp.*")

    def drawn(smiles, points):
        molecule = Chem.RWMol(Chem.MolFromSmiles(smiles))
        conformer = Chem.Conformer(molecule.GetNumAtoms())
        for index, (x, y) in enumerate(points):
            conformer.SetAtomPosition(index, (x, y, 0.0))
        molecule.AddConformer(conformer)
        return molecule

    def tagged(smiles, sources, replaced):
        molecule = Chem.RWMol(Chem.MolFromSmiles(smiles))
        for index in sources:
            molecule.GetAtomWithIdx(index).SetIntProp(SOURCE_ATOM_PROP, index)
        for index, label in replaced.items():
            molecule.GetAtomWithIdx(index).SetIntProp(REPLACED_ATOM_PROP, label)
        return molecule

    def atom_lines(molfile):
        lines = molfile.splitlines()
        return [line[:34] for line in lines[4:4 + int(lines[3][:3])]]

    # (E)-1-fluoropropene drawn with a Me label: every atom keeps its drawn coordinates, E kept.
    zigzag = [(0.0, 0.0), (1.2, 0.7), (2.4, 0.0), (3.6, 0.7)]
    before = drawn("F/C=C/*", zigzag)
    molfile = expanded_molfile(before, tagged("F/C=C/C", range(3), {3: 3}), "C/C=C/F")
    assert "V2000" in molfile.splitlines()[3] and "*" not in molfile, molfile
    assert [line[:30] for line in atom_lines(molfile)] == [
        "{:10.4f}{:10.4f}{:10.4f}".format(x, y, 0.0) for x, y in zigzag], molfile
    assert Chem.MolToSmiles(Chem.MolFromMolBlock(molfile)) == "C/C=C/F"
    # A molfile that would read as another molecule is refused, never returned.
    for problem_before, smiles in ((before, "C/C=C\\F"), (Chem.RWMol(Chem.MolFromSmiles("F/C=C/*")), "C/C=C/F")):
        try:
            expanded_molfile(problem_before, tagged("F/C=C/C", range(3), {3: 3}), smiles)
        except MolfileError:
            pass
        else:
            raise AssertionError("expanded_molfile must refuse {}".format(smiles))
    def point(line):
        return float(line[0:10]), float(line[10:20])

    def near(p, q, tolerance=2e-3):
        return abs(p[0] - q[0]) <= tolerance and abs(p[1] - q[1]) <= tolerance

    # Anisole drawn with an OMe label beside ring atom 5 (bond length about 1.2): the ring stays, the O
    # stands one bond length from atom 5 towards the label, the methyl one bond length from the O.
    hexagon = [(1.2, 2.08), (0.0, 2.08), (-0.6, 1.04), (0.0, 0.0), (1.2, 0.0), (1.8, 1.04)]
    crowded = []
    molfile = expanded_molfile(drawn("c1ccccc1*", hexagon + [(3.0, 1.04)]), tagged("c1ccccc1OC", range(6), {6: 6}),
                               "COc1ccccc1", on_crowded=lambda: crowded.append(True))
    assert crowded == [], "anisole has room for its methyl"
    lines = atom_lines(molfile)
    assert [line[:30] for line in lines[:6]] == ["{:10.4f}{:10.4f}{:10.4f}".format(x, y, 0.0) for x, y in hexagon]
    assert lines[6][31:34].strip() == "O" and lines[7][31:34].strip() == "C", lines
    assert near(point(lines[6]), (3.0, 1.04)), lines[6]
    distance = _distance(point(lines[7]), point(lines[6]))
    assert 1.1 < distance < 1.3, distance
    # The OMe label drawn far out (3.6 from the ring, a long label's centre): the O still stands one
    # bond length from the ring, towards the label, not on it.
    molfile = expanded_molfile(drawn("c1ccccc1*", hexagon + [(5.4, 1.04)]), tagged("c1ccccc1OC", range(6), {6: 6}),
                               "COc1ccccc1", on_crowded=lambda: crowded.append(True))
    assert crowded == [] and near(point(atom_lines(molfile)[6]), (3.0, 1.04)), atom_lines(molfile)
    # The OMe label drawn at the ring's centre: the O lands there, and every place for the methyl one
    # bond from it crosses the ring, so the least crowded molfile is returned (still anisole) and
    # on_crowded is called once.
    molfile = expanded_molfile(drawn("c1ccccc1*", hexagon + [(0.6, 1.04)]), tagged("c1ccccc1OC", range(6), {6: 6}),
                               "COc1ccccc1", on_crowded=lambda: crowded.append(True))
    assert crowded == [True] and Chem.MolToSmiles(Chem.MolFromMolBlock(molfile)) == "COc1ccccc1", crowded
    assert [line[:30] for line in atom_lines(molfile)[:6]] == [
        "{:10.4f}{:10.4f}{:10.4f}".format(x, y, 0.0) for x, y in hexagon]
    # A one-atom group (Me) is checked too. Drawn at the ring's centre, the methyl lands there, a bond
    # length from every ring atom and about 0.87 from every ring bond: nothing within half a bond
    # length, so no warning.
    crowded.clear()
    expanded_molfile(drawn("c1ccccc1*", hexagon + [(0.6, 1.04)]), tagged("c1ccccc1C", range(6), {6: 6}),
                     "Cc1ccccc1", on_crowded=lambda: crowded.append(True))
    assert crowded == [], crowded
    # ... and one drawn almost on ring atom 4's bond: the methyl lands on it, and the warning is given.
    expanded_molfile(drawn("c1ccccc1*", hexagon + [(1.5, 0.3)]), tagged("c1ccccc1C", range(6), {6: 6}),
                     "Cc1ccccc1", on_crowded=lambda: crowded.append(True))
    assert crowded == [True], crowded
    # The checks themselves, at bond length 1: a new atom on a drawn one, a new bond crossing a drawn
    # one, a new bond too long; a clear placement has no problems.
    square = {0: (0.0, 0.0), 1: (1.0, 0.0), 2: (0.5, -0.5), 3: (0.5, 0.5)}
    assert placement_problems({0: (0.0, 0.0), 1: (1.0, 0.0), 2: (0.1, 0.0)}, [(0, 1), (1, 2)], {2}, 1.0)
    assert any("crosses" in problem for problem in placement_problems(square, [(0, 1), (2, 3)], {3}, 1.0))
    assert placement_problems({0: (0.0, 0.0), 1: (1.5, 0.0)}, [(0, 1)], {1}, 1.0)
    assert placement_problems({0: (0.0, 0.0), 1: (1.0, 0.0), 2: (1.5, 0.87)}, [(0, 1), (1, 2)], {2}, 1.0) == []

    # The wrapper: an expanded reading gets the expanded molfile; a reading with nothing expanded,
    # or a failed one, is returned untouched; a disagreeing molfile makes the reading invalid.
    recorder = ExpandedMolecules()
    recorder.record(before, before)  # outside a conversion: discarded

    def upstream(record):
        def convert(coords, symbols, edges, image=None, debug=False):
            if record:
                recorder.record(Chem.Mol(before), tagged("F/C=C/C", range(3), {3: 3}))
            reading = (coords, "upstream molfile")
            return reading + ((None,) if debug else ()) + (coords != "<invalid>",)
        return convert

    wrapped = make_convert_graph_to_smiles(upstream(True), recorder)
    assert wrapped.original is not None and wrapped.chemdraftPatched
    smiles, molfile, ok = wrapped("C/C=C/F", [], [])
    assert ok and smiles == "C/C=C/F" and Chem.MolToSmiles(Chem.MolFromMolBlock(molfile)) == "C/C=C/F"
    assert make_convert_graph_to_smiles(upstream(False), recorder)("CO", [], []) == ("CO", "upstream molfile", True)
    assert wrapped("<invalid>", [], []) == ("<invalid>", "upstream molfile", False)
    real_log = globals()["log"]
    logged = []
    globals()["log"] = logged.append
    try:
        assert wrapped("C/C=C\\F", [], []) == ("<invalid>", "", False)
        assert wrapped("C/C=C\\F", [], [], None, True) == ("<invalid>", "", None, False)
    finally:
        globals()["log"] = real_log
    assert len(logged) == 2 and all("no molfile agrees" in line for line in logged), logged


def _selftest_patch_guard():
    """A MolScribe without the upstream function or its helpers is left alone (no RDKit needed)."""
    import types

    different = types.ModuleType("molscribe.chemistry")
    assert install_expansion_patch(different) is False
    assert not hasattr(different, "_expand_functional_group")
    helpers_missing = types.ModuleType("molscribe.chemistry")
    original = helpers_missing._expand_functional_group = lambda mol, mappings, debug=False: None
    assert install_expansion_patch(helpers_missing) is False
    assert helpers_missing._expand_functional_group is original
    # Without _convert_graph_to_smiles the expanded molfile could not be returned: patch nothing.
    for name in EXPANSION_HELPERS:
        setattr(helpers_missing, name, object())
    assert install_expansion_patch(helpers_missing) is False
    assert helpers_missing._expand_functional_group is original
    assert _permutation_is_odd([1, 2, 3, 4], [1, 2, 3, 4]) is False
    assert _permutation_is_odd([1, 2, 3, 4], [2, 1, 3, 4]) is True
    assert _permutation_is_odd([1, 2, 3, 4], [2, 3, 4, 1]) is True  # a 4-cycle is odd
    assert _permutation_is_odd([1, 2, 3], [2, 3, 1]) is False  # a 3-cycle is even


def _selftest_expansion():
    """The corrected abbreviation expansion, where molscribe.chemistry imports (the engine venv).

    Elsewhere the cases are skipped with a note; packages/fixtures/ocsr/abbreviation_expansion_check.py
    runs the same cases against a MolScribe source tree without torch.
    """
    try:
        import molscribe.chemistry as chemistry
    except Exception as problem:  # noqa: BLE001 - absent, or present without torch: skip, do not fail
        log("selftest: abbreviation expansion cases skipped: molscribe.chemistry does not import "
            "here ({}); run packages/fixtures/ocsr/abbreviation_expansion_check.py".format(
                type(problem).__name__))
        return False
    from rdkit import RDLogger

    RDLogger.DisableLog("rdApp.*")
    assert install_expansion_patch(chemistry), "the expansion patch must install on the pinned MolScribe"
    failures = run_expansion_cases(chemistry, lambda line: log("selftest: expansion " + line))
    assert failures == 0, "{} abbreviation expansion case(s) failed".format(failures)
    return True


def _selftest_warning(kind):
    code, message = DROPPED_STEREO_WARNINGS[kind]
    return {"code": code, "message": message}


def _selftest_dropped_stereo():
    """The per-prediction record of dropped stereo marks and its mapping (no RDKit needed)."""
    marks = DroppedStereoMarks()
    marks.record("atom")  # outside any prediction: discarded
    with marks.collect() as first:
        marks.record("double_bond")
        marks.record("double_bond")
    with marks.collect() as second:
        pass
    assert first == ["double_bond"] and second == [], (first, second)
    try:
        marks.record("bond_order")
    except ValueError:
        pass
    else:
        raise AssertionError("an unknown kind must be refused")

    def predict(image):
        for kind in image:
            marks.record(kind)
        return {"smiles": "C"}

    wrapped = recording_dropped_stereo(predict, marks)
    assert wrapped(()) == {"smiles": "C"}
    assert wrapped(("atom", "double_bond"))[DROPPED_STEREO_KEY] == ["atom", "double_bond"]
    assert wrapped(()) == {"smiles": "C"}  # nothing carried over from the previous prediction
    # One warning per kind, in a fixed order, whatever order and repeats were recorded.
    warnings = map_warnings({DROPPED_STEREO_KEY: [LAYOUT_CROWDED_KIND, "atom", "double_bond", "atom"]})
    assert warnings == [_selftest_warning("double_bond"), _selftest_warning("atom"),
                        _selftest_warning(LAYOUT_CROWDED_KIND)], warnings
    # Each kind has its own code: the review keeps only the first warning with a given code.
    assert len({warning["code"] for warning in warnings}) == len(DROPPED_STEREO_WARNINGS), warnings
    assert [warning["code"] for warning in warnings] == ["ez_dropped_at_abbreviation",
                                                         "atom_stereo_dropped_at_abbreviation",
                                                         "abbreviation_layout_crowded"], warnings
    assert len(warnings) <= MAX_RESULT_WARNINGS
    assert map_warnings({}) == [] and map_warnings({DROPPED_STEREO_KEY: []}) == []
    # Expanded labels: one abbreviation_expanded warning first, naming them plainly, without repeats,
    # at most EXPANDED_WARNING_MAX_LABELS named.
    warnings = map_warnings({EXPANDED_LABELS_KEY: ["MeO", "CHO", "MeO"], DROPPED_STEREO_KEY: ["atom"]})
    assert warnings == [
        {"code": "abbreviation_expanded",
         "message": "Abbreviations expanded into atoms: MeO, CHO. Check they were read correctly."},
        _selftest_warning("atom")], warnings
    assert map_warnings({EXPANDED_LABELS_KEY: ["Boc"]}) == [
        {"code": "abbreviation_expanded", "message": "Abbreviation expanded into atoms: Boc. Check it was read correctly."}]
    many = expanded_warning_message(["L{}".format(k) for k in range(9)] + ["a\nvery\tlong label text here"])
    assert many == ("Abbreviations expanded into atoms: L0, L1, L2, L3, L4, L5 and 4 more. "
                    "Check they were read correctly."), many
    assert plain_label("a\nvery\tlong label text here") == "averylong label\u2026"
    assert expanded_warning_message(["", "\n"]) is None and map_warnings({EXPANDED_LABELS_KEY: [""]}) == []
    # Labels are collected per prediction like the marks, and an inner collection is replayed outside.
    with marks.collect() as outer:
        with marks.collect() as inner:
            marks.record("atom")
            marks.record_expanded(["OMe", "OMe", "Ph"])
        assert outer == [] and outer.labels == []
        marks.replay(inner)
    assert outer == ["atom"] and outer.labels == ["OMe", "Ph"], (outer, outer.labels)

    def predict_expanding(image):
        marks.record_expanded(image)
        return {"smiles": "C"}

    labelled = recording_dropped_stereo(predict_expanding, marks)
    assert labelled(["MeO"]) == {"smiles": "C", EXPANDED_LABELS_KEY: ["MeO"]}
    assert labelled([]) == {"smiles": "C"}


def _selftest_progress_lines(captured):
    """Progress lines: one per reading, numbered from 1, each before its request's final line.

    `captured` is every line the self-test's requests emitted, in order.
    """
    by_request = {}
    finished = set()
    for message in captured:
        request_id = message.get("id")
        if message.get("type") == "progress":
            assert request_id not in finished, "progress after the final line of " + str(request_id)
            assert message["stage"] == "reading", message
            assert set(message) == {"id", "type", "stage", "run", "runsPlanned"}, message
            by_request.setdefault(request_id, []).append((message["run"], message["runsPlanned"]))
        else:
            finished.add(request_id)
    first, every = 5, 15
    # r1 stops after the first pass; r2 widens to the full vote after reading 5 of 5.
    assert by_request["r1"] == [(run, first) for run in range(1, first + 1)], by_request["r1"]
    assert by_request["r2"] == ([(run, first) for run in range(1, first + 1)]
                                + [(run, every) for run in range(first + 1, every + 1)]), by_request["r2"]
    # Every run is announced, including the ones that raise (r5) or do not parse (r3, r4).
    for request_id in ("r3", "r4", "r5"):
        assert [run for run, _ in by_request[request_id]] == list(range(1, every + 1)), request_id
    # A request refused before any reading (bad path, undecodable image) sends no progress at all.
    for request_id in ("r6", "r7", None):
        assert request_id not in by_request, request_id
    assert [run for run, _ in by_request["r8"]] == list(range(1, first + 1))


def selftest():
    """Drive preprocessing, voting and the protocol with a fake model; prints one line per response."""
    from PIL import Image

    size_answers = {}
    default_answer = ["CO", 0.93]
    predicted_sizes = []
    dropped_stereo = DroppedStereoMarks()

    def fake_predict(image):
        long_side = max(image.size)
        predicted_sizes.append(long_side)
        assert image.mode == "RGB"
        answer = size_answers.get(long_side, default_answer)
        if answer == "boom":
            raise RuntimeError("model exploded")
        smiles, confidence = answer[:2]
        # As the patched expansion would while this size's prediction is made.
        for kind in answer[2:]:
            dropped_stereo.record(kind)
        return {
            "smiles": smiles,
            "molfile": "fixture-{}".format(long_side),
            "confidence": confidence,
            "atoms": [
                {"atom_symbol": "C", "x": 0.25, "y": 0.75, "confidence": 0.99},
                {"atom_symbol": "O", "x": 0.5, "y": 0.5},
            ],
            "bonds": [{"bond_type": "single", "endpoint_atoms": (0, 1), "confidence": 0.98}],
        }

    def recognize(path, on_progress):
        return recognize_consensus(recording_dropped_stereo(fake_predict, dropped_stereo),
                                   _selftest_canonicalize, path, on_progress)

    def ask(request_id, path, answers, default=("CO", 0.93)):
        size_answers.clear()
        size_answers.update(answers)
        default_answer[:] = default
        del predicted_sizes[:]
        serve(recognize, io.StringIO(json.dumps(
            {"id": request_id, "type": "recognize", "imagePath": path}) + "\n"))
        return list(predicted_sizes)

    first = list(FIRST_PASS_LONG_SIDES_PX)
    every = sorted(FIRST_PASS_LONG_SIDES_PX + tuple(size for size in CONSENSUS_LONG_SIDES_PX
                                                    if size not in FIRST_PASS_LONG_SIDES_PX))
    assert len(every) == 15

    captured = []
    global emit
    real_emit = emit
    emit = captured.append
    try:
        with tempfile.TemporaryDirectory() as directory:
            _selftest_preprocessing(directory)
            _selftest_voting()
            rdkit_checked = _selftest_rdkit()
            _selftest_patch_guard()
            _selftest_dropped_stereo()
            expansion_checked = _selftest_expansion()

            good = os.path.join(directory, "good.png")
            Image.new("LA", (1920, 690), (0, 0)).save(good)
            garbage = os.path.join(directory, "garbage.png")
            with open(garbage, "wb") as handle:
                handle.write(b"fixture")

            # r1 adaptive stop: 4 of the 5 first-pass sizes agree, so the other ten never run, and
            # the more confident outlier's molfile is not returned.
            ran = ask("r1", good, {800: ("CO", 0.6), 900: ("OC=O", 0.99), 1000: ("CO", 0.7),
                                   1100: ("CO", 0.65), 1200: ("CO", 0.5)})
            assert sorted(ran) == first, ran

            # r2 no early stop (3 of 5 agree): every size runs, and the winner counts over all 15.
            ran = ask("r2", good, {800: ("CO", 0.6), 900: ("OC=O", 0.99), 1000: ("CO", 0.7),
                                   1100: ("OC=O", 0.65), 1200: ("CO", 0.5)})
            assert sorted(ran) == every, ran

            # r3 invalid never wins: 10 unparsable runs, even very confident ones, lose to 3 valid.
            answers = {size: ("INVALID", 0.99) for size in every}
            answers.update({760: ("CCO", 0.2), 1000: ("CCO", 0.3), 1240: ("CCO", 0.1),
                            840: "boom", 1160: ("OCC=O", 0.4)})
            ran = ask("r3", good, answers)
            assert sorted(ran) == every, ran

            # r4 every run unparsable (one raised): a failed result with the plain message.
            answers = {size: ("INVALID", 0.9) for size in every}
            answers[900] = "boom"
            ask("r4", good, answers)

            # r5 every run raised: the model error is reported.
            ask("r5", good, {size: "boom" for size in every})

            # r9 dropped stereo marks: the returned prediction (1000 px, the most confident CO) had
            # an E/Z mark dropped; marks dropped while other sizes were read, one of them agreeing
            # (1100) and one losing (900), must not reach the result.
            ran = ask("r9", good, {800: ("CO", 0.6), 900: ("OC=O", 0.99, "atom"),
                                   1000: ("CO", 0.7, "double_bond"), 1100: ("CO", 0.65, "atom"),
                                   1200: ("CO", 0.5)})
            assert sorted(ran) == first, ran
            # r10 the same image, nothing dropped: no warnings left over from r9.
            ask("r10", good, {})
            # r11 both kinds dropped in the returned prediction (800 px, the most confident CO):
            # two warnings with distinct codes, E/Z first.
            ran = ask("r11", good, {800: ("CO", 0.99, "atom", "double_bond")})
            assert sorted(ran) == first, ran

            size_answers.clear()
            default_answer[:] = ["CO", 0.93]
            lines = [
                "not json",
                json.dumps({"id": "r6", "type": "recognize", "imagePath": "relative.png"}),
                json.dumps({"id": "r7", "type": "recognize", "imagePath": garbage}),
                json.dumps({"id": "r8", "type": "recognize", "imagePath": good}),
                json.dumps({"type": "shutdown"}),
                json.dumps({"id": "never", "type": "recognize", "imagePath": good}),
            ]
            status = serve(recognize, io.StringIO("\n".join(lines) + "\n"))
    finally:
        emit = real_emit

    assert status == 0
    _selftest_progress_lines(captured)
    progress_lines = [message for message in captured if message.get("type") == "progress"]
    captured = [message for message in captured if message.get("type") != "progress"]
    warned = [message for message in captured if message.get("id") == "r9"]
    assert len(warned) == 1 and warned[0]["type"] == "result", warned
    assert warned[0]["molfile"] == "fixture-1000" and warned[0]["agreement"]["agreeing"] == 4, warned
    assert warned[0]["warnings"] == [
        _selftest_warning("double_bond")], warned
    clean = [message for message in captured if message.get("id") == "r10"]
    assert len(clean) == 1 and clean[0]["type"] == "result" and "warnings" not in clean[0], clean
    both = [message for message in captured if message.get("id") == "r11"]
    assert len(both) == 1 and both[0]["type"] == "result" and both[0]["molfile"] == "fixture-800", both
    assert both[0]["warnings"] == [_selftest_warning("double_bond"), _selftest_warning("atom")], both
    warned += both
    plain = [message for message in captured if message.get("id") not in ("r9", "r11")]
    assert all("warnings" not in message for message in plain), plain
    captured = [message for message in captured if message.get("id") not in ("r9", "r10", "r11")]
    assert len(captured) == 9, captured  # nothing after shutdown
    stopped = captured[0]
    assert stopped["type"] == "result" and stopped["id"] == "r1", stopped
    assert stopped["smiles"] == "CO" and stopped["molfile"] == "fixture-1000"
    assert stopped["confidence"] == 0.7
    assert stopped["agreement"] == {"runs": 5, "agreeing": 4, "invalidRuns": 0, "scalesPx": first}
    assert stopped["atoms"][0] == {"index": 0, "symbol": "C", "x": 0.25, "y": 0.75, "confidence": 0.99}
    assert stopped["atoms"][1]["confidence"] is None  # absent stays absent
    assert stopped["bonds"] == [{"begin": 0, "end": 1, "bondType": "single", "confidence": 0.98}]
    full = captured[1]
    assert full["type"] == "result" and full["smiles"] == "CO", full
    # 3 CO in the first pass plus the ten default (CO) sizes; the two OC=O runs dissent.
    assert full["agreement"] == {"runs": 15, "agreeing": 13, "invalidRuns": 0, "scalesPx": every}
    assert full["confidence"] == 0.93 and full["molfile"] == "fixture-760"
    invalid_lost = captured[2]
    assert invalid_lost["type"] == "result" and invalid_lost["smiles"] == "CCO", invalid_lost
    assert invalid_lost["molfile"] == "fixture-1000" and invalid_lost["confidence"] == 0.3
    assert invalid_lost["agreement"] == {"runs": 15, "agreeing": 3, "invalidRuns": 11, "scalesPx": every}
    all_invalid = captured[3]
    assert all_invalid == {"id": "r4", "type": "error", "code": "recognition_failed",
                           "message": ALL_RUNS_INVALID_MESSAGE}, all_invalid
    assert captured[4]["type"] == "error" and captured[4]["code"] == "recognition_failed", captured[4]
    assert captured[4]["message"] == "model exploded"
    assert captured[5]["type"] == "error" and captured[5]["id"] is None
    assert captured[6]["code"] == "invalid_image" and captured[6]["id"] == "r6"
    assert captured[7]["code"] == "invalid_image" and captured[7]["id"] == "r7"
    unanimous = captured[8]
    assert unanimous["id"] == "r8" and unanimous["agreement"]["agreeing"] == 5
    assert unanimous["agreement"]["runs"] == 5 and unanimous["agreement"]["invalidRuns"] == 0
    assert unanimous["confidence"] == 0.93 and unanimous["molfile"] == "fixture-800"
    for message in progress_lines + captured + warned + clean:
        line = json.dumps(message, separators=(",", ":"), ensure_ascii=False)
        assert "\n" not in line and json.loads(line) == message
        emit(message)
    emit({"type": "selftest", "protocol": PROTOCOL_VERSION, "rdkitChecked": rdkit_checked,
          "abbreviationExpansionChecked": expansion_checked, "ok": True})
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkpoint")
    parser.add_argument("--selftest", action="store_true")
    args = parser.parse_args()
    if args.selftest:
        return selftest()

    claim_stdout()
    if not args.checkpoint:
        emit({"type": "fatal", "code": "model_load_failed", "message": "--checkpoint is required"})
        return 2
    try:
        import importlib.metadata

        import numpy
        import PIL  # noqa: F401 - fail at load, not at the first request
        import torch
        from molscribe import MolScribe
        import molscribe.chemistry

        # Upstream's abbreviation expansion reads removed bonds and drops stereo; see
        # make_expand_functional_group. Patched only when the function exists, and logged.
        install_expansion_patch(molscribe.chemistry)
        # The marks the patched expansion could not carry, collected per prediction (an unpatched
        # module records nothing).
        dropped_stereo = (getattr(molscribe.chemistry._expand_functional_group, "dropped_stereo", None)
                          or DroppedStereoMarks())
        from rdkit import RDLogger

        RDLogger.DisableLog("rdApp.*")  # an unparsable candidate is an expected vote, not log noise
        model = MolScribe(args.checkpoint, device=torch.device("cpu"))
        try:
            molscribe_version = importlib.metadata.version("MolScribe")
        except importlib.metadata.PackageNotFoundError:
            molscribe_version = "unknown"
    except Exception as problem:  # noqa: BLE001 - reported to the host, then exit non-zero
        log("model load failed: {!r}".format(problem))
        emit({"type": "fatal", "code": "model_load_failed", "message": str(problem) or type(problem).__name__})
        return 1

    def predict_once(image):
        # MolScribe's predict_image takes an RGB array, exactly what predict_image_file produces
        # after cv2.imread + BGR->RGB; handing it the flattened image skips the lossy OpenCV read.
        return model.predict_image(numpy.asarray(image), return_atoms_bonds=True, return_confidence=True)

    # Each size's prediction carries only the marks dropped while that prediction was made, so the
    # result's warnings belong to the prediction the vote returns.
    predict = recording_dropped_stereo(predict_once, dropped_stereo)

    def recognize(path, on_progress):
        return recognize_consensus(predict, rdkit_canonical_smiles, path, on_progress)

    emit({
        "type": "ready",
        "protocol": PROTOCOL_VERSION,
        "molscribeVersion": molscribe_version,
        "torchVersion": str(torch.__version__),
    })
    return serve(recognize, sys.stdin)


if __name__ == "__main__":
    sys.exit(main())
