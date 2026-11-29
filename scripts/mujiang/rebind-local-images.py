"""Repair image bindings on a non-production workspace copy under the repository's .local.

Run with Python 3.11+, Pillow, Go and the backend's CGO toolchain.
Choose --workspace for each invocation. dry-run prints the planId required
by apply --plan-id PLAN_ID. rollback consumes the local transaction receipt.
Run on an offline, exclusively controlled copy with its complete resources tree.
"""
import argparse
from collections import defaultdict
from contextlib import closing, contextmanager
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import subprocess
import tempfile
import uuid

from PIL import Image

REPO = Path(__file__).absolute().parents[2]
ROOT = REPO / ".local" / "migration-rehearsal-images-fix"
REGISTERED_PRODUCTION = REPO / ".local" / "project-workbench-debug"
production_target = None
DB = ROOT / "open_ai_canvas.db"
JOURNAL = ROOT / "image-binding-rollback.json"
ID = re.compile(r"[\w-]{1,128}", re.ASCII)
HASH = re.compile(r"[a-fA-F0-9]{64}")
BLOB = re.compile(r"blob:https?://(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?/[a-fA-F0-9-]{36}")


def guarded(path, optional=False, *, base=None):
    if not path.is_relative_to(base or ROOT) or ".." in path.parts:
        raise ValueError("outside rehearsal")
    for part in (*reversed(path.parents), path):
        try:
            s = part.lstat()
        except FileNotFoundError:
            if optional and part == path:
                return
            raise
        if stat.S_ISLNK(s.st_mode) or getattr(s, "st_file_attributes", 0) & 1024:
            raise ValueError("linked path")
        if part != path and not stat.S_ISDIR(s.st_mode):
            raise ValueError("unexpected parent")
        if not stat.S_ISDIR(s.st_mode) and (not stat.S_ISREG(s.st_mode) or s.st_nlink != 1):
            raise ValueError("unsafe file")
    return s


def file_index(directory):
    guarded(directory)
    for path in sorted(directory.iterdir()):
        s = guarded(path)
        if stat.S_ISDIR(s.st_mode):
            yield from file_index(path)
        elif path.relative_to(ROOT / "resources").parts[0:1] == ("users",) and "image" in path.relative_to(ROOT / "resources").parts[2:3]:
            yield path, s.st_size


def inspect_image(path, *, base=None):
    before = guarded(path, base=base)
    with path.open("rb") as f:
        opened = os.fstat(f.fileno())
        if not os.path.samestat(before, opened) or opened.st_nlink != 1:
            raise ValueError("image replaced")
        with Image.open(f) as img:
            info = (Image.MIME.get(img.format), *img.size)
            img.verify()
        f.seek(0)
        digest = hashlib.file_digest(f, "sha256").hexdigest()
        after = guarded(path, base=base)
        if not os.path.samestat(opened, after) or (opened.st_size, opened.st_mtime_ns) != (after.st_size, after.st_mtime_ns):
            raise ValueError("image changed")
        return digest, info


def inventory_command(*operation):
    target = ["--production-target", str(production_target)] if production_target else [str(ROOT.relative_to(REPO / ".local"))]
    return ["go", "run", "./cmd/mujiang-image-inventory", *target, *operation]


def inventory():
    result = subprocess.run(inventory_command(), cwd=REPO / "backend",
                            check=True, stdout=subprocess.PIPE)
    records = defaultdict(list)
    for row in json.loads(result.stdout):
        if not ID.fullmatch(row["ID"]) or not ID.fullmatch(row["Owner"]):
            raise ValueError("invalid repository identity")
        records[row["Key"]].append(row)
    return records


def signature(db, cid):
    return db.execute("SELECT revision,sha(payload_json) FROM canvas_projects WHERE id=?", (cid,)).fetchone()


