"""Resolve current image keys from offline Chrome localhost:13000 LevelDB snapshots.

Layout: snapshot_dir/<profile>/IndexedDB/http_localhost_13000.indexeddb.{leveldb,blob}.
Each immediate subdirectory is a separate Chrome or Electron snapshot.
The caller supplies a quiescent private copy and a read-only workspace SQLite connection.
No browser, network, recovery writes or third-party LevelDB bindings are used.
"""
from collections import Counter, defaultdict
import hashlib
from io import BytesIO
import os
from pathlib import Path
import re
import stat
import struct

from PIL import Image


ORIGIN = "http_localhost_13000.indexeddb"
LIMIT = 256 << 20


class Invalid(ValueError):
    pass


def require(condition):
    if not condition:
        raise Invalid("inconsistent or unsupported snapshot")


def checked(path):
    info = path.lstat()
    require(not stat.S_ISLNK(info.st_mode) and not getattr(info, "st_file_attributes", 0) & 1024)
    require(stat.S_ISDIR(info.st_mode) or (stat.S_ISREG(info.st_mode) and info.st_nlink == 1))
    return info


def read(path):
    before = checked(path)
    require(stat.S_ISREG(before.st_mode) and before.st_size <= LIMIT)
    with path.open("rb") as stream:
        require(os.path.samestat(os.fstat(stream.fileno()), before))
        data = stream.read(before.st_size + 1)
    after = checked(path)
    require(len(data) == before.st_size and os.path.samestat(before, after)
            and before.st_mtime_ns == after.st_mtime_ns and after.st_size == before.st_size)
    return data


class Cursor:
    def __init__(self, data):
        self.data = memoryview(data)
        self.pos = 0

    def take(self, size):
        start = self.pos
        self.pos += size
        require(0 <= size and self.pos <= len(self.data))
        return self.data[start:self.pos]

    def byte(self):
        return self.take(1)[0]

    def var(self):
        value = 0
        for shift in range(0, 64, 7):
            byte = self.byte()
            value |= (byte & 127) << shift
            if byte < 128:
                require(value < 1 << 64)
                return value
        raise Invalid("oversize varint")

    def field(self):
        return self.take(self.var())

    def string(self):
        return self.take(self.var() * 2).tobytes().decode("utf-16-be")

    def more(self):
        return self.pos < len(self.data)


def crc_entry(value):
    for _ in range(8):
        value = (value >> 1) ^ (0x82F63B78 if value & 1 else 0)
    return value


CRC_TABLE = tuple(map(crc_entry, range(256)))


def checksum(data):
    crc = 0xffffffff
    for byte in data:
        crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >> 8)
    crc ^= 0xffffffff
    return ((crc >> 15 | crc << 17) + 0xa282ead8) & 0xffffffff


def log_records(data):
    pending = None
    for start in range(0, len(data), 32768):
        block = Cursor(data[start:start + 32768])
        while len(block.data) - block.pos >= 7:
            crc, length, kind = struct.unpack("<IHB", block.take(7))
            payload = bytes(block.take(length))
            require(checksum(bytes([kind]) + payload) == crc)
            if kind == 1:
                require(pending is None)
                yield payload
            elif kind == 2:
                require(pending is None)
                pending = bytearray(payload)
            else:
                require(kind in (3, 4) and pending is not None)
                pending.extend(payload)
                if kind == 4:
                    yield pending
                    pending = None
        require(not any(block.data[block.pos:]) and (not block.more() or len(block.data) == 32768))
    require(pending is None)


