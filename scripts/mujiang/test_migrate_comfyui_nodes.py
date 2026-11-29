import json
from pathlib import Path
import runpy
import sqlite3
import tempfile
import unittest


migration = runpy.run_path(str(Path(__file__).with_name("migrate-comfyui-nodes.py")))


class MigrationTests(unittest.TestCase):
    def test_legacy_rollback_is_atomic_and_retryable(self):
        with tempfile.TemporaryDirectory() as root, sqlite3.connect(":memory:") as db:
            backup = Path(root) / "legacy.json"
            entries = [{"id": key, "revision": 7, "before": "original", "afterHash": migration["digest"]("changed")}
                       for key in ("a", "b")]
            backup.write_text(json.dumps(entries), encoding="utf-8")
            db.execute("CREATE TABLE canvas_projects (id, payload_json, revision)")
            db.executemany("INSERT INTO canvas_projects VALUES (?, 'changed', ?)", [("a", 8), ("b", 9)])
            db.commit()
            with self.assertRaisesRegex(ValueError, "conflict"), db:
                migration["legacy_rollback"](db, backup)
            self.assertEqual(db.execute("SELECT revision FROM canvas_projects WHERE id='a'").fetchone(), (8,))
            db.execute("UPDATE canvas_projects SET revision=8 WHERE id='b'")
            self.assertEqual(migration["legacy_rollback"](db, backup), 2)
            self.assertEqual(migration["legacy_rollback"](db, backup), 0)

    def test_only_exact_preset_ids_are_migrated(self):
        preset = "fasth3-omni-r2v-8step"
        workflow_ids = [preset, "custom", None, " " + preset]
        nodes = [
            {"id": str(index), "metadata": {
                "workflowProvider": "comfyui", "comfyUIWorkflowId": workflow_id,
                "workflowParameters": {"frames": 124},
            }}
            for index, workflow_id in enumerate(workflow_ids)
        ]
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("CREATE TABLE canvas_projects (id, payload_json, revision)")
        db.execute("INSERT INTO canvas_projects VALUES (?, ?, ?)",
                   ("canvas", json.dumps({"nodes": nodes}), 1))
        changes, report = migration["migrate"](db, "mujiang-comfyui", migration["preset_workflows"]())
        updated = json.loads(changes[0][2])["nodes"]
        self.assertEqual(updated[0]["metadata"], {
            "workflowProvider": "model", "model": "mujiang-comfyui::" + preset,
            "providerOptions": {"mujiang-comfyui": {"workflowParameters": {"frames": 124}}},
        })
        self.assertEqual(updated[1:], nodes[1:])
        self.assertEqual(report["changedNodes"], 1)
        self.assertEqual(report["skippedNodes"], 3)
        self.assertEqual(report["skippedByWorkflowId"], {"custom": 1, " " + preset: 1})
        self.assertEqual(report["skippedWithoutWorkflowId"], 1)


if __name__ == "__main__":
    unittest.main()
