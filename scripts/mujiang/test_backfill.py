from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3
import shutil
import tempfile
import unittest

from backfill import publish
from backfill_plan import DB, digest, plan


class PlanTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.copy = self.root / "copy"
        self.export = self.root / "export"
        self.copy.mkdir()
        self.export.mkdir()
        (self.copy / ".m13-offline-copy").touch()
        with closing(sqlite3.connect(self.copy / DB)) as db:
            db.executescript("""
                create table workspaces(id); insert into workspaces values ('w');
                create table assets(id, folder_id, payload_json, user_id);
                create table asset_folders(id, name, user_id);
                create table resources(id, kind, size, object_key, user_id, provider, status);
                create table project_asset_links(asset_id, project_id);
                create table projects(id, user_id);
                create table canvas_projects(id, revision, payload_json, user_id);
                insert into projects values ('p','w');
                insert into project_asset_links values ('referenced','p');
            """)
        blob = b"fixture"
        sha = hashlib.sha256(blob).hexdigest()
        (self.export / sha).write_bytes(blob)
        ids = ["referenced", "selected", "stale", "deleted", "draft-deleted"]
        self.doc = dict(version=1, origin="http://localhost:19091", scope="w",
                        blobs=[dict(key="image:w:a", size=len(blob), mime="image/png", sha256=sha)],
                        folders=[dict(id="f", name="Folder")],
                        assets={"state": {"assets": [dict(id=i, kind="image", folderId="f",
                               data=dict(storageKey="image:w:a")) for i in ids]},
                                "tombstones": {"assets": {"deleted": 1}}},
                        drafts={"drafts": {"draft-deleted": {"kind": "delete", "version": 1}}})

    def make(self, *ids):
        (self.export / "snapshot.json").write_text(json.dumps(self.doc))
        return plan(self.copy, self.export, ids)

    def test_selection_and_deletes(self):
        p = self.make("selected", "deleted", "draft-deleted", "missing")
        self.assertEqual(set(p["assets"]), {"selected", "referenced"})
        self.assertEqual(len(p["media"]), 1)
        self.assertEqual(len(p["folders"]), 1)
        self.assertEqual({i["id"] for i in p["issues"]}, {"stale", "missing", "draft-deleted", "deleted"})
        self.assertEqual(digest(p), digest(self.make("missing", "draft-deleted", "deleted", "selected")))

    def test_missing_ambiguous_and_corrupt(self):
        row = self.doc["blobs"][0]
        self.doc["blobs"].append(row)
        self.assertFalse(self.make()["assets"])
        self.doc["blobs"].pop()
        path = self.export / row["sha256"]
        path.write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "digest"):
            self.make()
        path.unlink()
        self.assertFalse(self.make()["assets"])

    def test_folder_ambiguity(self):
        self.doc["folders"].append(dict(id="f2", name="Folder"))
        self.assertFalse(self.make()["assets"])

    def test_mismatched_declared_size(self):
        self.doc["assets"]["state"]["assets"][0]["data"]["bytes"] = 99
        p = self.make()
        self.assertFalse(p["media"])
        self.assertIn("stored byte length conflicts with blob", {i["reason"] for i in p["issues"]})

    def test_partial_failure_does_not_publish(self):
        p = self.make()
        with self.assertRaises(FileNotFoundError):
            publish("apply", self.copy, self.root / "out", digest(p), export=self.export,
                    executable=self.root / "missing-helper")
        self.assertFalse((self.root / "out").exists())
        self.assertEqual(p, self.make())

    def test_plan_guard_and_output_isolation(self):
        p = self.make()
        (self.copy / "changed").touch()
        with self.assertRaisesRegex(ValueError, "planId"):
            publish("apply", self.copy, self.root / "out", digest(p), export=self.export)
        with self.assertRaisesRegex(ValueError, "disjoint"):
            publish("apply", self.copy, self.copy / "out", digest(p), export=self.export)
        self.assertFalse((self.root / "out").exists())

    def test_scope_mismatch(self):
        self.doc["scope"] = "another"
        with self.assertRaisesRegex(ValueError, "scope mismatch"):
            self.make()

    def test_identical_copy_at_different_path_requires_new_plan(self):
        p = self.make()
        clone = self.root / "another-copy"
        shutil.copytree(self.copy, clone)
        other = plan(clone, self.export, ())
        self.assertEqual(p["base"], other["base"])
        self.assertNotEqual(digest(p), digest(other))

    def test_foreign_key_cannot_be_selected(self):
        foreign = "image:w:other:a"
        self.doc["assets"]["state"]["assets"][0]["data"]["storageKey"] = foreign
        self.doc["blobs"][0]["key"] = foreign
        p = self.make("referenced")
        self.assertFalse(p["media"])
        self.assertIn("media key belongs to another or unknown workspace", {i["reason"] for i in p["issues"]})
