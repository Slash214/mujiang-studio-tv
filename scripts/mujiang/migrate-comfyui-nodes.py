"""Migrate the current canvas documents in an offline workspace rehearsal copy."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import sqlite3


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


PRESETS = Path(__file__).resolve().parents[2] / "plugins/mujiang-comfyui/presets.json"


def preset_workflows():
    workflows = json.loads(PRESETS.read_text(encoding="utf-8"))["workflows"]
    ids = [workflow["id"] for workflow in workflows]
    if not ids or any(not isinstance(id_, str) or not id_.strip() for id_ in ids) or len(set(ids)) != len(ids):
        raise ValueError("Invalid workflow IDs in plugin presets")
    return set(ids)


def migrate(db, channel, workflow_ids):
    changes = []
    skipped = Counter()
    missing = 0
    scanned = 0
    for canvas, raw, revision in db.execute("SELECT id,payload_json,revision FROM canvas_projects ORDER BY id"):
        scanned += 1
        doc = json.loads(raw)
        nodes = []
        for node in doc["nodes"]:
            meta = node.get("metadata") or {}
            if meta.get("workflowProvider") != "comfyui":
                continue
            old = meta.get("comfyUIWorkflowId")
            if not isinstance(old, str) or not old.strip():
                missing += 1
                continue
            if old not in workflow_ids:
                skipped[old] += 1
                continue
            model = channel + "::" + old
            nodes.append({"node": node["id"], "before": old, "after": model})
            del meta["comfyUIWorkflowId"]
            meta["workflowProvider"] = "model"
            meta["model"] = model
            if meta.get("workflowParameters"):
                options = meta.setdefault("providerOptions", {}).setdefault("mujiang-comfyui", {})
                if "workflowParameters" in options and options["workflowParameters"] != meta["workflowParameters"]:
                    raise ValueError("Conflicting workflow parameters on node " + node["id"])
                options["workflowParameters"] = meta.pop("workflowParameters")
        if nodes:
            updated = json.dumps(doc, ensure_ascii=False, separators=(",", ":"))
            changes.append((canvas, raw, updated, revision, nodes))
    report = {"scannedCanvases": scanned, "changedCanvases": len(changes),
              "changedNodes": sum(len(change[4]) for change in changes),
              "skippedNodes": sum(skipped.values()) + missing,
              "skippedByWorkflowId": dict(sorted(skipped.items())),
              "skippedWithoutWorkflowId": missing,
              "canvases": [{"canvas": c, "beforeHash": digest(old), "afterHash": digest(new),
                            "revision": revision, "nodes": nodes}
                           for c, old, new, revision, nodes in changes]}
    return changes, report


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--channel", default="mujiang-comfyui")
    mode = parser.add_mutually_exclusive_group(required=True)
    for flag in ("dry-run", "apply", "rollback"):
        mode.add_argument("--" + flag, action="store_true")
    args = parser.parse_args()
    root = args.directory.resolve(strict=True)
    if root.parent.name != ".local" or not root.name.startswith("migration-rehearsal-"):
        parser.error("Use an offline copy in .local/migration-rehearsal-<date>")
    if not args.channel.strip() or "::" in args.channel:
        parser.error("Invalid channel ID")
    path = (root / "open_ai_canvas.db").resolve(strict=True)
    if path.parent != root or path.stat().st_nlink > 1:
        parser.error("Database must be an independent file inside the rehearsal")
    plan = root / "mujiang-comfyui-plan.json"
    backup = root / "mujiang-comfyui-originals.json"
    uri = path.as_uri() + ("?mode=ro" if args.dry_run else "?mode=rw")
    with sqlite3.connect(uri, uri=True) as db:
        db.execute("BEGIN" if args.dry_run else "BEGIN IMMEDIATE")
        if args.rollback:
            entries = json.loads(backup.read_text(encoding="utf-8"))
            for item in entries:
                current = db.execute("SELECT payload_json,revision FROM canvas_projects WHERE id=?",
                                     (item["id"],)).fetchone()
                if not current or digest(current[0]) != item["afterHash"] or current[1] != item["revision"] + 1:
                    raise ValueError("Canvas changed after migration, rollback cancelled")
                db.execute("UPDATE canvas_projects SET payload_json=?,revision=? WHERE id=?",
                           (item["before"], item["revision"], item["id"]))
            print(json.dumps({"restoredCanvases": len(entries)}))
            return
        changes, report = migrate(db, args.channel.strip(), preset_workflows())
        if args.dry_run:
            plan.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        elif changes:
            if json.loads(plan.read_text(encoding="utf-8")) != report:
                raise ValueError("Workspace changed since dry run")
            originals = [{"id": c, "before": old, "afterHash": digest(new), "revision": rev}
                         for c, old, new, rev, _ in changes]
            if backup.exists():
                if json.loads(backup.read_text(encoding="utf-8")) != originals:
                    raise ValueError("Existing rollback file belongs to another migration")
            else:
                with backup.open("x", encoding="utf-8") as file:
                    json.dump(originals, file, ensure_ascii=False)
            for canvas, _, new, rev, _ in changes:
                db.execute("UPDATE canvas_projects SET payload_json=?,revision=? WHERE id=?", (new, rev + 1, canvas))
        print(json.dumps(report, ensure_ascii=True))


if __name__ == "__main__":
    run()
