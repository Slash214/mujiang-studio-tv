"""Read first-frame evidence from successful local video tasks and ComfyUI history."""
from collections import Counter, defaultdict
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, ProxyHandler, build_opener
from uuid import UUID


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ValueError("unexpected redirect from local ComfyUI")


def read_history(prompt_id):
    # Query only IDs from this workspace. Never follow redirects or use a proxy.
    if str(UUID(prompt_id)) != prompt_id:
        raise ValueError("invalid provider request ID")
    url = "http://127.0.0.1:8188/history/" + prompt_id
    try:
        with build_opener(ProxyHandler({}), NoRedirect()).open(url, timeout=15) as response:
            data = response.read((32 << 20) + 1)
    except HTTPError as exc:
        if exc.code == 404:
            return {}
        raise
    if len(data) > 32 << 20:
        raise ValueError("history entry exceeds size limit")
    return json.loads(data).get(prompt_id, {})


def first_frame(record, prompt_id):
    status = record.get("status", {})
    prompt = record.get("prompt", [])
    if not status.get("completed") or status.get("status_str") != "success":
        return None
    if len(prompt) < 3 or prompt[1] != prompt_id or not isinstance(prompt[2], dict):
        return None
    graph = prompt[2]
    # Ignore disconnected preview graphs and reference-only LoadImage nodes.
    pending = [k for k in record.get("outputs", {}) if graph.get(k, {}).get("class_type") in
               ("SaveVideo", "VHS_VideoCombine")]
    visited, frames = set(), set()
    while pending:
        key = pending.pop()
        if key in visited:
            continue
        visited.add(key)
        node = graph[key]
        inputs = node["inputs"]
        for field, value in inputs.items():
            if not (isinstance(value, list) and len(value) == 2 and isinstance(value[0], str)
                    and type(value[1]) is int and value[0] in graph):
                continue
            pending.append(value[0])
            if (node["class_type"], field) in {("WanImageToVideo", "start_image"),
                                               ("WanFirstLastFrameToVideo", "start_image"),
                                               ("SVD_img2vid_Conditioning", "init_image")} and value[1] == 0:
                parent = graph[value[0]]
                if parent["class_type"] == "LoadImage":
                    frames.add((parent["inputs"].get("image"), "LoadImage"))
        if node["class_type"] == "MiniMaxH3Director":
            if not re.match(r"^(?:i2v|fl2v)\b", str(inputs.get("task_type", "")), re.I):
                return None
            timeline = json.loads(inputs["timeline_data"])
            segments = timeline.get("segments", [])
            if len(segments) != 1:
                return None
            for field in ("startImage", "genImage"):
                image = segments[0].get(field) or {}
                if image.get("subfolder") or image.get("type", "input") != "input":
                    return None
                for attr in ("imageFile", "fileName"):
                    if image.get(attr):
                        frames.add((image[attr], "MiniMaxH3Director.timeline_data"))
    return frames.pop() if len(frames) == 1 else None


def input_file(root, name):
    # Restrict paths to regular images beneath the specified input directory.
    # Windows alternate streams, traversal, UNC paths and junctions are rejected.
    if not isinstance(name, str) or "\\" in name or ":" in name:
        return None
    rel = PurePosixPath(name)
    if not rel.parts or rel.is_absolute() or any(p in ("", ".", "..") or p.rstrip(" .") != p
                                                for p in name.split("/")):
        return None
    if rel.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp"):
        return None
    path = root.joinpath(*rel.parts)
    try:
        for part in (*reversed(path.parents), path):
            s = part.lstat()
            if stat.S_ISLNK(s.st_mode) or getattr(s, "st_file_attributes", 0) & 1024:
                return None
        if not stat.S_ISREG(s.st_mode) or s.st_nlink != 1:
            return None
        with path.open("rb") as f:
            opened = os.fstat(f.fileno())
            if not os.path.samestat(s, opened):
                return None
            digest = hashlib.file_digest(f, "sha256").hexdigest()
            after = path.lstat()
            if not os.path.samestat(after, opened) or (after.st_size, after.st_mtime_ns) != (s.st_size, s.st_mtime_ns):
                return None
    except FileNotFoundError:
        return None
    return {"status": "matched", "path": str(path), "sha256": digest, "evidence": "comfy-history-first-frame"}


