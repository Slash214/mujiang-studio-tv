"""Select personal assets, named original images, then exact IndexedDB storage keys."""
from collections import Counter, defaultdict
from pathlib import Path
import stat


def targets(db):
    rows = db.execute("""
        SELECT c.id, json_extract(n.value,'$.id'), c.user_id, json_extract(n.value,'$.title'),
          json_extract(n.value,'$.metadata.storageKey'), json_extract(n.value,'$.metadata.bytes'),
          json_extract(n.value,'$.metadata.mimeType'), json_extract(n.value,'$.metadata.naturalWidth'),
          json_extract(n.value,'$.metadata.naturalHeight'), json_extract(n.value,'$.metadata.sha256'),
          json_extract(n.value,'$.metadata.assetId')
        FROM canvas_projects c,json_each(c.payload_json,'$.nodes') n
        WHERE json_extract(n.value,'$.type')='image'
          AND json_extract(n.value,'$.metadata.content') LIKE 'blob:%'
          AND json_extract(n.value,'$.metadata.storageKey') LIKE 'image:%'
        """)
    fields = ("owner", "title", "storageKey", "bytes", "mime", "width", "height", "sha256", "assetId")
    return {(canvas, node): dict(zip(fields, data)) for canvas, node, *data in rows}


def named_originals(nodes, root, inspect_image, guarded):
    index = defaultdict(list)
    dirs = [root]
    while dirs:
        for path in sorted(dirs.pop().iterdir()):
            if path.is_dir():
                guarded(path, base=root)
                dirs.append(path)
            elif path.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp"):
                guarded(path, base=root)
                index[path.name].append(path)
                index[path.stem].append(path)
    result = {}
    for key, node in nodes.items():
        matches = []
        for path in index.get(node["title"], []):
            if path.stat().st_size != node["bytes"]:
                continue
            digest, shape = inspect_image(path, base=root)
            if shape == (node["mime"], node["width"], node["height"]) and (
                    not node["sha256"] or digest == str(node["sha256"]).lower()):
                matches.append((path, digest))
        if len(matches) == 1:
            path, digest = matches[0]
            result[key] = dict(status="matched", evidence="original-filename", path=str(path), sha256=digest)
        else:
            reason = "original-filename-ambiguous" if matches else "original-file-or-metadata-unmatched"
            result[key] = {"status": "unresolved", "reason": reason}
    return result


def recovery_sources(db, workspace, local, use_library, originals, snapshot, *, inspect_image, guarded):
    remaining = targets(db)
    mapping = {}
    stats = {}
    requested = [("assetLibrary", workspace / "resources")] if use_library else []
    if originals:
        requested.append(("originalFiles", Path(originals).absolute()))
    if snapshot:
        requested.append(("indexedDB", Path(snapshot).absolute()))
    for name, root in requested:
        if not remaining:
            stats[name] = {"checked": 0, "matched": 0}
            continue
        if name != "assetLibrary" and (root.is_relative_to(workspace) or workspace.is_relative_to(root)):
            raise ValueError("source must be separate from the workspace copy")
        if not stat.S_ISDIR(guarded(root, base=local if name == "indexedDB" else root).st_mode):
            raise ValueError("expected a source directory")
        if name == "assetLibrary":
            from rebind_asset_library import load_sources
            found = load_sources(db, workspace, remaining)
        elif name == "originalFiles":
            found = named_originals(remaining, root, inspect_image, guarded)
        else:
            from idb_snapshot import load_sources
            found, _ = load_sources(db, root, remaining)
        checked = len(remaining)
        reasons = Counter()
        for key in list(remaining):
            evidence = found.get(key, {"status": "unresolved", "reason": "source-key-not-found"})
            mapping[key] = dict(evidence, sourceRoot=root)
            if evidence["status"] == "matched":
                del remaining[key]
            else:
                reasons[evidence["reason"]] += 1
        stats[name] = {"checked": checked, "matched": checked - len(remaining), "unresolved": dict(reasons)}
    return mapping, stats
