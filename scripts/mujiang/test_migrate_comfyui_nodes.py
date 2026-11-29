import json
from pathlib import Path
import runpy
import sqlite3
import unittest


migration = runpy.run_path(str(Path(__file__).with_name("migrate-comfyui-nodes.py")))


class MigrationTests(unittest.TestCase):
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
