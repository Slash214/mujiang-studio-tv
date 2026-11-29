"""Plan and publish an independent migrated copy or a guarded rollback copy."""
import argparse
import json
from pathlib import Path
import shutil
import tempfile

from backfill_api import migrate, private_api
from backfill_plan import checked, digest, plan, require, tree_hash


def disjoint(*roots):
    for i, root in enumerate(roots):
        require(root == root.resolve(), "use canonical directories without links or parent traversal")
        for other in roots[:i]:
            require(not root.is_relative_to(other) and not other.is_relative_to(root),
                    "copy, export and output must be disjoint")


def publish(mode, source, destination, plan_id, *, export=None, selected=(), executable=None,
            applied=None):
    roots = [source, destination, export if mode == "apply" else applied]
    disjoint(*roots)
    checked(destination.parent)
    source_name, output_name = digest(str(source.resolve())), digest(str(destination.resolve()))
    if mode == "apply":
        p = plan(source, export, selected)
        require(digest(p) == plan_id, "planId mismatch; repeat dry-run")
        base = p["base"]
    else:
        receipt = json.loads(checked(applied / "receipt.json").read_bytes())
        require(receipt["mode"] == "apply" and receipt["planId"] == plan_id, "rollback receipt mismatch")
        require(receipt["sourceName"] == source_name and receipt["outputName"] == digest(str(applied.resolve())),
                "rollback requires the named before-copy and applied package")
        base = tree_hash(source)
        require(base == receipt["base"], "before copy changed")
        require(tree_hash(applied / "data") == receipt["after"], "later changes or references; rollback refused")

    if destination.exists():
        r = json.loads(checked(destination / "receipt.json").read_bytes())
        require((r["mode"], r["planId"], r["base"], r["sourceName"], r["outputName"]) ==
                (mode, plan_id, base, source_name, output_name)
                and r["after"] == tree_hash(destination / "data"), "output already exists or changed")
        return r
    with tempfile.TemporaryDirectory(dir=destination.parent, prefix=".m13-") as tmp:
        package = Path(tmp) / "package"
        data = package / "data"
        shutil.copytree(source, data, symlinks=True)
        require(tree_hash(data) == base, "source changed while copying")
        results = {}
        if mode == "apply" and (p["assets"] or p["nodes"]):
            with private_api(executable, data) as api:
                results = migrate(api, p, export)
        require(tree_hash(source) == base, "source changed before publication")
        if mode == "rollback":
            require(tree_hash(applied / "data") == receipt["after"], "applied copy changed during rollback")
        r = dict(mode=mode, planId=plan_id, sourceName=source_name, outputName=output_name,
                 base=base, after=tree_hash(data), **results)
        (package / "receipt.json").write_text(json.dumps(r, indent=2), encoding="utf-8")
        package.rename(destination)
        return r


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="mode", required=True)
    for name in ("dry-run", "apply", "rollback"):
        cmd = sub.add_parser(name)
        cmd.add_argument("--copy", type=Path, required=True, help="closed before-copy with .m13-offline-copy")
        if name != "rollback":
            cmd.add_argument("--export", type=Path, required=True)
            cmd.add_argument("--select", action="append", default=[], metavar="ASSET_ID")
        if name != "dry-run":
            cmd.add_argument("--output", type=Path, required=True, help="new package directory")
            cmd.add_argument("--plan-id", required=True)
        if name == "apply":
            cmd.add_argument("--api-helper", type=Path, required=True)
        if name == "rollback":
            cmd.add_argument("--applied", type=Path, required=True, help="published apply package")
    args = parser.parse_args()
    source = args.copy.absolute()
    if args.mode == "dry-run":
        p = plan(source, args.export.absolute(), args.select)
        # Keep large/private old asset metadata out of console logs.
        report = dict(planId=digest(p), origin=p["origin"], folders=p["folders"], nodes=p["nodes"],
                      media=p["media"], assets=list(p["assets"]), issues=p["issues"])
    elif args.mode == "apply":
        report = publish("apply", source, args.output.absolute(), args.plan_id,
                         export=args.export.absolute(), selected=args.select, executable=args.api_helper.resolve())
    else:
        report = publish("rollback", source, args.output.absolute(), args.plan_id, applied=args.applied.absolute())
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
