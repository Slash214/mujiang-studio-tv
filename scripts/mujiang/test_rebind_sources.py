import hashlib
from importlib import import_module
import json
from pathlib import Path
import shutil
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image
from rebind_sources import named_originals, recovery_sources

images = import_module("rebind-local-images")


class RecoveryPriorityTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.originals = self.root / "originals"
        self.originals.mkdir()
        self.file = self.originals / "首帧_01.png"
        Image.new("RGB", (12, 9)).save(self.file)
        self.node = dict(title=self.file.stem, bytes=self.file.stat().st_size,
                         mime="image/png", width=12, height=9, sha256=None)

    def named(self):
        return named_originals({1: self.node}, self.originals, images.inspect_image, images.guarded)[1]

    def test_requires_unique_title_bytes_and_image_metadata(self):
        self.assertEqual(self.named()["sha256"], hashlib.sha256(self.file.read_bytes()).hexdigest())
        self.node["title"] = "别的图片"
        self.assertEqual(self.named()["status"], "unresolved")
        self.node["title"] = self.file.name
        self.node["width"] += 1
        self.assertEqual(self.named()["status"], "unresolved")
        self.node["width"] -= 1
        other = self.originals / "another"
        other.mkdir()
        shutil.copyfile(self.file, other / self.file.name)
        self.assertEqual(self.named()["reason"], "original-filename-ambiguous")

    def test_library_first_then_originals_and_no_snapshot_access(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.execute("CREATE TABLE canvas_projects(id,user_id,payload_json)")
        nodes = [{"id": str(i), "type": "image", "title": self.node["title"], "metadata": {
            "content": "blob:http://localhost:13000/abc", "storageKey": f"image:u:{i}",
            "mimeType": "image/png", "naturalWidth": 12, "naturalHeight": 9, "bytes": self.node["bytes"]
        }} for i in (1, 2)]
        db.execute("INSERT INTO canvas_projects VALUES('c','u',?)", (json.dumps({"nodes": nodes}),))
        work = self.root / "workspace"
        (work / "resources").mkdir(parents=True)
        with patch("rebind_asset_library.load_sources", return_value={
                ("c","1"): {"status": "matched", "evidence": "personal-asset"}}):
            result, stats = recovery_sources(db, work, self.root, True, self.originals,
                self.root / "absent-snapshot", inspect_image=images.inspect_image, guarded=images.guarded)
        self.assertEqual(result["c","1"]["evidence"], "personal-asset")
        self.assertEqual(result["c","2"]["evidence"], "original-filename")
        self.assertEqual(stats["indexedDB"]["checked"], 0)