def live_files(directory):
    current = read(directory / "CURRENT")
    require(re.fullmatch(rb"MANIFEST-[0-9]+\n", current))
    tables = {}
    log = prev = None
    comparator = None
    for record in log_records(read(directory / current.rstrip().decode("ascii"))):
        cur = Cursor(record)
        while cur.more():
            tag = cur.var()
            if tag == 1:
                comparator = bytes(cur.field())
                require(comparator == b"idb_cmp1")
            elif tag == 2:
                log = cur.var()
            elif tag == 9:
                prev = cur.var()
            elif tag in (3, 4):
                cur.var()
            elif tag == 5:
                cur.var()
                cur.field()
            elif tag == 6:
                tables.pop((cur.var(), cur.var()), None)
            elif tag == 7:
                level, number, size = cur.var(), cur.var(), cur.var()
                tables[level, number] = size
                cur.field()
                cur.field()
            else:
                raise Invalid("unsupported manifest")
    require(comparator and log is not None)
    for (_, number), size in tables.items():
        path = directory / f"{number:06d}.ldb"
        require(checked(path).st_size == size)
        yield path
    logs = sorted(p for p in directory.iterdir() if re.fullmatch(r"\d+\.log", p.name)
                  and (int(p.stem) >= log or int(p.stem) == prev))
    require(logs and (not log or any(int(p.stem) == log for p in logs))
            and (not prev or any(int(p.stem) == prev for p in logs)))
    yield from logs


