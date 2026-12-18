import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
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
            self.assertEqual(counts["comparable"], 4, "the error pair is not comparable")
            self.assertEqual((counts["gained"], counts["lost"]), (0, 0), "skipped without RDKit")
            self.assertEqual(report["groups"]["variant=drawing"], counts)
            self.assertEqual([item["id"] for item in report["changed"]], ids[1:])
            self.assertFalse(report["rdkit_available"])
            command = [sys.executable, "-I", "-S", str(HERE / "compare.py"), "--manifest", str(root / "manifest"),
                       "--ref", str(root / "ref"), "--cand", str(root / "cand")]
            completed = subprocess.run(command, capture_output=True, text=True, check=True)
            self.assertIn("identical=1  answer changed=1", completed.stdout)
            self.assertIn("exact right vs truth, answers gained and lost: skipped", completed.stdout)
            self.assertIn("comparable pairs (both answered)=4", completed.stdout)
            write_jsonl(root / "cand", cand[:-1])
            completed = subprocess.run(command, capture_output=True, text=True)
            self.assertNotEqual(completed.returncode, 0)
            self.assertIn("ref only=['vote']", completed.stderr)

    def test_comparable_pairs_gained_and_lost_overall_and_per_group(self):
        class FakeChem:
            # Stands in for RDKit: every nonempty SMILES but "bad" parses, and is its own canonical form.
            @staticmethod
            def MolFromSmiles(smiles):
                return None if smiles == "bad" else smiles

            @staticmethod
            def MolToSmiles(mol, isomericSmiles=True):
                return mol

        error = {"type": "error", "code": "invalid_image", "message": "bad"}
        cases = {  # id: (ref answer, cand answer, source); None is an error
            "both-right": ("CO", "CO", "a"),
            "gained": ("CC", "CO", "a"),
            "gained-from-error": (None, "CO", "b"),
            "lost": ("CO", "CC", "b"),
            "lost-to-error": ("CO", None, "b"),
            "both-wrong": ("CC", "CCC", "a"),
            "no-truth": ("CO", "CC", "a"),
        }
        manifest = {item: {"id": item, "image": item + ".png", "source": source,
                           "truth": None if item == "no-truth" else "CO"}
                    for item, (_, _, source) in cases.items()}

        def side(index):
            return {item: {"id": item, "response": dict(error, id=item) if pair[index] is None
                           else result(item, smiles=pair[index])} for item, pair in cases.items()}

        report = gate_compare.compare(manifest, side(0), side(1), chem=FakeChem)
        overall = report["groups"]["overall"]
        self.assertEqual((overall["N"], overall["comparable"], overall["gained"], overall["lost"]), (7, 5, 2, 2))
        self.assertEqual((overall["exact_right_ref"], overall["exact_right_cand"]), (3, 3))
        group_a, group_b = report["groups"]["source=a"], report["groups"]["source=b"]
        self.assertEqual((group_a["comparable"], group_a["gained"], group_a["lost"]), (4, 1, 0))
        self.assertEqual((group_b["comparable"], group_b["gained"], group_b["lost"]), (1, 1, 2))


FAKE = r'''
import json, os, sys
from pathlib import Path
assert sys.flags.isolated == 1
assert sys.argv[1] == "--checkpoint"
checkpoint = Path(sys.argv[2])
assert Path.cwd() == checkpoint.parent
if checkpoint.name == "fatal":
    print(json.dumps({"type":"fatal","code":"model_load_failed","message":"bad checkpoint"}), flush=True)
    sys.exit(1)
if checkpoint.name == "slow-load":
    import time
    time.sleep(60)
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
    if item == "hang":
        import time
        time.sleep(60)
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

    def run_gate(self, root, checkpoint_name, ids, *extra):
        fake, manifest, output = root / "fake.py", root / "manifest", root / "out"
        fake.write_text(FAKE, encoding="utf-8")
        write_jsonl(manifest, [{"id": item, "image": item + ".png"} for item in ids])
        command = [sys.executable, "-I", str(HERE / "run_sidecar.py"), "--python", sys.executable,
                   "--sidecar", str(fake), "--checkpoint", str(root / checkpoint_name),
                   "--manifest", str(manifest), "--out", str(output), *extra]
        return subprocess.run(command, capture_output=True, text=True, timeout=60), output

    def test_a_model_that_cannot_load_is_fatal_before_any_picture(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            completed, output = self.run_gate(root, "fatal", ["first", "second"])
            self.assertEqual(completed.returncode, 3, completed.stderr)
            self.assertIn("model load failed (model_load_failed): bad checkpoint", completed.stderr)
            self.assertFalse(output.exists(), "no picture was recorded")

    def test_a_model_load_that_never_finishes_is_fatal_at_the_timeout(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            started = time.monotonic()
            completed, output = self.run_gate(root, "slow-load", ["first"], "--timeout", "1")
            self.assertLess(time.monotonic() - started, 30)
            self.assertEqual(completed.returncode, 3, completed.stderr)
            self.assertIn("not ready within 1 s", completed.stderr)
            self.assertFalse(output.exists())

    def test_a_hung_request_times_out_and_the_next_picture_gets_a_new_sidecar(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            started = time.monotonic()
            completed, output = self.run_gate(root, "checkpoint", ["first", "hang", "last"], "--timeout", "2")
            self.assertLess(time.monotonic() - started, 30)
            self.assertEqual(completed.returncode, 0, completed.stderr)
            rows = [json.loads(line) for line in output.read_text().splitlines()]
            self.assertEqual([row["id"] for row in rows], ["first", "hang", "last"])
            self.assertEqual(rows[1]["response"]["code"], "timeout")
            self.assertEqual(rows[2]["response"]["smiles"], "C")
            self.assertEqual((root / "checkpoint").read_text().splitlines(),
                             ["start", "first", "hang", "start", "last", "shutdown"])

    def test_the_default_timeout_is_the_apps(self):
        source = (HERE.parents[2] / "apps/desktop/src-tauri/src/ocsr_engine/process.rs").read_text(encoding="utf-8")
        self.assertIn("pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(300);", source)
        spec = importlib.util.spec_from_file_location("gate_runner", HERE / "run_sidecar.py")
        runner = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(runner)
        self.assertEqual(runner.DEFAULT_TIMEOUT_SECONDS, 300.0)


if __name__ == "__main__":
    unittest.main()
