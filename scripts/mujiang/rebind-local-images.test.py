"""Focused offline safety tests. Run with python rebind-local-images.test.py."""
import importlib.util
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("rebind", Path(__file__).with_name("rebind-local-images.py"))
rebind = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rebind)


class SafetyTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        overrides = patch.multiple(rebind, ROOT=self.root, DB=self.root / "db", JOURNAL=self.root / "receipt")
        overrides.start()
        self.addCleanup(overrides.stop)

    def test_hardlink_rejected(self):
        source = self.root / "one"
        source.touch()
        os.link(source, self.root / "two")
        with self.assertRaises(ValueError):
            rebind.guarded(source)

    def test_symlink_rejected(self):
        linked = self.root / "linked"
        if os.name == "nt":
            import _winapi
            _winapi.CreateJunction(str(self.root.parent), str(linked))
        else:
            linked.symlink_to(self.root.parent, target_is_directory=True)
        with self.assertRaises(ValueError):
            rebind.guarded(linked / "any", optional=True)

    def test_escape_rejected(self):
        with self.assertRaises(ValueError):
            rebind.guarded(self.root / ".." / "outside", optional=True)

    def test_second_writer_blocked(self):
        with rebind.operation_lock(), self.assertRaises(OSError), rebind.operation_lock():
            self.fail("second writer acquired lock")

    def test_candidate_digest_does_not_become_source_evidence(self):
        base = self.root / "resources"
        folder = base / "users" / "u" / "image"
        folder.mkdir(parents=True)
        path = folder / "one.png"
        rebind.Image.new("RGB", (2, 2)).save(path)
        size = path.stat().st_size
        key = path.relative_to(base).as_posix()
        records = {key: [dict(ID="first", Owner="u", Size=size, Mime="image/png")]}
        metadata = dict(storageKey="image:u:local", content="blob:http://localhost/" + "a" * 36,
                        bytes=size, mimeType="image/png", naturalWidth=2, naturalHeight=2)
        doc = {"nodes": [{"type": "image", "id": "n", "metadata": metadata}]}
        with closing(sqlite3.connect(":memory:")) as db, patch.object(rebind, "inventory", return_value=records):
            db.executescript("""
                CREATE TABLE canvas_projects(id,user_id,payload_json);
                CREATE TABLE canvas_snapshots(canvas_id,user_id,payload_json);
                CREATE TABLE assets(id,user_id,primary_version_id);
                CREATE TABLE asset_versions(id,asset_id);
                CREATE TABLE asset_representations(asset_version_id,resource_id);
                CREATE TABLE resources(id,user_id,status,kind,object_key);
            """)
            db.execute("INSERT INTO canvas_projects VALUES ('c','u',?)", (json.dumps(doc),))
            self.assertEqual(rebind.plan(db)[1]["nodes"][0]["evidence"], "unique-size+image-header+owned-ready-record")
            metadata["sha256"] = "0" * 64
            db.execute("UPDATE canvas_projects SET payload_json=?", (json.dumps(doc),))
            self.assertEqual(rebind.plan(db)[1]["counts"]["ambiguous"], 1)
            del metadata["sha256"]
            db.execute("UPDATE canvas_projects SET payload_json=?", (json.dumps(doc),))
            copy = folder / "two.png"
            copy.write_bytes(path.read_bytes())
            records[copy.relative_to(base).as_posix()] = [dict(records[key][0], ID="second")]
            item = rebind.plan(db)[1]["nodes"][0]
            self.assertEqual((item["outcome"], item["distinctCandidateHashes"], item["readyRecords"]),
                             ("ambiguous", 1, 2))
            copy.unlink()
            records.clear()
            records[key] = []
            self.assertEqual(rebind.plan(db)[1]["counts"]["ambiguous"], 1)
            metadata["sha256"] = rebind.inspect_image(path)[0]
            db.execute("UPDATE canvas_projects SET payload_json=?", (json.dumps(doc),))
            candidate = rebind.plan(db)[1]
            self.assertEqual(candidate["counts"]["newResources"], 1)
            self.assertEqual(candidate["nodes"][0]["registration"]["Key"], key)
            db.execute("INSERT INTO resources(id,object_key,status) VALUES ('existing',?,'failed')", (key,))
            self.assertEqual(rebind.plan(db)[1]["counts"]["ambiguous"], 1)

    def test_rollback_checks_current_and_original_payload(self):
        original = '{"nodes":[{"metadata":{"storageKey":"image:u:id","content":"blob:previous"}}]}'
        with closing(sqlite3.connect(rebind.DB)) as db, db:
            db.execute("CREATE TABLE canvas_projects (id TEXT PRIMARY KEY, revision INTEGER, payload_json TEXT)")
            db.execute("INSERT INTO canvas_projects VALUES ('c',2,?)", (original,))
        edits = {"c": [dict(index=0, resource="ready", key="image:u:id", content="blob:previous")]}
        with patch.object(rebind, "plan", side_effect=lambda _: (edits, {"nodes": []})):
            plan_id = rebind.main("dry-run")["planId"]
            with self.assertRaisesRegex(ValueError, "stale"):
                rebind.main("apply", "wrong-plan")
            rebind.main("apply", plan_id)
        with closing(sqlite3.connect(rebind.DB)) as db, db:
            db.execute("UPDATE canvas_projects SET revision=4")
        with self.assertRaisesRegex(ValueError, "changed"):
            rebind.main("rollback")
        with closing(sqlite3.connect(rebind.DB)) as db, db:
            db.execute("UPDATE canvas_projects SET revision=3")
        rebind.main("rollback")
        with closing(sqlite3.connect(rebind.DB)) as db, db:
            self.assertEqual(db.execute("SELECT revision,payload_json FROM canvas_projects").fetchone(), (2, original))


if __name__ == "__main__":
    unittest.main()