def change(db, cid, edits, undo=False):
    for e in edits:
        idx = e["index"]
        if type(idx) != int or idx < 0 or not ID.fullmatch(e["resource"]):
            raise ValueError("invalid edit")
        path = f"$.nodes[{idx}].metadata."
        key, content = "resource:" + e["resource"], "/api/resources/" + e["resource"] + "/file"
        if undo:
            key, content = e["key"], e["content"]
        db.execute("UPDATE canvas_projects SET payload_json=json_replace(payload_json,?,?,?,?) WHERE id=?",
                   (path + "storageKey", key, path + "content", content, cid))


def history_hashes(db, cid, owner, nid, key):
    return {h.lower() for h, in db.execute("""
        SELECT json_extract(n.value,'$.metadata.sha256')
        FROM canvas_snapshots s,json_each(s.payload_json,'$.nodes') n
        WHERE s.canvas_id=? AND s.user_id=? AND json_extract(n.value,'$.id')=?
        AND json_extract(n.value,'$.metadata.storageKey')=?""", (cid, owner, nid, key))
            if isinstance(h, str) and HASH.fullmatch(h)}


def external_source(entry, input_dir, size, shape, hashes):
    if entry.get("status") != "matched" or entry.get("evidence") not in ("comfy-history-first-frame", "indexeddb-storage-key", "original-filename", "personal-asset"):
        raise ValueError("history-unresolved")
    path = Path(entry.get("path") or "")
    digest = entry.get("sha256")
    if not path.is_absolute() or not isinstance(digest, str) or not HASH.fullmatch(digest):
        raise ValueError("invalid-source")
    digest = digest.lower()
    if hashes and hashes != {digest}:
        raise ValueError("source-hash-conflict")
    if guarded(path, base=input_dir).st_size != size:
        raise ValueError("source-size-conflict")
    actual, image = inspect_image(path, base=input_dir)
    if actual != digest or image != shape:
        raise ValueError("source-content-conflict")
    return path, digest


def equivalent_resource(candidates, candidate_ids, expected_shape, source):
    hashes = {digest for digest, _, _, _ in candidates}
    if len(hashes) != 1 or (source and source != hashes):
        return None
    rows = []
    for _, shape, matches, _ in candidates:
        if shape != expected_shape or not matches:
            return None
        for r in matches:
            if (not r.get("CreatedAt") or r["Width"] not in (0, shape[1])
                    or r["Height"] not in (0, shape[2])):
                return None
            rows.append(r)
    if len(rows) < 2 or {r["ID"] for r in rows} != candidate_ids:
        return None
    return min(rows, key=lambda r: (r["CreatedAt"], r["ID"]))


