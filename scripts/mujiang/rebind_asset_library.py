"""Resolve image nodes to existing resources from their owner's personal assets."""
from collections import defaultdict
from importlib import import_module
import json
from pathlib import Path, PureWindowsPath
import re

from PIL import Image

_suffix = re.compile(r"\.(png|jpe?g|webp|gif|bmp|tiff?|avif)$", re.I)


def _name(value):
    if isinstance(value, str):
        return _suffix.sub("", value.strip()).casefold()


def _index(db):
    by_name = defaultdict(set)
    rows = db.execute("""
        SELECT a.user_id, a.title, a.payload_json, rep.resource_id
        FROM assets a LEFT JOIN asset_versions v
          ON v.id=a.primary_version_id AND v.asset_id=a.id
        LEFT JOIN asset_representations rep ON rep.asset_version_id=v.id
          AND rep.media_type='image' AND rep.role='output'
        WHERE a.kind='image'
    """)
    for owner, title, raw, version_resource in rows:
        payload = json.loads(raw or "{}")
        data = payload.get("data")
        if not isinstance(data, dict):
            data = {}
        names = {_name(title)}
        for fields in (payload, data, payload.get("metadata") or {}):
            if not isinstance(fields, dict):
                continue
            for key in ("fileName", "filename", "originalName", "originalFilename", "originalFileName"):
                filename = fields.get(key)
                if isinstance(filename, str):
                    names.add(_name(PureWindowsPath(filename).name))
        refs = {ref for ref in (version_resource, data.get("resourceId"))
                if isinstance(ref, str) and ref}
        storage = data.get("storageKey")
        if isinstance(storage, str) and storage.startswith("resource:"):
            refs.add(storage[len("resource:"):])
        for url in (data.get("dataUrl"), data.get("url")):
            match = re.fullmatch(r"/api/resources/([\w-]+)/file", url or "") if isinstance(url, str) else None
            if match:
                refs.add(match[1])
        for name in names:
            if name:
                by_name[owner, name].update(refs or {None})
    return by_name


def _verify(db, root, node, resource):
    images = import_module("rebind-local-images")
    owner = node["owner"]
    row = db.execute("""
        SELECT object_key,size,mime_type,width,height FROM resources WHERE id=?
        AND user_id=? AND kind='image' AND provider='local' AND status='ready'
    """, (resource, owner)).fetchone()
    if not row:
        raise ValueError("asset-resource-unavailable")
    key, size, mime, width, height = row
    parts = key.split("/") if isinstance(key, str) else []
    if (len(parts) < 4 or parts[:3] != ["users", owner, "image"]
            or any(not p or p.rstrip(" .") != p or re.search(r'[<>:"\\|?*\x00-\x1f]', p)
                   or PureWindowsPath(p).is_reserved() for p in parts)):
        raise ValueError("asset-unsafe-path")
    path = root.joinpath(*parts)
    if images.guarded(path, base=root).st_size != size or size != node["bytes"]:
        raise ValueError("asset-size-conflict")
    digest, actual = images.inspect_image(path, base=root)
    if (actual != (node["mime"], node["width"], node["height"]) or actual[0] != mime
            or width not in (0, actual[1]) or height not in (0, actual[2])):
        raise ValueError("asset-image-conflict")
    expected = node.get("sha256")
    if expected is not None and (not isinstance(expected, str) or expected.lower() != digest):
        raise ValueError("asset-hash-conflict")
    return dict(status="matched", path=str(path), resource=resource, sha256=digest,
                evidence="personal-asset")


def load_sources(db, workspace, nodes):
    """Read an offline workspace using the caller's SQLite connection."""
    root = Path(workspace).absolute() / "resources"
    index = _index(db)
    result = {}
    for key, node in nodes.items():
        owner = node.get("owner")
        refs = index.get((owner, _name(node.get("title")))) if owner else None
        if not refs:
            result[key] = dict(status="unresolved", reason="asset-not-found")
        elif len(refs) != 1:
            result[key] = dict(status="conflict", reason="asset-resource-ambiguous")
        else:
            try:
                result[key] = _verify(db, root, node, next(iter(refs)))
            except (ValueError, OSError, SyntaxError, Image.DecompressionBombError) as err:
                reason = str(err) if str(err).startswith("asset-") else "asset-invalid-file"
                result[key] = dict(status="conflict", reason=reason)
    return result
