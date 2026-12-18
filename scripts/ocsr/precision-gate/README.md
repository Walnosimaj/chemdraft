# OCSR precision gate

This measures whether an original checkpoint and a converted checkpoint give the same results on the same images. It drives the shipped sidecar because image preprocessing and the multi-size vote are part of the answer. The sidecar normally tries five sizes first and widens the vote when they disagree. This is a measurement, not a guarantee for images outside the manifest.

The manifest is JSON Lines: each row has a unique string `id`, an `image` path relative to the manifest, and a `truth` SMILES. Optional `variant` and `source` fields produce separate breakdowns. Keep both checkpoints, the manifest, and results in the worktree. From the repository root on a Mac, replace the paths below with your installed engine and checkpoint paths:

```sh
ENGINE="$HOME/Library/Application Support/<ChemDraft bundle id>/ocsr-engine"
PYTHON="$ENGINE/venv/bin/python"
SIDECAR="apps/desktop/src-tauri/resources/ocsr/molscribe_sidecar.py"
python3 scripts/ocsr/precision-gate/run_sidecar.py --python "$PYTHON" --sidecar "$SIDECAR" --checkpoint ./original.pth --manifest ./manifest.jsonl --out ./ref.jsonl
python3 scripts/ocsr/precision-gate/run_sidecar.py --python "$PYTHON" --sidecar "$SIDECAR" --checkpoint ./converted.pth --manifest ./manifest.jsonl --out ./cand.jsonl
"$PYTHON" scripts/ocsr/precision-gate/compare.py --manifest ./manifest.jsonl --ref ./ref.jsonl --cand ./cand.jsonl --json-out ./comparison.json
```

Use `--ids ids.txt` on both runs to select ids in file order, `--limit N` to limit new images, and `--resume` to append only ids missing from an existing output. Each completed image is flushed immediately. A crash is recorded as an error and the next image starts a fresh sidecar; resuming skips that error too. To retry it, make a new output or remove its row deliberately. The sidecar's log goes to stderr.

The comparison refuses mismatched run id sets. Identical compares the entire response except timing and path fields. Answer changes compare RDKit canonical SMILES when RDKit is available, with raw text as a fallback for unparseable answers; raw answer changes are also counted. The sidecar returns the selected run's SMILES, while its canonical vote keys are internal. Confidence/tier/warnings and vote changes are counted separately for pairs of results. Errors are counted per side and either side. With RDKit, exact-right counts compare canonical answers to canonical truth; missing or invalid truth is counted as unscorable. Without RDKit those counts are skipped. The changed-id list includes any response difference, including errors and non-answer fields. Counts can overlap. Differences do not set a failing exit code; invalid inputs do.