def plan(db, input_dir=None, mapping=None, imports=None):
    base = ROOT / "resources"
    files = defaultdict(list)
    for path, size in file_index(base):
        files[size].append(path)
    records = inventory()
    by_size = defaultdict(set)
    for key, rows in records.items():
        for r in rows:
            by_size[r["Owner"], r["Size"]].add(key)
    sql = """SELECT c.id,c.user_id,n.key,json_extract(n.value,'$.id'),json_extract(n.value,'$.type'),
        json_extract(n.value,'$.metadata.storageKey'),json_extract(n.value,'$.metadata.bytes'),
        json_extract(n.value,'$.metadata.mimeType'),json_extract(n.value,'$.metadata.naturalWidth'),
        json_extract(n.value,'$.metadata.naturalHeight'),json_extract(n.value,'$.metadata.sha256'),
        CASE WHEN json_extract(n.value,'$.metadata.content') GLOB 'blob:*'
             THEN json_extract(n.value,'$.metadata.content') END,
        EXISTS(SELECT 1 FROM assets a JOIN asset_versions v ON v.id=a.primary_version_id AND v.asset_id=a.id
               JOIN asset_representations rep ON rep.asset_version_id=v.id
               JOIN resources r ON r.id=rep.resource_id AND r.user_id=c.user_id AND r.status='ready'
               AND r.kind='image' WHERE a.user_id=c.user_id AND a.id=json_extract(n.value,'$.metadata.assetId'))
        FROM canvas_projects c,json_each(c.payload_json,'$.nodes') n ORDER BY c.id,n.key"""
    report = []
    changes = defaultdict(list)
    counts = dict.fromkeys(("matched", "ambiguous", "missing", "skipped", "newResources"), 0)
    for cid, owner, idx, nid, kind, key, size, mime, width, height, sha, content, bound in db.execute(sql):
        if not ID.fullmatch(cid) or not ID.fullmatch(nid):
            raise ValueError("invalid node identity")
        prefix = f"image:{owner}:"
        if bound or kind != "image" or not isinstance(key, str) or not key.startswith(prefix) or not ID.fullmatch(key[len(prefix):]) or not BLOB.fullmatch(content or ""):
            counts["skipped"] += 1
            continue
        source = history_hashes(db, cid, owner, nid, key)
        if sha is not None:
            if not isinstance(sha, str) or not HASH.fullmatch(sha):
                raise ValueError("invalid source hash")
            source.add(sha.lower())
        item = {"canvas": cid, "node": nid, "bytes": size}
        entry = (mapping or {}).get((cid, nid))
        external = None
        if entry and entry.get("status") != "matched" and "sourceRoot" in entry:
            reason = entry["reason"]
            outcome = "missing" if reason in ("source-key-not-found", "asset-not-found",
                "original-file-or-metadata-unmatched", "indexeddb-key-absent") else "ambiguous"
            counts[outcome] += 1
            report.append(dict(item, outcome=outcome, reason=reason))
            continue
        if entry and entry.get("status") == "unresolved" and entry.get("reason") == "no-bound-video-task":
            item["historyReason"] = entry["reason"]
            entry = None  # No history evidence; evaluate the independent local evidence.
        if entry is not None:
            source_root = entry.get("sourceRoot", input_dir)
            try:
                external, digest = external_source(entry, source_root, size, (mime, width, height), source)
            except (ValueError, OSError, Image.DecompressionBombError) as err:
                reason = str(err) if type(err) is ValueError else "invalid-source-file"
                if reason == "history-unresolved":
                    code = entry.get("reason", "")
                    if isinstance(code, str) and re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", code):
                        reason = code
                counts["ambiguous"] += 1
                report.append(dict(item, outcome="ambiguous", reason=reason))
                continue
            source.add(digest)
            item.update(sourceSHA256=digest, evidence=entry["evidence"])
            if entry["evidence"] == "personal-asset":
                owned_rows = records[external.relative_to(base).as_posix()]
                rid = entry["resource"]
                if not any(row["ID"] == rid and row["Owner"] == owner and row["Size"] == size and row["Mime"] == mime for row in owned_rows):
                    raise ValueError("asset resource changed during verification")
                changes[cid].append(dict(index=idx, resource=rid, key=key, content=content))
                counts["matched"] += 1
                report.append(dict(item, resource=rid, candidateSHA256=digest, outcome="matched"))
                continue
            if entry["evidence"] == "indexeddb-storage-key":
                item["storageKey"] = key
            elif entry["evidence"] == "original-filename":
                item["filename"] = external.name
            else:
                item["historySource"] = hashlib.sha256(os.fsencode(external.relative_to(input_dir))).hexdigest()
                item["frameField"] = entry.get("frameField", "LoadImage")
        candidates = []
        disk_keys = set()
        for path in files.get(size, []):
            obj = path.relative_to(base).as_posix()
            if not obj.startswith(f"users/{owner}/image/"):
                continue
            digest, shape = inspect_image(path)
            disk_keys.add(obj)
            rows = [r for r in records[obj] if r["Owner"] == owner and r["Size"] == size and r["Mime"] == shape[0]]
            candidates.append((digest, shape, rows, obj))
        # Include occupied keys and unavailable rows before choosing among ready rows.
        candidate_ids = {r[0] for r in db.execute("""
            SELECT id FROM resources WHERE (user_id=? AND size=? AND provider='local' AND kind='image')
            OR object_key IN (SELECT value FROM json_each(?))""", (owner, size, json.dumps(sorted(disk_keys))))}
        duplicate = len(candidates) > 1 or len(candidate_ids) > 1
        chosen = equivalent_resource(candidates, candidate_ids, (mime, width, height), source) if duplicate else None
        if duplicate and chosen is None:
            outcome = "ambiguous"
            item.update(reason="non-equivalent-or-incomplete-candidates", files=len(candidates),
                        distinctCandidateHashes=len({c[0] for c in candidates}), candidateRecords=len(candidate_ids),
                        readyRecords=sum(len(c[2]) for c in candidates))
        elif not candidates and not by_size[owner, size] and external is None:
            outcome = "missing"
        else:
            viable = [(digest, r["ID"]) for digest, shape, rows, _ in candidates
                      if shape == (mime, width, height) and (not source or source == {digest}) for r in rows]
            unique_bytes = len(candidates) == 1 and len(by_size[owner, size]) == 1
            independent = len(source) == 1
            orphan = None
            copied = False
            if chosen is not None:
                viable = [(candidates[0][0], chosen["ID"])]
                item.update(note="同内容重复记录", equivalentReadyRecords=len(candidate_ids), selectionRule="created_at ASC, id ASC",
                            selectedCreatedAt=chosen["CreatedAt"])
            if external and not viable and not any(c[0] in source for c in candidates) and by_size[owner, size] <= disk_keys:
                digest = next(iter(source))
                extensions = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}
                if mime in extensions and ID.fullmatch(owner):
                    obj = f"users/{owner}/image/rebind-{digest}.{extensions[mime]}"
                    candidates = [(digest, (mime, width, height), [], obj)]
                    copied = True
            exact = [c for c in candidates if source == {c[0]} and c[1] == (mime, width, height)]
            if independent and not viable and len(exact) == 1 and by_size[owner, size] <= disk_keys:
                digest, shape, _, obj = exact[0]
                occupied = db.execute("SELECT 1 FROM resources WHERE object_key=? LIMIT 1", (obj,)).fetchone()
                if not occupied and source == {digest} and shape == (mime, width, height):
                    rid = hashlib.sha256(json.dumps([owner, obj, digest]).encode()).hexdigest()[:32]
                    if not db.execute("SELECT 1 FROM resources WHERE id=?", (rid,)).fetchone():
                        orphan = dict(ID=rid, Owner=owner, Key=obj, Mime=mime, Size=size,
                                      Width=width, Height=height, SHA256=digest)
                        if copied:
                            orphan["Copy"] = True
                            imports[rid] = (external, source_root)
                        viable.append((digest, rid))
            if len(viable) == 1 and (chosen is not None or independent or unique_bytes) and by_size[owner, size] <= disk_keys:
                digest, rid = viable[0]
                outcome = "matched"
                item.update(resource=rid, candidateSHA256=digest,
                            evidence=entry["evidence"] if external else "source-sha256" if independent
                            else "same-content-ready-records" if chosen else "unique-size+image-header+owned-ready-record")
                changes[cid].append(dict(index=idx, resource=rid, key=key, content=content))
                if orphan:
                    item["registration"] = orphan
            else:
                outcome = "ambiguous"
                item.update(files=len(candidates), distinctCandidateHashes=len({d for d, _, _, _ in candidates}),
                            readyRecords=sum(len(rows) for _, _, rows, _ in candidates))
        counts[outcome] += 1
        report.append(dict(item, outcome=outcome))
    counts["newResources"] = len({n["resource"] for n in report if "registration" in n})
    return changes, {"canvases": db.execute("SELECT count(*) FROM canvas_projects").fetchone()[0],
                     "counts": counts, "nodes": report}


