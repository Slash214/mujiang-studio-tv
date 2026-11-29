"""Focused offline safety tests. Run with python rebind-local-images.test.py."""
import importlib.util
import hashlib
from contextlib import closing
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from types import SimpleNamespace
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
        records = {key: [dict(ID="first", Owner="u", Size=size, Mime="image/png", Width=0, Height=0,
                              CreatedAt="2026-11-29T01:00:00.000000000Z")]}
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
                CREATE TABLE resources(id,user_id,status,kind,object_key,size,provider);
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
            key2 = copy.relative_to(base).as_posix()
            records[key2] = [dict(records[key][0], ID="second", CreatedAt="2026-11-28T01:00:00.000000000Z")]
            db.executemany("INSERT INTO resources VALUES (?,'u','ready','image',?,?,'local')",
                           [("first", key, size), ("second", key2, size)])
            item = rebind.plan(db)[1]["nodes"][0]
            self.assertEqual((item["outcome"], item["resource"], item["equivalentReadyRecords"]), ("matched", "second", 2))
            records[key2][0]["CreatedAt"] = records[key][0]["CreatedAt"]
            self.assertEqual(rebind.plan(db)[1]["nodes"][0]["resource"], "first")
            db.execute("INSERT INTO resources VALUES ('blocked','foreign','failed','image',?,?,'local')", (key2, size))
            self.assertEqual(rebind.plan(db)[1]["counts"]["ambiguous"], 1)
            db.execute("DELETE FROM resources WHERE id='blocked'")
            records[key2][0]["Width"] = 3
            self.assertEqual(rebind.plan(db)[1]["counts"]["ambiguous"], 1)
            records[key2][0]["Width"] = 2
            # A TIFF fixture with fixed-length uncompressed pixels gives equal
            # byte counts and dimensions but different image contents.
            rebind.Image.new("RGB", (2, 2), "red").save(path, format="TIFF")
            rebind.Image.new("RGB", (2, 2), "blue").save(copy, format="TIFF")
            with patch.object(rebind, "history_hashes", return_value={rebind.inspect_image(path)[0]}):
                metadata.update(bytes=path.stat().st_size, mimeType="image/tiff")
                db.execute("UPDATE canvas_projects SET payload_json=?", (json.dumps(doc),))
                db.execute("UPDATE resources SET size=?", (metadata["bytes"],))
                for record in (records[key][0], records[key2][0]):
                    record.update(Size=metadata["bytes"], Mime="image/tiff")
                self.assertEqual(rebind.plan(db)[1]["nodes"][0]["distinctCandidateHashes"], 2)
            rebind.Image.new("RGB", (2, 2)).save(path)
            metadata.update(bytes=size, mimeType="image/png")
            db.execute("UPDATE canvas_projects SET payload_json=?", (json.dumps(doc),))
            db.execute("UPDATE resources SET size=?", (size,))
            copy.unlink()
            item = rebind.plan(db)[1]["nodes"][0]
            self.assertEqual(item["outcome"], "ambiguous")
            db.execute("DELETE FROM resources")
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

    def test_history_source_checks_size_signature_shape_and_hash(self):
        with tempfile.TemporaryDirectory() as outside:
            folder = Path(outside)
            src = folder / "still.png"
            rebind.Image.new("RGB", (9, 5), "blue").save(src)
            raw = src.read_bytes()
            sha = hashlib.sha256(raw).hexdigest()
            item = dict(status="matched", evidence="comfy-history-first-frame", path=str(src), sha256=sha)
            inspect = lambda data, size, shape: rebind.external_source(data, folder, size, shape, set())
            self.assertEqual(inspect(item, len(raw), ("image/png", 9, 5)), (src, sha))
            for altered, size, shape in [
                (dict(item, status="unresolved"), len(raw), ("image/png", 9, 5)),
                (dict(item, evidence="untrusted"), len(raw), ("image/png", 9, 5)),
                (dict(item, sha256="0" * 64), len(raw), ("image/png", 9, 5)),
                (item, len(raw) + 1, ("image/png", 9, 5)),
                (item, len(raw), ("image/png", 5, 9)),
                (dict(item, path=str(self.root / "outside")), len(raw), ("image/png", 9, 5)),
            ]:
                with self.subTest(altered=altered, size=size), self.assertRaises(ValueError):
                    inspect(altered, size, shape)
            src.write_bytes(b"x" * len(raw))
            with self.assertRaises(OSError):
                inspect(item, len(raw), ("image/png", 9, 5))

    def test_history_plan_rejects_stale_sources_and_unresolved_nodes(self):
        (self.root / "resources").mkdir()
        with tempfile.TemporaryDirectory() as outside, closing(sqlite3.connect(rebind.DB)) as db:
            folder = Path(outside)
            src = folder / "source.png"
            rebind.Image.new("RGB", (4, 5), "green").save(src)
            raw = src.read_bytes()
            digest = hashlib.sha256(raw).hexdigest()
            matched = dict(status="matched", evidence="comfy-history-first-frame", path=str(src), sha256=digest)
            mapping = {("c", "image1"): matched,
                       ("c", "image2"): dict(status="unresolved", reason="conflicting-inputs-across-tasks")}
            def history(conn, root):
                self.assertEqual(root, folder)
                return mapping, {"linkedFrames": 1}

            db.executescript("""
                CREATE TABLE canvas_projects(id,user_id,payload_json,revision);
                CREATE TABLE canvas_snapshots(canvas_id,user_id,payload_json);
                CREATE TABLE assets(id,user_id,primary_version_id);
                CREATE TABLE asset_versions(id,asset_id);
                CREATE TABLE asset_representations(asset_version_id,resource_id);
                CREATE TABLE resources(id,user_id,status,kind,object_key,playback_object_key,size,provider);
            """)
            metadata = dict(storageKey="image:u:local", content="blob:http://localhost/" + "a"*36,
                            bytes=len(raw), mimeType="image/png", naturalWidth=4, naturalHeight=5)
            original = json.dumps({"nodes": [dict(id=i, type="image", metadata=metadata)
                                              for i in ("image1", "image2")]}, separators=(",", ":"))
            db.execute("INSERT INTO canvas_projects VALUES ('c','u',?,1)", (original,))
            db.commit()
            with patch.dict(sys.modules, comfy_history_source=SimpleNamespace(load_sources=history)), \
                    patch.object(rebind, "inventory", return_value=rebind.defaultdict(list)):
                preview = rebind.main("dry-run", input_dir=folder)
                self.assertEqual(preview["counts"]["matched"], 1)
                self.assertEqual(preview["counts"]["ambiguous"], 1)
                self.assertEqual(preview["copiedFiles"], 1)
                self.assertEqual(preview["nodes"][1]["reason"], "conflicting-inputs-across-tasks")
                src.write_bytes(raw[:-1])
                with self.assertRaisesRegex(ValueError, "stale"):
                    rebind.main("apply", preview["planId"], folder)
                self.assertFalse(rebind.JOURNAL.exists())
                self.assertEqual(db.execute("SELECT revision,payload_json FROM canvas_projects").fetchone(), (1, original))

    def test_external_copy_and_interrupted_publish_are_reversible(self):
        with tempfile.TemporaryDirectory() as outside, closing(sqlite3.connect(":memory:")) as db:
            folder = Path(outside)
            src = folder / "original.png"
            rebind.Image.new("RGB", (5, 3), "red").save(src)
            raw = src.read_bytes()
            sha = hashlib.sha256(raw).hexdigest()
            key = f"users/u/image/rebind-{sha}.png"
            row = dict(Copy=True, ID="new", Key=key, SHA256=sha, Size=len(raw))
            receipt = {"Rows": [row], "Copies": {"new": dict(key=key, temp="image-binding-"+"c"*32+".part", sha256=sha)}}
            temp, dest = rebind.copy_paths(receipt["Copies"]["new"])
            db.execute("CREATE TABLE resources(object_key,playback_object_key)")
            rebind.persist_receipt(receipt)
            with patch.object(rebind, "publish_new", side_effect=OSError("interrupted")), self.assertRaises(OSError):
                rebind.publish_imports(receipt, {"new": (src, folder)})
            self.assertTrue(temp.exists())
            rebind.cleanup_imports(db, json.loads(rebind.JOURNAL.read_text()), remove=True)
            self.assertFalse(temp.exists())
            rebind.publish_imports(receipt, {"new": (src, folder)})
            self.assertEqual(dest.read_bytes(), raw)
            db.execute("INSERT INTO resources VALUES (?,NULL)", (key,))
            with self.assertRaises(ValueError):
                rebind.cleanup_imports(db, receipt, remove=True)
            self.assertTrue(dest.exists())
            db.execute("DELETE FROM resources")
            rebind.cleanup_imports(db, receipt, remove=True)
            self.assertFalse(dest.exists())
            self.assertEqual(src.read_bytes(), raw)
            src.write_bytes(raw + b"x")
            with self.assertRaisesRegex(ValueError, "changed"):
                rebind.publish_imports(receipt, {"new": (src, folder)})
            self.assertFalse(dest.exists())
            rebind.cleanup_imports(db, receipt, remove=True)


if __name__ == "__main__":
    unittest.main()
