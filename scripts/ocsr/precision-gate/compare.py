#!/usr/bin/env python3
"""Compare two precision-gate JSONL runs."""

import argparse
import json
from pathlib import Path
import sys

# Isolated Python omits the script directory from sys.path.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from run_sidecar import read_rows


def load(path):
    rows = list(read_rows(path))
    indexed = {row["id"]: row for row in rows}
    if len(indexed) != len(rows):
        raise ValueError(f"{path}: duplicate ids")
    return indexed


def clean(value):
    if isinstance(value, list):
        return [clean(item) for item in value]
    if isinstance(value, dict):
        def keep(key):
            name = key.lower().replace("_", "")
            return not ("time" in name or "elapsed" in name or name.endswith("path")
                        or name in ("seconds", "duration", "durationms"))
        return {key: clean(item) for key, item in value.items() if keep(key)}
    return value


def answer(response):
    return response.get("canonicalSmiles", response.get("canonical_smiles", response.get("smiles")))


def compare(manifest, ref, cand, chem=None):
    def canonical(smiles):
        if chem is None or not isinstance(smiles, str) or not smiles.strip():
            return None
        try:
            mol = chem.MolFromSmiles(smiles)
            return chem.MolToSmiles(mol, isomericSmiles=True) if mol is not None else None
        except Exception:
            return None

    def fresh():
        return dict(N=0, identical=0, answer_changed=0, raw_answer_changed=0,
                    confidence_changed=0, vote_changed=0, errors_either=0,
                    errors_ref=0, errors_cand=0, exact_right_ref=0, exact_right_cand=0,
                    truth_unscorable=0, canonical_unavailable=0,
                    comparable=0, gained=0, lost=0)

    groups = {"overall": fresh()}
    changed = []
    for item_id in ref:
        left, right = ref[item_id]["response"], cand[item_id]["response"]
        a, b = answer(left), answer(right)
        left_error, right_error = left.get("type") != "result", right.get("type") != "result"
        both_results = not left_error and not right_error
        ca, cb = canonical(a), canonical(b)
        raw_diff = both_results and a != b
        # Failed canonicalization must not make two invalid answers appear equal.
        canonical_missing = both_results and chem is not None and (ca is None or cb is None)
        answer_diff = both_results and ((ca != cb) if chem is not None and not canonical_missing else a != b)
        confidence_diff = both_results and any(left.get(k) != right.get(k) for k in ("confidence", "tier", "warnings"))
        vote_diff = both_results and any(left.get(k) != right.get(k) for k in ("agreement", "runs"))
        identical = clean(left) == clean(right)
        keys = ["overall"]
        for field in ("variant", "source"):
            if field in manifest[item_id] and manifest[item_id][field] is not None:
                keys.append(f"{field}={manifest[item_id][field]}")
        truth = canonical(manifest[item_id].get("truth"))
        for key in keys:
            counts = groups.setdefault(key, fresh())
            counts["N"] += 1
            counts["identical"] += identical
            counts["answer_changed"] += answer_diff
            counts["raw_answer_changed"] += raw_diff
            counts["confidence_changed"] += confidence_diff
            counts["vote_changed"] += vote_diff
            counts["errors_either"] += left_error or right_error
            counts["errors_ref"] += left_error
            counts["errors_cand"] += right_error
            counts["canonical_unavailable"] += canonical_missing
            # Both sides answered (a result each), so their answers can be compared.
            counts["comparable"] += both_results
            if chem is not None:
                right_ref = truth is not None and ca == truth and not left_error
                right_cand = truth is not None and cb == truth and not right_error
                counts["truth_unscorable"] += truth is None
                counts["exact_right_ref"] += right_ref
                counts["exact_right_cand"] += right_cand
                # An error or a wrong answer is not right; only scorable truth counts.
                counts["gained"] += right_cand and not right_ref
                counts["lost"] += right_ref and not right_cand
        if not identical:
            changed.append({"id": item_id, "ref": a, "cand": b})
    return {"comparison": "RDKit canonical SMILES (raw fallback if unparsable)" if chem else "sidecar SMILES text (RDKit unavailable)",
            "rdkit_available": chem is not None, "groups": groups, "changed": changed}


def display(report):
    print("Answer comparison:", report["comparison"])
    for group, counts in report["groups"].items():
        print(f"\n{group}: N={counts['N']}")
        print(f"  identical={counts['identical']}  answer changed={counts['answer_changed']}  raw answer changed={counts['raw_answer_changed']}")
        print(f"  confidence/tier/warnings changed={counts['confidence_changed']}  agreement/runs changed={counts['vote_changed']}")
        print(f"  errors either={counts['errors_either']}  ref={counts['errors_ref']}  cand={counts['errors_cand']}")
        print(f"  comparable pairs (both answered)={counts['comparable']}")
        if report["rdkit_available"]:
            print(f"  exact right vs truth: ref={counts['exact_right_ref']}  cand={counts['exact_right_cand']}  unscorable truth={counts['truth_unscorable']}")
            print(f"  answers gained (cand right, ref not)={counts['gained']}  answers lost (ref right, cand not)={counts['lost']}")
            print(f"  canonical comparison unavailable (raw fallback)={counts['canonical_unavailable']}")
        else:
            print("  exact right vs truth, answers gained and lost: skipped (RDKit unavailable)")
    print("\nChanged ids (whole response excluding timing and paths):")
    for row in report["changed"]:
        def short(value):
            text = str(value) if value is not None else "<no answer>"
            return text if len(text) <= 120 else text[:117] + "..."
        print(f"  {row['id']}: ref={short(row['ref'])}  cand={short(row['cand'])}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("manifest", "ref", "cand"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--json-out", type=Path)
    args = parser.parse_args()
    try:
        manifest, ref, cand = load(args.manifest), load(args.ref), load(args.cand)
        if ref.keys() != cand.keys():
            raise ValueError(f"id sets differ: ref only={sorted(ref.keys() - cand.keys())}; cand only={sorted(cand.keys() - ref.keys())}")
        if ref.keys() - manifest.keys():
            raise ValueError(f"ids missing from manifest: {sorted(ref.keys() - manifest.keys())}")
        for label, rows in (("ref", ref), ("cand", cand)):
            for item_id, row in rows.items():
                response = row.get("response")
                if not isinstance(response, dict) or response.get("type") not in ("result", "error") or response.get("id") != item_id:
                    raise ValueError(f"{label} {item_id}: invalid response")
                if response["type"] == "result" and not isinstance(answer(response), str):
                    raise ValueError(f"{label} {item_id}: result has no SMILES")
        try:
            from rdkit import Chem
        except ImportError:
            Chem = None
        report = compare(manifest, ref, cand, Chem)
        display(report)
        if args.json_out:
            args.json_out.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    except (OSError, ValueError) as error:
        print(f"compare: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