def rollback(db, receipt):
    for cid, r in receipt.items():
        now = list(signature(db, cid))
        if now == r["before"]:
            continue  # A previous attempt stopped before commit or after rollback.
        if now != r["after"]:
            raise ValueError("canvas changed since apply")
        change(db, cid, r["edits"], undo=True)
        db.execute("UPDATE canvas_projects SET revision=? WHERE id=?", (r["before"][0], cid))
        if list(signature(db, cid)) != r["before"]:
            raise ValueError("rollback digest mismatch")
    return {cid: r["before"] for cid, r in receipt.items()}


@contextmanager
def operation_lock():
    path = ROOT / "image-binding.lock"
    guarded(path, optional=True)
    with path.open("a+b") as handle:
        if not os.path.samestat(os.fstat(handle.fileno()), guarded(path)):
            raise ValueError("lock replaced")
        handle.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def main(mode, plan_id=None, input_dir=None, use_view=False, idb_snapshot=None, asset_library=False, source_dir=None):
    with operation_lock():
        if use_view and mode != "rollback":
            with tempfile.TemporaryDirectory(prefix="mujiang-first-frames-") as folder:
                return run(mode, plan_id, Path(folder), use_view=True)
        if mode != "rollback" and (idb_snapshot or asset_library or source_dir):
            return run(mode, plan_id, None, recovery=(asset_library, source_dir, idb_snapshot))
        return run(mode, plan_id, input_dir)