def snappy(data):
    cur = Cursor(data)
    size = cur.var()
    require(size <= 64 << 20)
    out = bytearray()
    while cur.more():
        tag = cur.byte()
        kind, n = tag & 3, tag >> 2
        if kind == 0:
            if n >= 60:
                n = int.from_bytes(cur.take(n - 59), "little")
            require(len(out) + n + 1 <= size)
            out.extend(cur.take(n + 1))
        else:
            if kind == 1:
                offset, length = ((tag & 224) << 3) + cur.byte(), 4 + (n & 7)
            else:
                offset, length = int.from_bytes(cur.take(2 if kind == 2 else 4), "little"), n + 1
            require(0 < offset <= len(out) and len(out) + length <= size)
            start = len(out) - offset
            source = out[start:start + length]
            out.extend((source * ((length + len(source) - 1) // len(source)))[:length])
    require(len(out) == size)
    return out


def block_entries(data):
    require(len(data) >= 8)
    count = int.from_bytes(data[-4:], "little")
    require(0 < count <= (len(data) - 4) // 4)
    end = len(data) - 4 * (count + 1)
    restarts = struct.unpack_from(f"<{count}I", data, end)
    require(restarts[0] == 0 and tuple(sorted(set(restarts))) == restarts)
    cur = Cursor(memoryview(data)[:end])
    index = 0
    key = b""
    while cur.more():
        start = cur.pos
        shared, tail, size = cur.var(), cur.var(), cur.var()
        require(shared <= len(key))
        if index < count and start >= restarts[index]:
            require(start == restarts[index] and shared == 0)
            index += 1
        key = key[:shared] + cur.take(tail)
        yield key, cur.take(size)
    require(index == count or (not end and count == 1))


def table_records(data):
    require(len(data) >= 48 and data[-8:] == bytes.fromhex("57fb808b247547db"))
    footer = Cursor(data[-48:-8])

    def block(handle):
        offset, size = handle.var(), handle.var()
        end = offset + size
        require(end + 5 <= len(data) - 48)
        raw = memoryview(data)[offset:end + 1]
        require(checksum(raw) == int.from_bytes(data[end + 1:end + 5], "little"))
        require(raw[-1] in (0, 1))
        return snappy(raw[:-1]) if raw[-1] else raw[:-1]

    block(footer)  # metaindex
    index = block(footer)
    for _, handle in block_entries(index):
        cur = Cursor(handle)
        entries = block(cur)
        require(not cur.more())
        for internal, value in block_entries(entries):
            require(len(internal) >= 9)
            tag = int.from_bytes(internal[-8:], "little")
            require(tag & 255 in (0, 1))
            yield internal[:-8], tag >> 8, tag & 255, value


def wal_records(data):
    for record in log_records(data):
        cur = Cursor(record)
        seq, count = struct.unpack("<QI", cur.take(12))
        require(seq + count <= 1 << 56)
        for number in range(seq, seq + count):
            kind = cur.byte()
            require(kind in (0, 1))
            key = bytes(cur.field())
            yield key, number, kind, cur.field() if kind else b""
        require(not cur.more())


def selected(directory, wanted):
    live = {}
    for path in live_files(directory):
        records = wal_records if path.suffix == ".log" else table_records
        for key, seq, kind, value in records(read(path)):
            if key not in wanted:
                continue
            old = live.get(key)
            if old is None or seq > old[0]:
                live[key] = seq, kind, bytes(value)
            elif seq == old[0]:
                require((kind, value) == old[1:])
    return {k: value if kind else None for k, (_, kind, value) in live.items()}


def varint(num):
    result = bytearray()
    while num >= 128:
        result.append((num & 127) | 128)
        num >>= 7
    return bytes(result) + bytes([num])


def string(value):
    encoded = value.encode("utf-16-be")
    return varint(len(encoded) // 2) + encoded


def prefix(db, store, index):
    parts = [i.to_bytes(max(1, (i.bit_length() + 7) // 8), "little") for i in (db, store, index)]
    a, b, c = (len(part) - 1 for part in parts)
    require(a < 8 and b < 8 and c < 4)
    return bytes([a << 5 | b << 2 | c]) + b"".join(parts)


def unresolved(reason):
    return {"status": "unresolved", "reason": reason}


def external_object(data, exists, metadata):
    # Blink v21 trailer, V8 host object BlobIndex/FileIndex, external object zero.
    cur = Cursor(data)
    version = cur.var()
    require(exists and version == int.from_bytes(exists, "little") and version > 0)
    wire = Cursor(cur.take(len(cur.data) - cur.pos))
    require(bytes(wire.take(3)) == b"\xff\x15\xfe")
    offset, size = struct.unpack(">QI", wire.take(12))
    require(offset + size == len(wire.data) and size == 6)
    require(wire.byte() == 255 and wire.var() in (15, 16))
    require(wire.byte() == ord("\\"))
    tag = wire.byte()
    require(tag in (ord("i"), ord("e")) and wire.var() == 0 and wire.pos == offset)
    require(bytes(wire.take(size)) == b"\xa0\0\0\0\x01" + bytes([tag]))
    cur = Cursor(metadata)
    kind = cur.byte()
    require((kind, tag) in ((0, ord("i")), (1, ord("e"))))
    number, mime, length = cur.var(), cur.string(), cur.var()
    if kind == 1:
        cur.string()  # Filename is never used as a path.
        cur.var()
    require(not cur.more() and 0 < number < 1 << 63 and 0 < length <= LIMIT)
    require(not mime or mime.startswith("image/"))
    return number, mime, length


def image_entry(blob_dir, db_id, obj):
    number, mime, length = obj
    directory = blob_dir / f"{db_id:x}" / f"{(number >> 8) & 255:02x}"
    path = directory / f"{number:x}"
    for parent in (blob_dir, directory.parent, directory):
        require(stat.S_ISDIR(checked(parent).st_mode))
    require(checked(path).st_size == length)
    data = read(path)
    require(len(data) == length)
    with Image.open(BytesIO(data)) as image:
        require(not mime or Image.MIME.get(image.format) == mime)
        require(image.width * image.height <= Image.MAX_IMAGE_PIXELS)
        image.verify()
    with Image.open(BytesIO(data)) as image:
        image.load()
    return {"status": "matched", "path": str(path), "sha256": hashlib.sha256(data).hexdigest(),
            "evidence": "indexeddb-storage-key"}


def profile_entries(profile, keys):
    base = profile / "IndexedDB"
    directory = base / (ORIGIN + ".leveldb")
    for parent in (profile, base, directory):
        require(stat.S_ISDIR(checked(parent).st_mode))
    db_key = prefix(0, 0, 0) + b"\xc9" + string("http_localhost_13000@1") + string("infinite-canvas")
    raw_id = selected(directory, {db_key}).get(db_key)
    if raw_id is None:
        return {}
    require(0 < len(raw_id) <= 8)
    db_id = int.from_bytes(raw_id, "little")
    require(db_id > 0)
    store_key = prefix(db_id, 0, 0) + b"\xc8" + string("image_files")
    store = selected(directory, {store_key}).get(store_key)
    if store is None:
        return {}
    require(0 < len(store) <= 8)
    store_id = int.from_bytes(store, "little")
    require(store_id > 0)
    store_name = prefix(db_id, 0, 0) + b"\x32" + varint(store_id) + b"\x00"
    require(selected(directory, {store_name}).get(store_name) == "image_files".encode("utf-16-be"))
    records = {k: tuple(prefix(db_id, store_id, i) + b"\x01" + string(k) for i in (1, 2, 3))
               for k in keys}
    rows = selected(directory, {p for group in records.values() for p in group})
    result = {}
    for key, group in records.items():
        if all(p not in rows for p in group):
            continue
        data, exists, metadata = (rows.get(p) for p in group)
        if not any((data, exists, metadata)):
            result[key] = unresolved("indexeddb-deleted")
            continue
        try:
            require(data and exists and metadata)
            obj = external_object(data, exists, metadata)
            result[key] = image_entry(base / (ORIGIN + ".blob"), db_id, obj)
        except (ValueError, OSError, SyntaxError, Image.DecompressionBombError):
            result[key] = unresolved("indexeddb-invalid-blob")
    return result


def load_sources(db, snapshot_dir, nodes=None):
    """Resolve all current image keys, or only the supplied node/storageKey bindings."""
    if nodes is not None and not nodes:
        return {}, {"profiles": 0}
    root = Path(snapshot_dir).absolute()
    require(".." not in root.parts)
    for parent in (*reversed(root.parents), root):
        require(stat.S_ISDIR(checked(parent).st_mode))
    current = defaultdict(list)
    for canvas, node, kind, key in db.execute("""
        SELECT c.id,json_extract(n.value,'$.id'),json_extract(n.value,'$.type'),
               json_extract(n.value,'$.metadata.storageKey')
        FROM canvas_projects c,json_each(c.payload_json,'$.nodes') n
    """):
        if nodes is not None and (canvas, node) not in nodes:
            continue
        current[canvas, node].append(key if kind == "image" and isinstance(key, str)
                                     and key.startswith("image:") else None)
    stale = set()
    if nodes is not None:
        for target, metadata in nodes.items():
            group = current[target]
            if not group or (len(group) == 1 and group[0] != metadata["storageKey"]):
                stale.add(target)
    keys = {group[0] for target, group in current.items()
            if len(group) == 1 and group[0] and target not in stale}
    profiles = sorted(p for p in root.iterdir() if not stat.S_ISREG(p.lstat().st_mode))
    rows = defaultdict(list)
    stats = Counter(profiles=len(profiles))
    if keys:
        for profile in profiles:
            try:
                for key, entry in profile_entries(profile, keys).items():
                    rows[key].append(entry)
            except (OSError, ValueError):
                stats["invalidProfiles"] += 1
    result = {}
    for target, group in current.items():
        if not any(group) and nodes is None:
            continue
        matches = rows[group[0]] if group else []
        if target in stale:
            entry = unresolved("indexeddb-storage-key-changed")
        elif len(group) != 1 or not all(isinstance(i, str) and i for i in target):
            entry = unresolved("indexeddb-ambiguous-node")
        elif stats["invalidProfiles"] or not profiles:
            entry = unresolved("indexeddb-invalid-snapshot")
        elif not matches:
            entry = unresolved("indexeddb-key-absent")
        elif any(e["status"] != "matched" for e in matches):
            entry = next(e for e in matches if e["status"] != "matched")
        elif len({e["sha256"] for e in matches}) != 1:
            entry = unresolved("indexeddb-profile-conflict")
        else:
            entry = matches[0]
        result[target] = entry
        stats[entry.get("reason", "matched")] += 1
    return result, dict(stats)
