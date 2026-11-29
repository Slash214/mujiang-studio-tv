"""Plan/apply/undo Jiwang project cards and approved ElevenLabs voices on the demo copy."""
import argparse
from contextlib import closing
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
NAMES = "归容 柳沐瑶 风清雁 江寒 许尽欢 萧然 云谦 乌笠 云笙 阿蒲 金簪 淮朝 风怜 旁白".split()
TABLES = set(("projects workflow_template_versions workflow_instances workflow_step_instances assets "
              "asset_versions asset_representations project_asset_links project_asset_folders voice_profiles "
              "character_voice_bindings canvas_projects").split())


def digest(raw):
    return hashlib.sha256(raw.encode()).hexdigest()


def pack(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def read_map(path):
    voices = {}
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        cells = [s.strip() for s in line.strip("|").split("|")]
        if cells[0] not in NAMES:
            continue
        if len(cells) < 3 or not re.fullmatch(r"`[A-Za-z0-9]{20}`", cells[2]) or cells[0] in voices:
            raise ValueError("确认表中的声音 ID 无效或角色重复")
        voices[cells[0]] = cells[2][1:-1]
    if set(voices) != set(NAMES) or len(set(voices.values())) != len(NAMES):
        raise ValueError("需要 14 个明确且不同的已确认音色")
    return voices


def plan_for(db, args, dbpath):
    row = db.execute("select user_id,project_id,payload_json,revision from canvas_projects where id=?",
                     (args.canvas,)).fetchone()
    if not row or not row[0]:
        raise ValueError("找不到目标画布或所有者")
    user, project, raw, revision = row
    doc = json.loads(raw)
    nodes = doc["nodes"]
    if doc["id"] != args.canvas or doc.get("projectId", "") != (project or ""):
        raise ValueError("画布项目归属不一致")
    names = NAMES[:12] if args.stage == "A" else NAMES
    missing_images = []
    for name in NAMES[:12]:
        images = [n for n in nodes if n["type"] == "image" and n["title"] == "角色_" + name]
        if len(images) != 1:
            raise ValueError(f"缺失或重复的角色图片 {name}")
        image = images[0]
        storage = (image.get("metadata") or {}).get("storageKey")
        if not isinstance(storage, str) or not storage.startswith("resource:") or not storage[9:].strip():
            missing_images.append({"role": name, "nodeId": image["id"]})
    voices = {}
    if args.stage == "A":
        if project or db.execute("select 1 from projects where user_id=? and name='既往'", (user,)).fetchone():
            raise ValueError("已有项目或画布关联，不能重复建档")
    else:
        if not project or not args.confirmed_map:
            raise ValueError("B 步需要已建档的项目与已确认对照表")
        voices = read_map(args.confirmed_map)
    return dict(Stage=args.stage, Canvas=args.canvas, Project=project or "", User=user,
                Digest=digest(raw), Revision=revision, Names=names, Voices=voices, Database=str(dbpath),
                missingImages=missing_images,
                imageAction="先运行 rebind-local-images 修复服务端图片引用，再重新 dry-run" if missing_images else None)


def write_new(path, raw):
    if path.exists():
        if path.read_text(encoding="utf-8") != raw:
            raise ValueError("已有不同的计划文件")
        return
    with path.open("x", encoding="utf-8") as file:
        file.write(raw)


def changes(receipt):
    result = {}
    for event in json.loads(receipt.read_text(encoding="utf-8")):
        table = event["Name"]
        old = json.loads(event["Old"]) if event["Old"] else None
        new = json.loads(event["New"]) if event["New"] else None
        if table not in TABLES:
            raise ValueError("未知撤回表")
        key = (table, (new or old)["id"])
        initial = result.get(key, (old, None))[0]
        result[key] = (initial, new)
    if not result:
        raise ValueError("回执为空")
    return result


def equal(table, a, b):
    if a is None or b is None:
        return a is b
    if table == "canvas_projects":
        # A nested B rollback advances the canvas CAS revision.
        return all(a[k] == b[k] for k in b if k not in ("revision", "updated_at"))
    return a == b


def state(db, delta):
    current = {}
    for table, id_ in delta:
        record = db.execute(f'SELECT * FROM "{table}" WHERE id=?', (id_,)).fetchone()
        current[(table, id_)] = dict(record) if record else None
    for i, label in [(1, "applied"), (0, "before")]:
        if all(equal(k[0], current[k], values[i]) for k, values in delta.items()):
            return label
    raise ValueError("相关记录发生变化，已停止写入")


def check_new_references(db, delta):
    owned = {(table, id_) for (table, id_), (old, new) in delta.items() if old is None and new}
    ids = {id_ for _, id_ in owned}
    if not ids:
        return
    params = ",".join("?" for _ in ids)
    for (table,) in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"):
        cols = [r["name"] for r in db.execute("SELECT name FROM pragma_table_info(?)", (table,))]
        refs = [c for c in cols if c.endswith("_id")]
        if not refs or not re.fullmatch(r"\w+", table):
            continue
        for col in refs:
            # Only compare reference columns, never retrieve configuration values.
            select = "id" if "id" in cols else "rowid"
            for (ref,) in db.execute(f'SELECT {select} FROM "{table}" WHERE "{col}" IN ({params})', tuple(ids)):
                if (table, ref) not in delta:
                    raise ValueError(f"{table} 仍引用本计划的记录，请保留项目或先解除引用")
    for row in db.execute("SELECT id,payload_json FROM canvas_projects"):
        if ("canvas_projects", row["id"]) not in delta and any(i in row["payload_json"] for i in ids):
            raise ValueError("其他画布仍引用本计划的记录")


def rollback(db, delta):
    db.execute("BEGIN IMMEDIATE")
    if state(db, delta) == "before":
        return
    check_new_references(db, delta)
    for (table, id_), (before, after) in reversed(list(delta.items())):
        if before is None:
            db.execute(f'DELETE FROM "{table}" WHERE id=?', (id_,))
            continue
        columns = [k for k in before if k != "id"]
        if after is None:
            fields = ",".join(f'"{k}"' for k in before)
            marks = ",".join("?" for _ in before)
            db.execute(f'INSERT INTO "{table}" ({fields}) VALUES ({marks})', list(before.values()))
            continue
        if table == "canvas_projects":
            before = dict(before)
            before["revision"] = db.execute("select revision+1 from canvas_projects where id=?", (id_,)).fetchone()[0]
        sets = ",".join(f'"{c}"=?' for c in columns)
        db.execute(f'UPDATE "{table}" SET {sets} WHERE id=?', [before[c] for c in columns] + [id_])


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=["A", "B"])
    parser.add_argument("action", choices=["dry-run", "apply", "rollback"])
    parser.add_argument("--workspace", required=True, type=Path)
    parser.add_argument("--canvas", required=True)
    parser.add_argument("--confirmed-map", type=Path)
    parser.add_argument("--plan-id")
    args = parser.parse_args()
    root = args.workspace.resolve(strict=True)
    dbpath = (root / "open_ai_canvas.db").resolve(strict=True)
    if root.name != "demo-workbench-20261129" or root.parent.name != ".local" or dbpath.parent != root:
        raise ValueError("只接受 .local/demo-workbench-20261129 演练副本")
    plans = root / "elevenlabs-plans"
    plans.mkdir(exist_ok=True)
    mode = "rw" if args.action == "rollback" else "ro"
    with closing(sqlite3.connect(dbpath.as_uri() + "?mode=" + mode, uri=True)) as db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        if args.action == "dry-run":
            plan = plan_for(db, args, dbpath)
            raw = pack(plan)
            plan_id = digest(raw)
            write_new(plans / (plan_id + ".json"), raw)
            print(pack(dict(planId=plan_id, stage=args.stage, names=plan["Names"], voices=plan["Voices"],
                            missingImages=plan["missingImages"], imageAction=plan["imageAction"],
                            accountValidation="待用户账号验证" if args.stage == "B" else None)))
            return
        if not re.fullmatch("[a-f0-9]{64}", args.plan_id or ""):
            raise ValueError("必须传入完整 planId")
        path = plans / (args.plan_id + ".json")
        raw = path.read_text(encoding="utf-8")
        plan = json.loads(raw)
        if digest(raw) != args.plan_id or (plan["Database"], plan["Stage"], plan["Canvas"]) != (str(dbpath), args.stage, args.canvas):
            raise ValueError("计划内容或目标不匹配")
        receipt = plans / (args.plan_id + ".receipt.json")
        if args.action == "rollback":
            with db:
                rollback(db, changes(receipt))
            print("rolled back")
            return
        if receipt.exists():
            if state(db, changes(receipt)) == "applied":
                print("already applied")
                return
            if db.execute("select revision from canvas_projects where id=?", (args.canvas,)).fetchone()[0] != plan["Revision"]:
                raise ValueError("该计划已撤回，请重新 dry-run")
        with tempfile.TemporaryDirectory() as tmp:
            overlay = Path(tmp) / "overlay.json"
            virtual = ROOT / "backend/cmd/elevenlabs-migrate/main.go"
            source = Path(__file__).with_name("elevenlabs-migrate") / "domain.go"
            overlay.write_text(pack({"Replace": {str(virtual): str(source)}}), encoding="utf-8")
            subprocess.run(["go", "run", "-overlay", str(overlay), "./cmd/elevenlabs-migrate",
                            str(dbpath), str(path), str(receipt)], cwd=ROOT / "backend", check=True)
        print("applied")


if __name__ == "__main__":
    run()