def persist_receipt(receipt):
    pending = JOURNAL.with_suffix(".tmp")
    guarded(pending, optional=True)
    with pending.open("w", encoding="utf-8") as out:
        json.dump(receipt, out)
        out.flush()
        os.fsync(out.fileno())
    os.replace(pending, JOURNAL)
    sync_directory(ROOT)


def sync_directory(path):
    if os.name != "nt":
        fd = os.open(path, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def publish_new(temp, dest):
    # All supported variants fail if the destination already exists.
    if os.name == "nt":
        os.rename(temp, dest)
    else:
        import ctypes
        import sys
        libc = ctypes.CDLL(None, use_errno=True)
        if sys.platform == "darwin":
            result = libc.renamex_np(os.fsencode(temp), os.fsencode(dest), 4)
        else:
            result = libc.renameat2(-100, os.fsencode(temp), -100, os.fsencode(dest), 1)
        if result != 0:
            raise OSError(ctypes.get_errno(), "exclusive publish failed")
    sync_directory(dest.parent)
    sync_directory(temp.parent)


def copy_paths(item):
    if not re.fullmatch(r"image-binding-[0-9a-f]{32}\.part", item["temp"]):
        raise ValueError("invalid staging receipt")
    if not re.fullmatch(r"users/[A-Za-z0-9_-]+/image/rebind-[0-9a-f]{64}\.(png|jpg|webp)", item["key"]):
        raise ValueError("invalid publication receipt")
    return ROOT / item["temp"], ROOT / "resources" / item["key"]


def publish_imports(transaction, imports):
    for record in transaction["Rows"]:
        if not record.get("Copy"):
            continue
        item = transaction["Copies"][record["ID"]]
        temp, dest = copy_paths(item)
        for parent in reversed(dest.parents):
            if parent.is_relative_to(ROOT) and not guarded(parent, optional=True):
                parent.mkdir()
        if guarded(dest, optional=True):
            raise ValueError("destination already exists")
        source, source_root = imports[record["ID"]]
        before = guarded(source, base=source_root)
        with source.open("rb") as src, temp.open("xb") as out:
            if not os.path.samestat(before, os.fstat(src.fileno())):
                raise ValueError("source replaced")
            st = os.fstat(out.fileno())
            item["identity"] = [st.st_dev, st.st_ino]
            persist_receipt(transaction)
            h = hashlib.sha256()
            while chunk := src.read(1024 * 1024):
                out.write(chunk)
                h.update(chunk)
            out.flush()
            os.fsync(out.fileno())
            if h.hexdigest() != record["SHA256"] or out.tell() != record["Size"]:
                raise ValueError("source changed during copy")
        publish_new(temp, dest)


def cleanup_imports(db, receipt, *, remove):
    for item in receipt.get("Copies", {}).values():
        temp, dest = copy_paths(item)
        st = guarded(dest, optional=True)
        if st:
            if [st.st_dev, st.st_ino] != item.get("identity") or inspect_image(dest)[0] != item["sha256"]:
                raise ValueError("published file changed; retaining file and receipt")
            if remove:
                if db.execute("SELECT 1 FROM resources WHERE object_key=? OR playback_object_key=? LIMIT 1",
                              (item["key"], item["key"])).fetchone():
                    raise ValueError("published object remains referenced")
                dest.unlink()
                sync_directory(dest.parent)
        staged = guarded(temp, optional=True)
        if remove and staged:
            if "identity" in item and [staged.st_dev, staged.st_ino] != item["identity"]:
                raise ValueError("staging file replaced")
            temp.unlink()
            sync_directory(temp.parent)


def repo_commit(db, version, receipt, undo):
    db.rollback()  # Discard the canvas preview before handing off the writer lock.
    command = inventory_command("mutate")
    with subprocess.Popen(command, cwd=REPO / "backend", stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          text=True, encoding="utf-8") as process:
        if process.stdout.readline().strip() != "locked":
            raise RuntimeError("resource transaction failed to acquire writer lock")
        if db.execute("PRAGMA data_version").fetchone()[0] != version:
            process.communicate()
            raise ValueError("database changed during writer handoff")
        process.communicate(json.dumps(dict(receipt, Undo=undo)))
        if process.returncode:
            raise ValueError("resource transaction refused; original state preserved")


def stamp(db, changes, result):
    value = [ROOT.name, guarded(DB).st_dev, guarded(DB).st_ino, changes, result,
             {cid: signature(db, cid) for cid in changes}]
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def run(mode, plan_id, input_dir, use_view=False, recovery=None):
    guarded(DB)
    for suffix in ("-wal", "-shm", "-journal"):
        guarded(Path(str(DB) + suffix), optional=True)
    guarded(JOURNAL, optional=True)
    with closing(sqlite3.connect(DB.as_uri() + "?mode=rw", uri=True, timeout=0)) as db, db:
        db.create_function("sha", 1, lambda s: hashlib.sha256(s.encode()).hexdigest())
        db.execute("BEGIN IMMEDIATE")
        version = db.execute("PRAGMA data_version").fetchone()[0]
        if mode == "rollback":
            guarded(JOURNAL)
            receipt = json.loads(JOURNAL.read_text("utf-8"))
            cleanup_imports(db, receipt, remove=False)
            canvases = receipt["Canvases"]
            already_before = all(list(signature(db, c)) == r["before"] for c, r in canvases.items())
            result = {"restored": rollback(db, canvases)}
            if receipt["Rows"] and not already_before:
                repo_commit(db, version, receipt, True)
            elif already_before and any(db.execute("SELECT 1 FROM resources WHERE id=?", (r["ID"],)).fetchone()
                                        for r in receipt["Rows"]):
                raise ValueError("canvas restored but registered resource still present")
            else:
                db.commit()
            db.execute("BEGIN IMMEDIATE")
            cleanup_imports(db, receipt, remove=True)
            # Another process cannot apply until the receipt has been removed.
            JOURNAL.unlink()
            return result
        imports = {}
        if recovery:
            from rebind_sources import recovery_sources
            mapping, stats = recovery_sources(db, ROOT, REPO / ".local", *recovery, inspect_image=inspect_image, guarded=guarded)
            changes, result = plan(db, mapping=mapping, imports=imports)
            result["sources"] = stats
            result["copiedFiles"] = len(imports)
        elif input_dir is None:
            changes, result = plan(db)
        else:
            input_dir = Path(input_dir).absolute()
            if input_dir.is_relative_to(ROOT) or ROOT.is_relative_to(input_dir) or not stat.S_ISDIR(guarded(input_dir, base=input_dir).st_mode):
                raise ValueError("select an external input directory")
            from comfy_history_source import load_sources
            mapping, stats = load_sources(db, input_dir, use_view=True) if use_view else load_sources(db, input_dir)
            changes, result = plan(db, input_dir, mapping, imports)
            result["historyCounts"] = stats
            result["copiedFiles"] = len(imports)
        result["planId"] = stamp(db, changes, result)
        if mode == "apply" and result["planId"] != plan_id:
            raise ValueError("plan ID missing or stale; run dry-run on this working copy")
        if mode == "apply" and changes:
            receipt = {}
            for cid, edits in changes.items():
                before = signature(db, cid)
                change(db, cid, edits)
                db.execute("UPDATE canvas_projects SET revision=revision+1 WHERE id=?", (cid,))
                after = signature(db, cid)
                db.execute("SAVEPOINT verify_rollback")
                change(db, cid, edits, undo=True)
                if signature(db, cid)[1] != before[1]:
                    raise ValueError("inverse would change original payload")
                db.execute("ROLLBACK TO verify_rollback")
                db.execute("RELEASE verify_rollback")
                receipt[cid] = dict(before=before, after=after, edits=edits)
            if JOURNAL.exists():
                raise ValueError("rollback receipt already exists")
            rows = {n["resource"]: n["registration"] for n in result["nodes"] if "registration" in n}
            transaction = dict(Canvases=receipt, Rows=list(rows.values()),
                               CreatedAt=datetime.now(timezone.utc).isoformat(), planId=plan_id)
            transaction["Copies"] = {rid: dict(key=rows[rid]["Key"], sha256=rows[rid]["SHA256"],
                                                temp=f"image-binding-{uuid.uuid4().hex}.part") for rid in imports}
            for item in transaction["Copies"].values():
                temp, _ = copy_paths(item)
                if guarded(temp, optional=True):
                    raise ValueError("staging name occupied")
            persist_receipt(transaction)
            publish_imports(transaction, imports)
            if rows:
                repo_commit(db, version, transaction, False)
            result["applied"] = {cid: [r["before"], r["after"]] for cid, r in receipt.items()}
        return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("dry-run", "apply", "rollback"))
    parser.add_argument("--workspace", type=Path, default=ROOT)
    parser.add_argument("--production-target", type=Path, help="explicitly allow only the registered production workspace")
    parser.add_argument("--plan-id")
    upstream = parser.add_mutually_exclusive_group()
    upstream.add_argument("--comfy-input", type=Path, help="read-only ComfyUI input directory for task history matching")
    upstream.add_argument("--comfy-view", action="store_true", help="use the local ComfyUI GET /view input endpoint")
    parser.add_argument("--asset-library", action="store_true", help="prefer existing resources in the owner's personal asset library")
    parser.add_argument("--source-dir", type=Path, help="directory with original images named after canvas nodes")
    parser.add_argument("--idb-snapshot", type=Path, help="fallback localhost:13000 IndexedDB snapshot under .local")
    args = parser.parse_args()
    if (args.comfy_view or args.comfy_input) and (args.asset_library or args.source_dir or args.idb_snapshot):
        parser.error("use either ComfyUI history or the asset library / original images / IndexedDB sources")
    ROOT = args.workspace.absolute()
    local = REPO / ".local"
    rule = "请选择仓库 .local 下的工作区子目录；不能使用 .local 本身、正式目录 .local/project-workbench-debug、默认数据目录及其子目录"
    production_target = args.production_target
    if production_target is not None:
        if not production_target.is_absolute() or production_target.resolve() != REGISTERED_PRODUCTION.resolve() or ROOT.resolve() != production_target.resolve():
            parser.error("--production-target 和 --workspace 必须同时指向登记的正式工作区绝对路径")
    elif not ROOT.is_relative_to(local) or ROOT == local or ".." in ROOT.parts or ROOT.is_relative_to(local / "project-workbench-debug"):
        parser.error(rule)
    # Check the desktop runtime's actual default location before creating even the operation lock.
    check = subprocess.run(inventory_command("validate"), cwd=REPO / "backend")
    if check.returncode:
        parser.exit(check.returncode)
    DB, JOURNAL = ROOT / "open_ai_canvas.db", ROOT / "image-binding-rollback.json"
    print(json.dumps(main(args.mode, args.plan_id, args.comfy_input, args.comfy_view, args.idb_snapshot, args.asset_library, args.source_dir), indent=2))
