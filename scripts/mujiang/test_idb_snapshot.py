import hashlib
from io import BytesIO
import json
from pathlib import Path
import sqlite3
import struct
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image

import idb_snapshot as idb


KEY = "image:test:one"
IDB_KEY = b"\x01" + idb.string(KEY)
DB_NAME = bytes.fromhex("00000000c9") + idb.string("http_localhost_13000@1") + idb.string("infinite-canvas")
STORE_NAME = bytes.fromhex("00010000c8") + idb.string("image_files")
STORE_META = bytes.fromhex("00010000320400")
# Extracted from an isolated Chromium IndexedDB fixture containing a direct Blob.
BLOB = bytes.fromhex("02ff15fe000000000000001400000006ff105c6900a00000000169")


def physical(data, kind=1):
    return struct.pack("<IHB", idb.checksum(bytes([kind]) + data), len(data), kind) + data


def batch(seq, changes):
    data = bytearray(struct.pack("<QI", seq, len(changes)))
    for key, value in changes:
        data.append(int(value is not None))
        data.extend(idb.varint(len(key)) + key)
        if value is not None:
            data.extend(idb.varint(len(value)) + value)
    return physical(data)


def png(color):
    out = BytesIO()
    Image.new("RGB", (2, 3), color).save(out, format="PNG")
    return out.getvalue()


def keys(db=1, store=4):
    return [bytes([0, db, store, index]) + IDB_KEY for index in (1, 2, 3)]


def rows(number, size, db=1, store=4):
    meta = b"\0" + idb.varint(number) + idb.string("image/png") + idb.varint(size)
    return list(zip(keys(db, store), (BLOB, b"\x02", meta)))


def table(changes):
    """A single Snappy-compressed SST data block with independent restart keys."""
    def entries(items):
        block, restarts = bytearray(), []
        for key, value in items:
            restarts.append(len(block))
            block.extend(b"\0" + idb.varint(len(key)) + idb.varint(len(value)) + key + value)
        for offset in restarts or [0]:
            block.extend(struct.pack("<I", offset))
        return bytes(block) + struct.pack("<I", len(restarts) or 1)

    file = bytearray()

    def add(raw, compress=False):
        if compress:
            # The fixture is a single extended-length Snappy literal.
            raw = idb.varint(len(raw)) + bytes([240, len(raw) - 1]) + raw
        handle = idb.varint(len(file)) + idb.varint(len(raw))
        data = raw + bytes([int(compress)])
        file.extend(data + struct.pack("<I", idb.checksum(data)))
        return handle

    data = [(key + struct.pack("<Q", ((10 + i) << 8) | 1), value)
            for i, (key, value) in enumerate(changes)]
    block = add(entries(data), True)
    meta = add(entries([]))
    index = add(entries([(data[-1][0], block)]))
    return file + (meta + index).ljust(40, b"\0") + bytes.fromhex("57fb808b247547db")


class SnapshotTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.execute("CREATE TABLE canvas_projects(id TEXT, payload_json TEXT)")
        self.node = {"id": "n", "type": "image", "metadata": {"storageKey": KEY}}
        self.canvas([self.node])

    def canvas(self, nodes):
        self.db.execute("DELETE FROM canvas_projects")
        self.db.execute("INSERT INTO canvas_projects VALUES (?,?)", ("c", json.dumps({"nodes": nodes})))

    def profile(self, number=1):
        base = self.root / f"chrome-profile-{number}" / "IndexedDB"
        directory = base / (idb.ORIGIN + ".leveldb")
        directory.mkdir(parents=True)
        (directory / "CURRENT").write_bytes(b"MANIFEST-000001\n")
        (directory / "MANIFEST-000001").write_bytes(physical(b"\1\x08idb_cmp1\2\x03\3\x04\4\0"))
        log = directory / "000003.log"
        log.write_bytes(batch(1, [(DB_NAME, b"\1"), (STORE_NAME, b"\4"),
                                  (STORE_META, "image_files".encode("utf-16-be"))]))
        return log, base / (idb.ORIGIN + ".blob")

    def append(self, log, edits, seq=10):
        with log.open("ab") as out:
            out.write(batch(seq, edits))

    def blob(self, root, number=2, color="red"):
        path = root / "1" / "00" / f"{number:x}"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(png(color))
        return path

    def result(self):
        mapping, _ = idb.load_sources(self.db, self.root)
        return mapping["c", "n"]

    def test_current_blob_path_and_digest_only(self):
        log, blobs = self.profile()
        old = self.blob(blobs)
        new = self.blob(blobs, 3, "blue")
        self.append(log, rows(2, old.stat().st_size))
        self.append(log, rows(3, new.stat().st_size), 40)
        old.write_bytes(b"obsolete")
        # Obsolete logs/tables and an unrelated origin must not enter recovery.
        (log.parent / "000002.log").write_bytes(b"broken obsolete WAL")
        (log.parent / "000099.ldb").write_bytes(b"broken obsolete SST")
        (log.parent.parent / "another-origin.indexeddb.leveldb").mkdir()
        with patch.object(idb, "read", wraps=idb.read) as reads:
            self.assertEqual(self.result(), {"status": "matched", "path": str(new),
                             "evidence": "indexeddb-storage-key", "sha256": hashlib.sha256(png("blue")).hexdigest()})
            self.assertNotIn(old, [call.args[0] for call in reads.call_args_list])

    def test_tombstone_beats_stale_blob_metadata(self):
        log, blobs = self.profile()
        path = self.blob(blobs)
        self.append(log, rows(2, path.stat().st_size))
        self.append(log, [(key, None) for key in keys()], 30)
        self.assertEqual(self.result()["reason"], "indexeddb-deleted")

    def test_subset_reads_only_selected_current_keys(self):
        log, blobs = self.profile()
        path = self.blob(blobs)
        self.append(log, rows(2, path.stat().st_size))
        self.canvas([self.node, dict(self.node, id="other", metadata={"storageKey": "image:test:two"})])
        with patch.object(idb, "profile_entries", wraps=idb.profile_entries) as scan:
            result, stats = idb.load_sources(self.db, self.root, {("c", "n"): {"storageKey": KEY}})
            self.assertEqual(set(result), {("c", "n")})
            self.assertEqual(result["c", "n"]["path"], str(path))
            self.assertEqual(stats["matched"], 1)
            scan.assert_called_once_with(self.root / "chrome-profile-1", {KEY})

    def test_stale_and_empty_selections_do_not_scan(self):
        self.profile()
        with patch.object(idb, "profile_entries") as scan:
            result, _ = idb.load_sources(self.db, self.root, {("c", "n"): {"storageKey": "image:test:old"}})
            self.assertEqual(result["c", "n"]["reason"], "indexeddb-storage-key-changed")
            self.assertEqual(idb.load_sources(None, self.root / "missing", {}), ({}, {"profiles": 0}))
            scan.assert_not_called()

    def test_electron_profile_directory_names(self):
        for number, name in enumerate(("electron-claude", "electron-codex"), 1):
            log, blobs = self.profile(number)
            self.append(log, rows(2, self.blob(blobs).stat().st_size))
            (self.root / f"chrome-profile-{number}").rename(self.root / name)
        mapping, stats = idb.load_sources(self.db, self.root)
        self.assertEqual(mapping["c", "n"]["sha256"], hashlib.sha256(png("red")).hexdigest())
        self.assertEqual(stats, {"profiles": 2, "matched": 1})

    def test_other_database_store_and_stale_target_key(self):
        log, blobs = self.profile()
        path = self.blob(blobs)
        self.append(log, rows(2, path.stat().st_size, db=2) + rows(2, path.stat().st_size, store=5))
        self.assertEqual(self.result()["reason"], "indexeddb-key-absent")
        self.canvas([dict(self.node, metadata={"storageKey": "image:test:replacement"})])
        self.append(log, rows(2, path.stat().st_size), 50)
        self.assertEqual(self.result()["reason"], "indexeddb-key-absent")

    def test_duplicate_node_and_conflicting_profiles(self):
        for profile, color in [(1, "red"), (2, "blue")]:
            log, blobs = self.profile(profile)
            path = self.blob(blobs, color=color)
            self.append(log, rows(2, path.stat().st_size))
        self.assertEqual(self.result()["reason"], "indexeddb-profile-conflict")
        self.canvas([self.node, dict(self.node, type="text")])
        self.assertEqual(self.result()["reason"], "indexeddb-ambiguous-node")

    def test_corrupt_peer_prevents_match(self):
        log, blobs = self.profile()
        self.append(log, rows(2, self.blob(blobs).stat().st_size))
        other, _ = self.profile(2)
        other.write_bytes(other.read_bytes()[:-3])
        self.assertEqual(self.result()["reason"], "indexeddb-invalid-snapshot")

    def test_wrong_object_version_type_and_corrupt_image(self):
        log, blobs = self.profile()
        path = self.blob(blobs)
        changes = rows(2, path.stat().st_size)
        self.append(log, changes)
        for index, (key, value) in enumerate([(keys()[1], b"\1"), (keys()[0], b"\2plain string"),
                                               (keys()[2], changes[2][1] * 2)]):
            with self.subTest(index=index):
                self.append(log, changes, 30 + index * 8)
                self.append(log, [(key, value)], 34 + index * 8)
                self.assertEqual(self.result()["reason"], "indexeddb-invalid-blob")
        self.append(log, changes, 64)
        path.write_bytes(bytes(path.stat().st_size))
        self.assertEqual(self.result()["reason"], "indexeddb-invalid-blob")

    def test_missing_and_linked_files(self):
        log, blobs = self.profile()
        self.append(log, rows(2, len(png("red"))))
        self.assertEqual(self.result()["reason"], "indexeddb-invalid-blob")
        path = self.blob(blobs)
        (self.root / "alias").hardlink_to(path)
        self.assertEqual(self.result()["reason"], "indexeddb-invalid-blob")

    def test_live_compressed_table_then_wal_tombstone(self):
        log, blobs = self.profile()
        path = self.blob(blobs)
        sst = table(rows(2, path.stat().st_size))
        (log.parent / "000009.ldb").write_bytes(sst)
        with (log.parent / "MANIFEST-000001").open("ab") as stream:
            stream.write(physical(b"\7\0\x09" + idb.varint(len(sst)) + b"\0\0"))
        self.assertEqual(self.result()["path"], str(path))
        self.append(log, [(key, None) for key in keys()], 60)
        self.assertEqual(self.result()["reason"], "indexeddb-deleted")

    def test_manifest_missing_active_table_and_wal(self):
        log, _ = self.profile()
        with (log.parent / "MANIFEST-000001").open("ab") as stream:
            stream.write(physical(b"\7\0\x09\x20\0\0"))
        self.assertEqual(self.result()["reason"], "indexeddb-invalid-snapshot")
        (log.parent / "000009.ldb").write_bytes(bytes(32))
        self.assertEqual(self.result()["reason"], "indexeddb-invalid-snapshot")
        log.unlink()
        self.assertEqual(self.result()["reason"], "indexeddb-invalid-snapshot")


if __name__ == "__main__":
    unittest.main()
