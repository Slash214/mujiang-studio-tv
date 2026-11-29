"""Use the upstream handler in a private process. No API URL is accepted from callers."""
from contextlib import contextmanager
from copy import deepcopy
import hashlib
import json
import mimetypes
import os
from pathlib import Path
import subprocess
import time
from urllib.parse import quote, urlsplit
from urllib.request import build_opener, ProxyHandler, HTTPRedirectHandler, Request

from backfill_plan import file_hash, grouped, require


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ValueError("unexpected redirect from copy API")


class Api:
    def __init__(self, session):
        self.url = session["url"]
        require(urlsplit(self.url).hostname == "127.0.0.1", "unexpected copy endpoint")
        self.opener = build_opener(ProxyHandler({}), NoRedirect())
        self.token = session["token"]

    def request(self, method, path, body=None, *, binary=False):
        headers = {"X-Desktop-Token": self.token}
        if isinstance(body, bytes):
            headers["Content-Type"] = "application/octet-stream"
        elif body is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(body).encode()
        req = Request(self.url + "/api" + path, body, headers, method=method)
        with self.opener.open(req, timeout=180) as response:
            if binary:
                return hashlib.file_digest(response, "sha256").hexdigest()
            result = json.load(response)
            require(result["code"] == 0, f"copy API error {result['code']}")
            return result["data"]

    def upload(self, item, path):
        init = self.request("POST", "/resources/uploads", dict(
            kind=item["kind"], size=item["size"], fileName=item["sha256"] +
            (mimetypes.guess_extension(item["mime"]) or ".bin"),
            idempotencyKey="m13:" + item["kind"] + ":" + item["sha256"]))
        url = "/resources/uploads/" + quote(init["uploadId"], safe="")
        size = init["chunkSize"]
        require(size > 0 and init["chunkCount"] == (item["size"] + size - 1) // size,
                "invalid upload session")
        with path.open("rb") as stream:
            received = set(init.get("received") or [])
            for i in range(init["chunkCount"]):
                chunk = stream.read(size)
                if i not in received:
                    self.request("PUT", f"{url}/chunks/{i}", chunk)
        return self.request("POST", url + "/complete")["resource"]["id"]


@contextmanager
def private_api(executable, directory):
    marker = directory / ".m13-staging"
    session_file = directory / ".m13-session"
    require(not session_file.exists(), "unexpected session file")
    marker.touch(exist_ok=False)
    # Do not inherit production database, storage or provider configuration overrides.
    env = {k: v for k, v in os.environ.items() if k.upper() in {
        "PATH", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR", "LANG", "HOME", "USERPROFILE"}}
    with subprocess.Popen([str(executable), str(directory)], cwd=directory, env=env,
                          stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                          stderr=subprocess.DEVNULL) as proc:
        try:
            deadline = time.monotonic() + 120
            while time.monotonic() < deadline:
                require(proc.poll() is None, "private copy API exited before startup")
                if session_file.exists():
                    try:
                        session = json.loads(session_file.read_bytes())
                        break
                    except json.JSONDecodeError:
                        pass
                time.sleep(.05)
            else:
                raise TimeoutError("private copy API startup timeout")
            yield Api(session)
        finally:
            proc.stdin.close()
            try:
                proc.wait(timeout=30)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
                raise
            marker.unlink()
            require(proc.returncode == 0 and not session_file.exists(), "unclean API shutdown")


def migrate(api, plan, export):
    resources, by_hash, folders = {}, {}, {}
    for key, item in plan["media"].items():
        sha = item["sha256"]
        identity = (item["kind"], sha)
        rid = item["reuse"] or by_hash.get(identity)
        if not rid:
            path = export / sha
            require(file_hash(path) == sha, "source changed")
            rid = api.upload(item, path)
        if identity not in by_hash:
            actual = api.request("GET", f"/resources/{rid}/file?proxy=1", binary=True)
            require(actual == sha, "resource GET digest mismatch")
        resources[key] = rid
        by_hash[identity] = rid
    for old_id, folder in plan["folders"].items():
        folders[old_id] = folder["reuse"] or api.request(
            "POST", "/asset-folders", {"name": folder["name"]})["folder"]["id"]
    for aid, item in plan["assets"].items():
        asset = deepcopy(item["source"])
        rid = resources[item["key"]]
        url = f"/api/resources/{rid}/file"
        field = "dataUrl" if asset["kind"] == "image" else "url"
        data = asset["data"]
        if asset["kind"] == "image" and (not asset.get("coverUrl") or
                asset["coverUrl"] == data.get(field) or asset["coverUrl"].startswith("blob:")):
            asset["coverUrl"] = url
        if asset.get("coverUrl", "").startswith("blob:"):
            asset["coverUrl"] = ""
        data.update({field: url, "storageKey": "resource:" + rid, "bytes": plan["media"][item["key"]]["size"],
                     "mimeType": plan["media"][item["key"]]["mime"]})
        for obj in (asset, data):
            obj.pop("pendingRemoteUpload", None)
            obj.pop("remoteUploadError", None)
        if item["folder"]:
            asset["folderId"] = folders[item["folder"]]
        path = "/assets/" + quote(aid, safe="")
        api.request("PUT", path, {"asset": asset})
        if item["folder"]:
            api.request("PATCH", "/assets/folder", {"assetIds": [aid], "folderId": asset["folderId"]})
        saved = api.request("GET", path)["asset"]
        require(saved["data"]["storageKey"] == data["storageKey"] and saved.get("folderId") ==
                asset.get("folderId"), "asset verification failed")
    revisions = {}
    for cid, edits in grouped(plan["nodes"], "canvas").items():
        path = "/canvas-projects/" + quote(cid, safe="")
        project = api.request("GET", path)["project"]
        require(project.get("revision") == edits[0]["revision"], "canvas revision changed")
        nodes = grouped(project["nodes"], "id")
        for edit in edits:
            require(len(nodes[edit["node"]]) == 1, "ambiguous canvas node")
            meta = nodes[edit["node"]][0]["metadata"]
            require(meta["storageKey"] == edit["key"], "canvas binding changed")
            rid = resources[edit["key"]]
            meta.update(storageKey="resource:" + rid, content=f"/api/resources/{rid}/file")
        api.request("PUT", path, {"project": project})
        updated = api.request("GET", path)["project"]
        require(updated["revision"] == project["revision"] + 1, "unexpected canvas revision after write")
        revisions[cid] = {"before": project["revision"], "after": updated["revision"]}
        observed = grouped(updated["nodes"], "id")
        for edit in edits:
            require(observed[edit["node"]][0]["metadata"]["storageKey"] ==
                    "resource:" + resources[edit["key"]], "canvas verification failed")
    return dict(resources=resources, folders=folders, canvasRevisions=revisions)
