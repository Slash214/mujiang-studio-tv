"""Exercise upstream APIs and independent offline copies using only freshly created media."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile

from backfill import publish
from backfill_api import private_api
from backfill_plan import DB, digest, file_hash, plan, require, tree_hash


def run(helper, root):
    before, export, applied, undone = [root / n for n in ("before", "origin", "applied", "undone")]
    before.mkdir()
    export.mkdir()
    (before / ".m13-offline-copy").touch()
    with private_api(helper, before) as api:
        with closing(sqlite3.connect(before / DB)) as db:
            scope = db.execute("select id from workspaces").fetchone()[0]
        api.request("PUT", "/canvas-projects/demo", {"project": {
            "id": "demo", "revision": 0, "title": "Demo", "connections": [], "nodes": [{
                "id": "n1", "type": "image", "title": "image", "position": {"x": 0, "y": 0},
                "width": 32, "height": 32, "metadata": {"assetId": "sample-image",
                "storageKey": f"image:{scope}:test", "content": ""}}]}})
    manifest = dict(version=1, origin="http://localhost:19091", scope=scope, folders=[dict(id="f", name="Fixtures")],
                    assets={"state": {"assets": []}}, drafts=None, blobs=[])
    samples = [("image", "png", "image/png", "color=c=red:s=32x32", ["-frames:v", "1"]),
               ("audio", "wav", "audio/wav", "sine=frequency=440:duration=0.1", []),
               ("video", "mp4", "video/mp4", "color=c=blue:s=32x32:d=0.2", ["-c:v", "libx264"])]
    for kind, ext, mime, input_filter, args in samples:
        key = f"{kind}:{scope}:test"
        src = root / f"sample.{ext}"
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", input_filter, *args, str(src)], check=True)
        sha = file_hash(src)
        target = export / sha
        src.rename(target)
        row = dict(key=key, sha256=sha, size=target.stat().st_size, mime=mime)
        manifest["blobs"].append(row)
        manifest["assets"]["state"]["assets"].append(dict(
            id="sample-" + kind, kind=kind, title=kind, tags=[], coverUrl="", folderId="f",
            createdAt="2026-01-01T00:00:00Z", updatedAt="2026-01-01T00:00:00Z",
            data={("dataUrl" if kind == "image" else "url"): "", "storageKey": key,
                  "width": 32, "height": 32, "mimeType": mime, "bytes": row["size"]}))
        if kind == "image":
            with private_api(helper, before) as api:
                existing = api.upload({**row, "kind": kind}, target)
    (export / "snapshot.json").write_text(json.dumps(manifest))
    browser_export = root / "from-indexeddb"
    browser_export.mkdir()
    subprocess.run(["node", str(Path(__file__).with_name("rehearse-origin.mjs")),
                    str(export), str(browser_export)], check=True)
    export = browser_export
    selected = ["sample-audio", "sample-video", "generation_removed", "removed-old"]
    p = plan(before, export, selected)
    require(set(p["assets"]) == {"sample-" + k for k, *_ in samples} and
            p["issues"] == [{"id": i, "reason": "deleted"} for i in ("generation_removed", "removed-old")],
            "unexpected plan or missing deletion evidence")
    require(p["assets"]["sample-audio"]["source"]["title"] == "Draft audio", "live draft missing")
    observed = json.loads((export / "snapshot.json").read_bytes())
    require(observed["scope"] == scope and observed["folders"] == manifest["folders"] and
            {r["key"] for r in observed["blobs"]} == {r["key"] for r in manifest["blobs"]} and
            observed["drafts"]["deletedGenerationIds"] == ["generation_removed"], "wrong origin scope or drafts")
    require(p["media"][f"image:{scope}:test"]["reuse"] == existing, "missing resource reuse")
    pid = digest(p)
    args = dict(export=export, selected=selected, executable=helper)
    receipt = publish("apply", before, applied, pid, **args)
    require(receipt == publish("apply", before, applied, pid, **args), "repeated apply differs")
    publish("rollback", before, undone, pid, applied=applied)
    require(tree_hash(undone / "data") == tree_hash(before), "rollback did not restore exact input")
    with private_api(helper, applied / "data") as api:
        # A later real canvas reference must survive an attempted rollback.
        api.request("PUT", "/canvas-projects/later", {"project": {"id": "later", "revision": 0,
                    "title": "later", "nodes": [{"id": "other", "type": "image",
                    "metadata": {"storageKey": "resource:" + existing}}], "connections": []}})
    try:
        publish("rollback", before, root / "unsafe", pid, applied=applied)
    except ValueError as exc:
        require("later changes" in str(exc), str(exc))
    else:
        raise AssertionError("unsafe rollback accepted")
    print(json.dumps(dict(planId=pid, migrated=3, reused=1, folders=1, canvasBindings=1,
                          draftUpserts=1, tombstones=2, foreignBlobsExcluded=3,
                          canvasRevisions=receipt["canvasRevisions"],
                          replay="verified", rollback="byte-identical", laterReference="protected")))


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="m13-rehearsal-") as temp:
        run(Path(sys.argv[1]).resolve(), Path(temp))
