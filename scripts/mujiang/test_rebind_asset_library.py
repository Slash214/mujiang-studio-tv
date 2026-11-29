import hashlib
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest

from PIL import Image

from rebind_asset_library import load_sources


class AssetLibraryTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.key = "users/a/image/asset.png"
        self.path = self.root / "resources" / self.key
        self.path.parent.mkdir(parents=True)
        Image.new("RGB", (8, 6)).save(self.path)
        self.digest = hashlib.sha256(self.path.read_bytes()).hexdigest()
        size = self.path.stat().st_size
        self.node = dict(owner="a", title="Frame", bytes=size, mime="image/png",
                         width=8, height=6, sha256=self.digest, storageKey="image:a:node")
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE assets(id,user_id,title,kind,payload_json,primary_version_id);
            CREATE TABLE asset_versions(id,asset_id);
            CREATE TABLE asset_representations(asset_version_id,media_type,role,resource_id);
            CREATE TABLE resources(id,user_id,kind,provider,status,object_key,size,mime_type,width,height);
        """)
        payload = json.dumps({"data": {"storageKey": "resource:r", "originalFileName": "Frame.PNG"}})
        self.db.execute("INSERT INTO assets VALUES('a1','a','Renamed','image',?,'v')", (payload,))
        self.db.execute("INSERT INTO asset_versions VALUES('v','a1')")
        self.db.execute("INSERT INTO asset_representations VALUES('v','image','output','r')")
        self.db.execute("INSERT INTO resources VALUES('r','a','image','local','ready',?,?,'image/png',0,0)",
                        (self.key, size))

    def resolve(self):
        return load_sources(self.db, self.root, {("canvas", "node"): self.node})["canvas", "node"]

    def test_filename_and_version_reuse_the_existing_resource_readonly(self):
        self.db.execute("PRAGMA query_only=ON")
        self.assertEqual(self.resolve(), dict(status="matched", path=str(self.path), resource="r",
                                              sha256=self.digest, evidence="personal-asset"))

    def test_primary_version_without_payload_resource(self):
        self.db.execute("UPDATE assets SET payload_json='{}',title='Frame'")
        self.node["sha256"] = None
        self.assertEqual(self.resolve()["sha256"], self.digest)

    def test_missing_and_other_owner(self):
        for update in (dict(title="Fra"), dict(title="Frame", owner="b")):
            self.node.update(update)
            self.assertEqual(self.resolve(), dict(status="unresolved", reason="asset-not-found"))

    def test_same_title_different_resource_ids(self):
        self.db.execute("""INSERT INTO assets VALUES('a2','a','Frame','image',
                        '{"data":{"storageKey":"resource:other"}}',NULL)""")
        self.assertEqual(self.resolve(), dict(status="conflict", reason="asset-resource-ambiguous"))

    def test_resource_owner_kind_provider_and_ready_status(self):
        for field in ("user_id", "kind", "provider", "status"):
            with self.subTest(field=field):
                self.db.execute("SAVEPOINT variant")
                self.db.execute(f"UPDATE resources SET {field}='other'")
                self.assertEqual(self.resolve()["reason"], "asset-resource-unavailable")
                self.db.execute("ROLLBACK TO variant")
                self.db.execute("RELEASE variant")

    def test_expected_bytes_mime_dimensions_and_hash(self):
        for field, bad in (("bytes", 1), ("mime", "image/jpeg"), ("width", 1), ("height", 1),
                           ("sha256", "0" * 64)):
            old = self.node[field]
            with self.subTest(field=field):
                self.node[field] = bad
                self.assertEqual(self.resolve()["status"], "conflict")
                self.node[field] = old
        self.path.write_bytes(bytes(self.node["bytes"]))
        self.assertEqual(self.resolve()["reason"], "asset-invalid-file")

    def test_path_traversal_absolute_cross_owner_and_streams(self):
        for key in ("users/a/image/../asset.png", str(self.path), "users/b/image/asset.png",
                    "users/a/image/asset.png:stream", "users/a/image/C:/asset.png"):
            with self.subTest(key=key):
                self.db.execute("UPDATE resources SET object_key=?", (key,))
                self.assertEqual(self.resolve()["reason"], "asset-unsafe-path")

    def test_hardlinked_file_is_rejected(self):
        os.link(self.path, self.root / "outside.png")
        self.assertEqual(self.resolve()["status"], "conflict")


if __name__ == "__main__":
    unittest.main()
