import json
import io
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from comfy_history_source import first_frame, input_file, load_sources, view_input


def history(graph):
    return {"prompt": [1, "pid", graph], "outputs": {"out": {}},
            "status": {"completed": True, "status_str": "success"}}


class HistorySourceTests(unittest.TestCase):
    def test_view_requests_only_named_input_and_reuses_it(self):
        with tempfile.TemporaryDirectory() as folder, patch("comfy_history_source.build_opener") as build:
            root = Path(folder)
            build.return_value.open.return_value = io.BytesIO(b"fixture")
            entry = view_input(root, "sub/a b.png")
            self.assertEqual(Path(entry["path"]).read_bytes(), b"fixture")
            self.assertEqual(view_input(root, "sub/a b.png"), entry)
            self.assertIsNone(view_input(root, "../other.png"))
            build.return_value.open.assert_called_once_with(
                "http://127.0.0.1:8188/view?type=input&filename=a+b.png&subfolder=sub", timeout=20)

    def test_loadimage_used_as_start_frame(self):
        graph = {"img": {"class_type": "LoadImage", "inputs": {"image": "frame.png"}},
                 "end": {"class_type": "LoadImage", "inputs": {"image": "last.png"}},
                 "video": {"class_type": "WanFirstLastFrameToVideo",
                           "inputs": {"start_image": ["img", 0], "end_image": ["end", 0]}},
                 "out": {"class_type": "SaveVideo", "inputs": {"video": ["video", 0]}}}
        self.assertEqual(first_frame(history(graph), "pid"), ("frame.png", "LoadImage"))
        graph["video"]["inputs"].pop("start_image")
        self.assertIsNone(first_frame(history(graph), "pid"))

    def test_director_runtime_single_segment(self):
        segment = {"genImage": {"imageFile": "a.png", "fileName": "a.png"}}
        timeline = {"segments": [segment], "batchWorkspaces": {"r2v": {"segments": []}}}
        inputs = {"task_type": "i2v — Image to Video", "timeline_data": json.dumps(timeline)}
        graph = {"director": {"class_type": "MiniMaxH3Director", "inputs": inputs},
                 "out": {"class_type": "SaveVideo", "inputs": {"video": ["director", 0]}}}
        self.assertEqual(first_frame(history(graph), "pid"), ("a.png", "MiniMaxH3Director.timeline_data"))
        segment["startImage"] = {"imageFile": "other.png"}
        inputs["timeline_data"] = json.dumps(timeline)
        self.assertIsNone(first_frame(history(graph), "pid"))
        timeline["segments"].append(segment)
        inputs["timeline_data"] = json.dumps(timeline)
        self.assertIsNone(first_frame(history(graph), "pid"))
        self.assertIsNone(first_frame(history(graph), "wrong-prompt"))

    def test_conflicting_task_binding_and_paths(self):
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
          CREATE TABLE tasks(project_id,user_id,id,client_operation_id,provider_request_id,input_json,type,status);
          CREATE TABLE canvas_projects(id,user_id,payload_json);
          CREATE TABLE canvas_snapshots(canvas_id,user_id,payload_json);
        """)
        document = {"nodes": [{"id": "img", "type": "image", "metadata": {"storageKey": "image:k"}},
                              {"id": "vid", "type": "video", "metadata": {"taskId": "other-task",
                               "taskClientOperationId": "op", "references": ["image:k"]}}],
                    "connections": [{"fromNodeId": "img", "toNodeId": "vid"}]}
        db.execute("INSERT INTO canvas_projects VALUES('c','u',?)", (json.dumps(document),))
        db.execute("INSERT INTO tasks VALUES('c','u','t','op','pid',?,'canvas_video','succeeded')",
                   (json.dumps({"metadata": {"nodeId": "vid", "workflowProvider": "comfyui"}}),))
        with tempfile.TemporaryDirectory() as folder, patch("comfy_history_source.read_history") as read:
            root = Path(folder)
            for path in ("../escape.png", "C:/img.png", "//host/img.png", "a.png:stream"):
                self.assertIsNone(input_file(root, path))
            sources, stats = load_sources(db, root)
            self.assertEqual(sources["c", "img"]["reason"], "no-bound-video-task")
            self.assertEqual(stats["unlinkedTasks"], 1)
            read.assert_not_called()

            # A previous take may have no remaining video-node snapshot. Its
            # first-frame filename can still identify a current image in this canvas.
            pid = "b738da35-6481-48ff-808f-9edb661d4877"
            document["nodes"][0]["id"] = "image-123"
            db.execute("UPDATE canvas_projects SET payload_json=?", (json.dumps(document),))
            db.execute("UPDATE tasks SET provider_request_id=?,input_json=?", (pid, json.dumps(
                {"metadata": {"nodeId": "previous-video", "workflowProvider": "comfyui"}})))
            name = "reference-image-123.png"
            (root / name).write_bytes(b"first frame fixture")
            record = history({"src": {"class_type": "LoadImage", "inputs": {"image": name}},
                              "cond": {"class_type": "WanImageToVideo", "inputs": {"start_image": ["src", 0]}},
                              "out": {"class_type": "SaveVideo", "inputs": {"video": ["cond", 0]}}})
            record["prompt"][1] = pid
            read.return_value = record
            self.assertEqual(load_sources(db, root)[0]["c", "image-123"]["status"], "matched")
            db.execute("UPDATE tasks SET user_id='other-owner'")
            self.assertEqual(load_sources(db, root)[0]["c", "image-123"]["status"], "unresolved")


if __name__ == "__main__":
    unittest.main()
