import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
spec = importlib.util.spec_from_file_location("gate_compare", HERE / "compare.py")
gate_compare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate_compare)


def write_jsonl(path, rows):
    path.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")


def result(item_id, smiles="CO", confidence=0.9, elapsed=1):
    return {"id": item_id, "type": "result", "smiles": smiles, "molfile": "mol",
            "confidence": confidence, "atoms": [], "bonds": [],
            "agreement": {"runs": 5, "agreeing": 4, "invalidRuns": 0,
                          "scalesPx": [800, 900, 1000, 1100, 1200]}, "elapsedMs": elapsed}


class CompareTest(unittest.TestCase):
    def test_counts_without_rdkit(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            ids = ["same", "answer", "confidence", "error", "vote"]
            manifest = [{"id": item_id, "image": item_id + ".png", "truth": "CO",
                         "variant": "drawing", "source": "test"} for item_id in ids]
            ref = [{"id": item_id, "response": result(item_id)} for item_id in ids]
            cand = [{"id": item_id, "response": result(item_id, elapsed=5)} for item_id in ids]
            cand[1]["response"]["smiles"] = "CC"
            cand[2]["response"]["confidence"] = 0.2
            cand[3]["response"] = {"id": "error", "type": "error", "code": "invalid_image", "message": "bad"}
            cand[4]["response"]["agreement"]["runs"] = 15
            for name, rows in (("manifest", manifest), ("ref", ref), ("cand", cand)):
                write_jsonl(root / name, rows)
            report = gate_compare.compare(*(gate_compare.load(root / name) for name in ("manifest", "ref", "cand")), chem=None)
            counts = report["groups"]["overall"]
            self.assertEqual((counts["N"], counts["identical"], counts["answer_changed"],
                              counts["confidence_changed"], counts["vote_changed"], counts["errors_either"]),
                             (5, 1, 1, 1, 1, 1))
            self.assertEqual(report["groups"]["variant=drawing"], counts)
            self.assertEqual([item["id"] for item in report["changed"]], ids[1:])
            self.assertFalse(report["rdkit_available"])
            command = [sys.executable, "-I", "-S", str(HERE / "compare.py"), "--manifest", str(root / "manifest"),
                       "--ref", str(root / "ref"), "--cand", str(root / "cand")]
            completed = subprocess.run(command, capture_output=True, text=True, check=True)
            self.assertIn("identical=1  answer changed=1", completed.stdout)
            self.assertIn("exact right vs truth: skipped", completed.stdout)
            write_jsonl(root / "cand", cand[:-1])
            completed = subprocess.run(command, capture_output=True, text=True)
            self.assertNotEqual(completed.returncode, 0)
            self.assertIn("ref only=['vote']", completed.stderr)


FAKE = r'''
import json, os, sys
from pathlib import Path
assert sys.flags.isolated == 1
assert sys.argv[1] == "--checkpoint"
checkpoint = Path(sys.argv[2])
assert Path.cwd() == checkpoint.parent
assert "PYTHONPATH" not in os.environ and "PYTHONHOME" not in os.environ
assert os.environ["HF_HUB_OFFLINE"] == os.environ["TRANSFORMERS_OFFLINE"] == "1"
with checkpoint.open("a") as log:
    log.write("start\n")
print(json.dumps({"type":"ready", "protocol":2}), flush=True)
for line in sys.stdin:
    request = json.loads(line)
    if request["type"] == "shutdown":
        with checkpoint.open("a") as log:
            log.write("shutdown\n")
        break
    assert set(request) == {"id", "type", "imagePath"}
    assert Path(request["imagePath"]).is_absolute()
    item = request["id"]
    with checkpoint.open("a") as log:
        log.write(item + "\n")
    print(json.dumps({"id":item,"type":"progress","stage":"reading","run":1,"runsPlanned":5}), flush=True)
    if item == "crash":
        sys.exit(3)
    print(json.dumps({"id":item,"type":"result","smiles":"C","molfile":"m","confidence":0.5,"atoms":[],"bonds":[],"agreement":{"runs":5,"agreeing":4,"invalidRuns":0,"scalesPx":[800,900,1000,1100,1200]},"elapsedMs":1}), flush=True)
'''


class RunnerTest(unittest.TestCase):
    def test_reuse_crash_restart_and_resume(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fake, checkpoint, manifest, output, ids_file = (root / name for name in ("fake.py", "checkpoint", "manifest", "out", "ids"))
            fake.write_text(FAKE, encoding="utf-8")
            ids = ["first", "second", "crash", "last"]
            write_jsonl(manifest, [{"id": item, "image": item + ".png"} for item in ids])
            ids_file.write_text("\n".join(ids), encoding="utf-8")
            command = [sys.executable, "-I", str(HERE / "run_sidecar.py"), "--python", sys.executable,
                       "--sidecar", str(fake), "--checkpoint", str(checkpoint), "--manifest", str(manifest),
                       "--ids", str(ids_file), "--out", str(output)]
            env = os.environ.copy()
            env.update(PYTHONHOME="bad", PYTHONPATH="bad")
            subprocess.run(command, check=True, env=env, capture_output=True, text=True)
            subprocess.run(command + ["--resume"], check=True, env=env, capture_output=True, text=True)
            rows = [json.loads(line) for line in output.read_text().splitlines()]
            self.assertEqual([row["id"] for row in rows], ids)
            self.assertEqual([row["progressCount"] for row in rows], [1, 1, 1, 1])
            self.assertEqual(rows[2]["response"]["code"], "sidecar_crashed")
            self.assertEqual(rows[3]["response"]["smiles"], "C")
            self.assertTrue(all(row["seconds"] >= 0 for row in rows))
            self.assertEqual(checkpoint.read_text().splitlines(), ["start", "first", "second", "crash", "start", "last", "shutdown"])


if __name__ == "__main__":
    unittest.main()