def view_input(root, name):
    """Download just the named input into the caller's private temporary directory."""
    rel = PurePosixPath(name)
    if (not name or "\\" in name or ":" in name or rel.is_absolute()
            or any(p in ("", ".", "..") or p.rstrip(" .") != p for p in name.split("/"))
            or rel.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp")):
        return None
    query = urlencode({"type": "input", "filename": rel.name, "subfolder": "/".join(rel.parts[:-1])})
    cached = hashlib.sha256(name.encode()).hexdigest() + rel.suffix.lower()
    path = root / cached
    if not path.exists():
        try:
            response = build_opener(ProxyHandler({}), NoRedirect()).open("http://127.0.0.1:8188/view?" + query, timeout=20)
        except HTTPError as exc:
            if exc.code == 404:
                return None
            raise
        pending = path.with_suffix(".part")
        try:
            with response, pending.open("xb") as out:
                while chunk := response.read(1 << 20):
                    if out.tell() + len(chunk) > 128 << 20:
                        raise ValueError("input exceeds size limit")
                    out.write(chunk)
            pending.rename(path)
        finally:
            pending.unlink(missing_ok=True)
    return input_file(root, cached)


def bindings(db, canvas, owner, node_id, task_id, operation):
    # Inspect only the video binding, single reference and same-document edges.
    # A snapshot from another run of the same node cannot authorize a binding.
    return db.execute("""
        WITH docs(doc) AS (
          SELECT payload_json FROM canvas_projects WHERE id=? AND user_id=?
          UNION ALL SELECT payload_json FROM canvas_snapshots WHERE canvas_id=? AND user_id=?
        )
        SELECT DISTINCT json_extract(i.value,'$.id'), json_extract(i.value,'$.metadata.storageKey'),
          json_extract(v.value,'$.metadata.taskProviderRequestId')
        FROM docs,json_each(doc,'$.nodes') v,json_each(doc,'$.connections') e,json_each(doc,'$.nodes') i
        WHERE json_extract(v.value,'$.type')='video' AND json_extract(v.value,'$.id')=?
          AND (json_extract(v.value,'$.metadata.taskId')=? OR
               (?<>'' AND json_extract(v.value,'$.metadata.taskClientOperationId')=?))
          AND coalesce(nullif(json_extract(v.value,'$.metadata.taskId'),''),?)=?
          AND coalesce(nullif(json_extract(v.value,'$.metadata.taskClientOperationId'),''),?)=?
          AND json_extract(e.value,'$.toNodeId')=? AND json_extract(e.value,'$.fromNodeId')=json_extract(i.value,'$.id')
          AND json_extract(i.value,'$.type')='image' AND json_array_length(v.value,'$.metadata.references')=1
          AND json_extract(v.value,'$.metadata.references[0]')=json_extract(i.value,'$.metadata.storageKey')
        """, (canvas, owner, canvas, owner, node_id, task_id, operation, operation, task_id, task_id,
              operation, operation, node_id)).fetchall()


def load_sources(db, input_dir, *, use_view=False):
    root = Path(input_dir).absolute()
    if not root.is_dir():
        raise ValueError("ComfyUI input directory not found")
    current = {}
    owned = {}
    for c, owner, n, k in db.execute("""
        SELECT c.id,c.user_id,json_extract(n.value,'$.id'),json_extract(n.value,'$.metadata.storageKey')
        FROM canvas_projects c,json_each(c.payload_json,'$.nodes') n
        WHERE json_extract(n.value,'$.type')='image' AND json_extract(n.value,'$.metadata.storageKey') LIKE 'image:%'
        """):
        current[c, n] = k
        owned[c, n] = owner
    candidates = defaultdict(list)
    stats = Counter()
    tasks = db.execute("""
        SELECT project_id,user_id,id,coalesce(client_operation_id,''),provider_request_id,
               json_extract(input_json,'$.metadata.nodeId')
        FROM tasks WHERE type='canvas_video' AND status='succeeded'
          AND json_extract(input_json,'$.metadata.workflowProvider')='comfyui'
        """)
    for canvas, owner, task, operation, prompt_id, video in tasks:
        stats["videoTasks"] += 1
        rows = bindings(db, canvas, owner, video, task, operation)
        keys = {(canvas, node) for node, key, _ in rows if current.get((canvas, node)) == key}
        if rows and (len({(n, k) for n, k, _ in rows}) != 1 or len(keys) != 1):
            stats["unlinkedTasks"] += 1
            continue
        frame = None
        reason = "history-frame-unresolved"
        if prompt_id and all(not saved or saved == prompt_id for _, _, saved in rows):
            try:
                if str(UUID(prompt_id)) != prompt_id:
                    raise ValueError("invalid provider request ID")
                record = read_history(prompt_id)
                ref = first_frame(record, prompt_id)
                if ref:
                    match = re.fullmatch(r"reference-(image-[\w-]+)\.(?:png|jpe?g|webp)", PurePosixPath(ref[0]).name, re.ASCII)
                    named = (canvas, match[1]) if match else None
                    if named and keys and named not in keys:
                        raise ValueError("filename contradicts canvas binding")
                    if not keys and named and owned.get(named) == owner:
                        keys = {named}
                    if not keys:
                        stats["unlinkedTasks"] += 1
                        continue
                    frame = view_input(root, ref[0]) if use_view else input_file(root, ref[0])
                    if frame:
                        frame["frameField"] = ref[1]
                    reason = "history-input-file-unavailable"
            except (ValueError, KeyError, IndexError, TypeError):
                reason = "invalid-history-frame"
        if keys:
            candidates[next(iter(keys))].append(frame or {"status": "unresolved", "reason": reason})
        else:
            stats["unlinkedTasks"] += 1
    result = {}
    for key in current:
        evidence = candidates.get(key, [])
        if not evidence:
            entry = {"status": "unresolved", "reason": "no-bound-video-task"}
        elif any(e["status"] != "matched" for e in evidence):
            entry = next(e for e in evidence if e["status"] != "matched")
        elif len({e["sha256"] for e in evidence}) != 1:
            entry = {"status": "unresolved", "reason": "conflicting-inputs-across-tasks"}
        else:
            entry = evidence[0]
        result[key] = entry
        stats[entry.get("reason", "linkedFrames")] += 1
    return result, dict(stats)
