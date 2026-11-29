"""Deterministic reconciliation of an offline workspace copy and one origin snapshot."""
from collections import defaultdict
from contextlib import closing
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import stat

KINDS = {"image", "audio", "video"}
DB = "open_ai_canvas.db"


def require(test, message):
    if not test:
        raise ValueError(message)


def digest(value):
    data = json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    return hashlib.sha256(data).hexdigest()


def checked(path):
    for p in (path, *path.parents):
        s = p.lstat()
        require(not stat.S_ISLNK(s.st_mode) and not getattr(s, "st_file_attributes", 0) & 1024,
                f"linked path: {p.name}")
    require(path.is_dir() or (path.is_file() and path.stat().st_nlink == 1), "unsafe file")
    return path


def file_hash(path):
    with checked(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def tree_hash(root):
    def entries(directory):
        for p in sorted(directory.iterdir()):
            checked(p)
            if p.is_dir():
                yield from entries(p)
            else:
                yield (p.relative_to(root).as_posix(), file_hash(p))
    return digest(list(entries(checked(root))))


def grouped(rows, key):
    groups = defaultdict(list)
    for row in rows:
        groups[row[key]].append(row)
    return groups


def plan(copy, export, selected):
    checked(copy / DB)
    require((copy / ".m13-offline-copy").is_file(), "missing offline-copy marker")
    for suffix in ("-wal", "-shm", "-journal"):
        require(not (copy / (DB + suffix)).exists(), "checkpoint and close the copy first")
    base = tree_hash(copy)
    manifest = json.loads(checked(export / "snapshot.json").read_bytes())
    require(manifest["version"] == 1 and manifest["origin"] and manifest["scope"], "invalid export")
    with closing(sqlite3.connect((copy / DB).as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
        db.row_factory = sqlite3.Row
        owners = list(db.execute("select id from workspaces"))
        require(len(owners) == 1 and owners[0][0] == manifest["scope"], "workspace scope mismatch")
        owner = owners[0][0]
        remote = {}
        for r in db.execute("select id,folder_id,payload_json from assets where user_id=?", (owner,)):
            record = json.loads(r["payload_json"])
            require(record.get("id") == r["id"], "inconsistent existing asset identity")
            if r["folder_id"]:
                record["folderId"] = r["folder_id"]
            else:
                record.pop("folderId", None)
            remote[r["id"]] = record
        remote_folders = list(db.execute("select id,name from asset_folders where user_id=?", (owner,)))
        resource_rows = list(db.execute("select id,kind,size,object_key from resources where user_id=? "
                                        "and provider='local' and status='ready' order by id", (owner,)))
        refs = {r[0] for r in db.execute("select l.asset_id from project_asset_links l join projects p "
                                         "on p.id=l.project_id where p.user_id=?", (owner,))}
        nodes = []
        for r in db.execute("select id,revision,payload_json from canvas_projects where user_id=? order by id", (owner,)):
            for n in json.loads(r["payload_json"]).get("nodes", []):
                meta = n.get("metadata") or {}
                if isinstance(meta.get("assetId"), str):
                    refs.add(meta["assetId"])
                k = meta.get("storageKey", "")
                if n.get("type") in KINDS and k and not k.startswith("resource:"):
                    nodes.append(dict(canvas=r["id"], revision=r["revision"], node=n["id"], kind=n["type"], key=k,
                                      bytes=meta.get("bytes"), mime=meta.get("mimeType"),
                                      content=meta.get("content") or ""))
    doc = manifest["assets"] or {"state": {"assets": []}}
    drafts = manifest["drafts"] or {}
    revisions = drafts.get("drafts", {})
    deleted = set(doc.get("tombstones", {}).get("assets", {})) | set(drafts.get("deletedGenerationIds", []))
    deleted.update(k for k, v in revisions.items() if v["kind"] == "delete")
    local = grouped(doc["state"]["assets"], "id")
    blobs = grouped(manifest["blobs"], "key")
    folders = grouped(manifest["folders"], "id")
    names = defaultdict(list)
    for folder in manifest["folders"]:
        names[folder["name"].strip().casefold()].append(folder["id"])
    selected = set(selected)
    assets, media, issues, folder_map = {}, {}, [], {}

    def issue(identity, why):
        issues.append({"id": identity, "reason": why})

    def resolve(key, kind, expected_bytes=None, expected_mime=None):
        parts = key.split(":")
        if len(parts) < 3 or ":".join(parts[1:-1]) != owner or not parts[-1]:
            issue(key, "media key belongs to another or unknown workspace")
            return False
        rows = blobs.get(key, [])
        if len(rows) != 1:
            issue(key, "missing or ambiguous blob")
            return False
        row = rows[0]
        if expected_bytes and expected_bytes != row["size"]:
            issue(key, "stored byte length conflicts with blob")
            return False
        if expected_mime and expected_mime != "application/octet-stream" and expected_mime != row["mime"]:
            issue(key, "stored MIME conflicts with blob")
            return False
        if key in media:
            if media[key]["kind"] != kind:
                issue(key, "conflicting media kind")
                return False
            return True
        sha = row["sha256"]
        require(re.fullmatch("[a-f0-9]{64}", sha), "invalid blob digest")
        path = export / sha
        if not path.exists():
            issue(key, "missing blob file")
            return False
        require(file_hash(path) == sha and row["size"] == path.stat().st_size, "blob digest/size mismatch")
        if not row["mime"].startswith(kind + "/") or not row["size"]:
            issue(key, "media type or size mismatch")
            return False
        candidates = []
        for r in resource_rows:
            if (r["kind"], r["size"]) != (kind, row["size"]):
                continue
            file = copy / "resources" / r["object_key"]
            require(file.resolve().is_relative_to(copy / "resources"), "invalid resource path")
            if file.is_file() and file_hash(file) == sha:
                candidates.append(r["id"])
        media[key] = dict(kind=kind, sha256=sha, mime=row["mime"], size=row["size"],
                          reuse=candidates[0] if candidates else None)
        return True

    bound = []
    for node in nodes:
        content = node.pop("content")
        if content and not content.startswith("blob:"):
            issue(node["node"], "canvas already has independent content; inspect manually")
            continue
        if resolve(node["key"], node["kind"], node.pop("bytes"), node.pop("mime")):
            bound.append(node)
    for aid in sorted(set(local) | selected | refs | set(revisions) | set(remote)):
        rows = local.get(aid, [])
        if aid in deleted:
            issue(aid, "deleted")
            continue
        if aid in revisions and revisions[aid]["kind"] == "upsert":
            draft = revisions[aid].get("asset")
            if not draft or draft.get("id") != aid:
                issue(aid, "invalid draft")
                continue
            rows = [draft]
        existing = remote.get(aid)
        if existing:
            if existing.get("kind") not in KINDS:
                continue
            old_key = existing.get("data", {}).get("storageKey", "")
            if old_key.startswith("resource:") or not old_key:
                if aid in selected:
                    issue(aid, "existing canonical asset")
                continue
            rows = [existing]
        elif aid not in selected and aid not in refs:
            issue(aid, "unreferenced; explicit selection required")
            continue
        if len(rows) != 1:
            issue(aid, "missing or ambiguous asset")
            continue
        asset = rows[0]
        kind, key = asset["kind"], asset.get("data", {}).get("storageKey")
        if kind not in KINDS or not key:
            issue(aid, "unsupported asset or missing local key")
            continue
        folder = asset.get("folderId")
        if folder:
            current = next((r for r in remote_folders if r["id"] == folder), None)
            source = folders.get(folder, [])
            if existing and current:
                folder_map[folder] = dict(reuse=folder, name=current["name"])
            elif len(source) == 1 and len(names[source[0]["name"].strip().casefold()]) == 1:
                name = source[0]["name"].strip()
                matches = [r for r in remote_folders if r["name"].casefold() == name.casefold()]
                if not name or (current and current["name"] != name) or len(matches) > 1:
                    issue(aid, "ambiguous folder")
                    continue
                folder_map[folder] = dict(reuse=matches[0]["id"] if matches else None, name=name)
            else:
                issue(aid, "missing or ambiguous folder")
                continue
        if resolve(key, kind, asset["data"].get("bytes"), asset["data"].get("mimeType")):
            if kind != "image" and str(asset.get("coverUrl", "")).startswith("blob:"):
                issue(aid, "temporary cover has no persistent key; main media only")
            assets[aid] = dict(key=key, folder=folder, source=asset)
    folder_map = {k: v for k, v in folder_map.items() if any(a["folder"] == k for a in assets.values())}
    result = dict(version=2, sourceName=digest(str(copy.resolve())), base=base,
                  snapshot=digest(manifest), origin=manifest["origin"], scope=owner,
                  selected=sorted(selected), assets=assets, media=media, folders=folder_map,
                  nodes=bound, issues=issues)
    require(tree_hash(copy) == base, "copy changed during planning")
    return result
