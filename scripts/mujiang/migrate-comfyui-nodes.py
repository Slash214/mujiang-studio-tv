"""Migrate the current canvas documents in an offline workspace rehearsal copy."""
import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile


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
                    raise ValueError("Conflicting workflow parameters on a canvas node")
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


def write_plan(path, value):
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as file:
        tmp = Path(file.name)
        try:
            json.dump(value, file)
            file.flush()
            os.fsync(file.fileno())
        except BaseException:
            file.close()
            tmp.unlink(missing_ok=True)
            raise
    try:
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def legacy_rollback(db, backup):
    entries = json.loads(backup.read_text(encoding="utf-8"))
    restored = 0
    for item in entries:
        current = db.execute("SELECT payload_json,revision FROM canvas_projects WHERE id=?",
                             (item["id"],)).fetchone()
        if current == (item["before"], item["revision"]):
            continue
        if not current or digest(current[0]) != item["afterHash"] or current[1] != item["revision"] + 1:
            raise ValueError("Legacy rollback conflict")
        db.execute("UPDATE canvas_projects SET payload_json=?,revision=? WHERE id=?",
                   (item["before"], item["revision"], item["id"]))
        restored += 1
    return restored


def companion(root, op, request=None):
    cmd = ["go", "run", "./cmd/mujiang-config-migration", str(root), op]
    result = subprocess.run(cmd, cwd=PRESETS.parents[2] / "backend", capture_output=True,
                            input=json.dumps(request or {}).encode())
    if result.returncode:
        if b"migration conflict" in result.stderr:
            raise ValueError("Migration conflict; inspect the offline copy")
        raise ValueError("Offline helper failed; check the Go/CGO toolchain and rehearsal files")
    return json.loads(result.stdout)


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
    if args.channel != "mujiang-comfyui":
        parser.error("The plugin channel ID is mujiang-comfyui")
    path = root / "open_ai_canvas.db"
    if path.is_symlink() or not path.is_file() or path.stat().st_nlink > 1:
        parser.error("Database must be an independent file inside the rehearsal")
    plan = root / "mujiang-comfyui-plan.json"
    backup = root / "mujiang-comfyui-originals.json"
    for file in (backup, plan, root / ".settings-key", root / "local-model-config.json",
                 root / "local-model-config.json.bak", Path(str(path) + "-wal"), Path(str(path) + "-shm"),
                 Path(str(path) + "-journal")):
        if file.is_symlink() or file.exists() and (not file.is_file() or file.stat().st_nlink > 1):
            parser.error("Expected independent rehearsal files")
    if backup.exists():
        if not args.rollback:
            parser.error("Roll back the legacy migration before creating a channel plan")
        with sqlite3.connect(path.as_uri() + "?mode=rw", uri=True) as db:
            db.execute("BEGIN IMMEDIATE")
            restored = legacy_rollback(db, backup)
        backup.unlink()
        print(json.dumps({"restoredCanvases": restored, "removedChannels": 0}))
        return
    state = None if args.rollback else companion(root, "inspect")
    if args.rollback or args.apply and state["Phase"] not in ("", "rolled"):
        action = "rollback" if args.rollback else "apply"
        result = companion(root, action)
        print(json.dumps({"phase": result["Phase"], "changedCanvases": result["ChangedCanvases"],
                          "changedChannels": result["ChangedChannels"]}))
        return
    config = state["Config"]
    workflows = preset_workflows().intersection(config["Models"])
    with sqlite3.connect(path.as_uri() + "?mode=ro", uri=True) as db:
        changes, report = migrate(db, args.channel, workflows)
    counts = {key: report[key] for key in ("scannedCanvases", "changedCanvases", "changedNodes", "skippedNodes")}
    counts.update(registeredModels=len(workflows), createChannels=int(config["Create"]),
                  updateChannels=int(not config["Create"] and config["BeforeHash"] != config["AfterHash"]))
    # The public plan contains no user-defined IDs, parameters, endpoints, or documents.
    check = {"config": config, "counts": counts, "canvasesHash": digest(json.dumps(report["canvases"]))}
    if args.dry_run:
        write_plan(plan, check)
    else:
        if json.loads(plan.read_text(encoding="utf-8")) != check:
            raise ValueError("Workspace changed since dry run")
        rows = [{"ID": c, "Revision": rev, "BeforeHash": digest(old), "After": new}
                for c, old, new, rev, _ in changes]
        result = companion(root, "apply", {"Config": config, "Rows": rows})
        counts["changedChannels"] = result["ChangedChannels"]
    print(json.dumps(counts))


if __name__ == "__main__":
    run()
