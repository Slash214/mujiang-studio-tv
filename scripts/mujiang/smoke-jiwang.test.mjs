import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import {
  DEFAULT_CONFIG_PATH,
  buildPlan,
  comfyuiReadOnlyGet,
  formatPlanText,
  loadConfig,
  parseShotSpec,
  runCli,
  verifyResults,
} from "./smoke-jiwang.mjs";

function makeFakeCanvasGetJson(canvasId = "mjQi7rhK3UanCofqJSj3y") {
  return {
    canvasId,
    canvas: {
      id: canvasId,
      title: "某个项目名（非画布名）",
      canvasTitle: "既往 · 第1集",
      revision: 42,
      nodes: [
        {
          id: "script-1",
          type: "script",
          title: "既往第1集分镜表",
          metadata: {
            storyboard: {
              rows: [
                {
                  id: "row-1",
                  shotNumber: 1,
                  durationSeconds: 3,
                  plotDescription: "镜01 倒火",
                  imageNodeId: "img-1",
                  videoNodeId: "vid-1",
                },
                {
                  id: "row-2",
                  shotNumber: 2,
                  durationSeconds: 3,
                  plotDescription: "镜02 斗口近灯",
                  imageNodeId: "img-2",
                  videoNodeId: "vid-2",
                },
                {
                  id: "row-3",
                  shotNumber: 3,
                  durationSeconds: 3,
                  plotDescription: "镜03 烟沿斗落",
                  imageNodeId: "img-3",
                  videoNodeId: "vid-3",
                },
              ],
            },
          },
        },
        {
          id: "img-1",
          type: "image",
          title: "镜01首帧_倒火",
          metadata: { assetName: "shot01_first_frame.png" },
        },
        {
          id: "img-2",
          type: "image",
          title: "镜02首帧_斗口",
          metadata: { assetName: "shot02_first_frame.png" },
        },
        {
          id: "img-3",
          type: "image",
          title: "镜03首帧_烟落",
          metadata: { assetName: "shot03_first_frame.png" },
        },
        {
          id: "vid-1",
          type: "video",
          title: "镜头 1 · 视频",
          metadata: {
            workflowProvider: "comfyui",
            comfyUIWorkflowId: "IV2-图生视频",
            seconds: "3",
            vquality: "720p",
            size: "16:9",
            videoStartFrameNodeId: "img-1",
          },
        },
        {
          id: "vid-2",
          type: "video",
          title: "镜头 2 · 视频",
          metadata: {
            workflowProvider: "comfyui",
            comfyUIWorkflowId: "IV2-图生视频",
            seconds: "3",
            vquality: "720",
            size: "16:9",
            videoStartFrameNodeId: "img-2",
          },
        },
        {
          id: "vid-3",
          type: "video",
          title: "镜头 3 · 视频",
          metadata: {
            model: "local-plugin::iv2-video",
            seconds: "5.17",
            vquality: "720p",
          },
        },
      ],
      connections: [
        { id: "e-1", fromNodeId: "img-1", toNodeId: "vid-1", relation: "reference" },
        { id: "e-2", fromNodeId: "img-2", toNodeId: "vid-2", relation: "reference" },
        { id: "e-3", fromNodeId: "img-3", toNodeId: "vid-3", relation: "reference" },
      ],
    },
  };
}

function generateMp4(outPath, { width, height, durationSec, withAudio }) {
  const args = [
    "-y",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    `color=c=black:s=${width}x${height}:r=24:d=${durationSec}`,
  ];
  if (withAudio) {
    args.push("-f", "lavfi", "-i", `anullsrc=channel_layout=stereo:sample_rate=44100`);
    args.push("-t", String(durationSec));
    args.push("-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest");
  } else {
    args.push("-t", String(durationSec));
    args.push("-c:v", "libx264", "-pix_fmt", "yuv420p", "-an");
  }
  args.push(outPath);
  execFileSync("ffmpeg", args, { windowsHide: true });
}

describe("smoke-jiwang.mjs", () => {
  let tmpDir;
  let chineseSubDir;
  let mp4WithAudio;
  let mp4NoAudio;
  let corruptMp4;
  let canvasJsonPath;

  before(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "smoke-jiwang-test-"));
    chineseSubDir = path.join(tmpDir, "既往冒烟夹具");
    execFileSync("node", ["-e", `require("node:fs").mkdirSync(${JSON.stringify(chineseSubDir)}, { recursive: true })`]);

    mp4WithAudio = path.join(chineseSubDir, "镜01_测试成片.mp4");
    mp4NoAudio = path.join(chineseSubDir, "镜02_无音轨.mp4");
    corruptMp4 = path.join(chineseSubDir, "镜03_损坏.mp4");

    generateMp4(mp4WithAudio, { width: 320, height: 180, durationSec: 1.5, withAudio: true });
    generateMp4(mp4NoAudio, { width: 320, height: 180, durationSec: 1.5, withAudio: false });
    writeFileSync(corruptMp4, "not-a-valid-mp4-file", "utf8");

    canvasJsonPath = path.join(chineseSubDir, "既往画布.json");
    writeFileSync(canvasJsonPath, JSON.stringify(makeFakeCanvasGetJson(), null, 2), "utf8");
  });

  after(() => {
    if (tmpDir && existsSync(tmpDir)) {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("parseShotSpec handles ranges, lists, and rejects invalid ranges", () => {
    assert.deepEqual(parseShotSpec("01-05"), [1, 2, 3, 4, 5]);
    assert.deepEqual(parseShotSpec("1,3,05"), [1, 3, 5]);
    assert.deepEqual(parseShotSpec("01-02,04"), [1, 2, 4]);
    assert.equal(parseShotSpec("all"), null);
    assert.throws(() => parseShotSpec("05-01"), /无效的分镜范围/);
    assert.throws(() => parseShotSpec("abc"), /无法解析分镜选择/);
  });

  test("plan reads canvas.get JSON, resolves shots/nodes/first-frame/workflow, profiles, and defaults to dry-run", async () => {
    const routeBConfig = loadConfig(DEFAULT_CONFIG_PATH);
    assert.equal(routeBConfig.canvasId, "mjQi7rhK3UanCofqJSj3y");
    assert.equal(routeBConfig.profile, "route-b");
    assert.deepEqual(
      { width: routeBConfig.resolutions["720"].width, height: routeBConfig.resolutions["720"].height },
      { width: 1280, height: 720 },
    );
    assert.deepEqual(
      { width: routeBConfig.resolutions["720p-portrait"].width, height: routeBConfig.resolutions["720p-portrait"].height },
      { width: 720, height: 1280 },
    );
    assert.deepEqual(
      { width: routeBConfig.resolutions["1080p"].width, height: routeBConfig.resolutions["1080p"].height },
      { width: 1920, height: 1080 },
    );
    assert.deepEqual(
      { width: routeBConfig.resolutions["1080p-portrait"].width, height: routeBConfig.resolutions["1080p-portrait"].height },
      { width: 1080, height: 1920 },
    );

    const legacyConfig = loadConfig(DEFAULT_CONFIG_PATH, "legacy");
    assert.equal(legacyConfig.profile, "legacy");
    assert.deepEqual(
      { width: legacyConfig.resolutions["720"].width, height: legacyConfig.resolutions["720"].height },
      { width: 1952, height: 1088 },
    );

    const outLines = [];
    const errLines = [];
    const wouldNotWrite = path.join(tmpDir, "should-not-exist-plan.json");

    const code = await runCli(
      [
        "plan",
        "--canvas-json",
        canvasJsonPath,
        "--profile",
        "legacy",
        "--shots",
        "01-02",
        "--seconds",
        "5.17",
        "--quality",
        "720",
        "--dry-run",
        "--out",
        wouldNotWrite,
        "--json",
      ],
      { stdout: (m) => outLines.push(m), stderr: (m) => errLines.push(m) },
    );

    assert.equal(code, 0, errLines.join("\n"));
    assert.equal(existsSync(wouldNotWrite), false, "--dry-run must not write any files");

    const plan = JSON.parse(outLines.join("\n"));
    assert.equal(plan.canvasId, "mjQi7rhK3UanCofqJSj3y");
    assert.equal(plan.canvasTitle, "既往 · 第1集");
    assert.equal(plan.profile, "legacy");
    assert.equal(plan.shots.length, 2);
    assert.equal(plan.shots[0].shot, "01");
    assert.equal(plan.shots[0].videoNodeId, "vid-1");
    assert.equal(plan.shots[0].firstFrame.nodeId, "img-1");
    assert.equal(plan.shots[0].firstFrame.title, "镜01首帧_倒火");
    assert.equal(plan.shots[0].workflow.display, "comfyui:IV2-图生视频");
    assert.equal(plan.shots[0].current.seconds, 3);
    assert.equal(plan.shots[0].current.frames, null);
    assert.equal(plan.shots[0].current.quality, "720p");
    assert.equal(plan.shots[0].expected.seconds, 5.17);
    assert.equal(plan.shots[0].expected.resolution, "1952x1088");
    assert.equal(plan.shots[1].shot, "02");
    assert.equal(plan.shots[1].videoNodeId, "vid-2");
  });

  test("plan recognizes route-b mujiang-comfyui:: model, converts frames at 24fps, and uses canvas name instead of doc.title", () => {
    const config = loadConfig(DEFAULT_CONFIG_PATH); // default profile: route-b
    const routeBCanvas = makeFakeCanvasGetJson();
    delete routeBCanvas.canvas.canvasTitle; // only doc.title ("某个项目名（非画布名）") remains -> must fall back to config.canvasName ("既往")
    routeBCanvas.canvas.nodes = routeBCanvas.canvas.nodes.map((node) => {
      if (node.id === "vid-1") {
        return {
          ...node,
          metadata: {
            model: "mujiang-comfyui::IV2-图生视频",
            vquality: "720p",
            size: "16:9",
            videoStartFrameNodeId: "img-1",
            providerOptions: {
              "mujiang-comfyui": {
                frames: 124,
              },
            },
          },
        };
      }
      if (node.id === "vid-2") {
        return {
          ...node,
          metadata: {
            model: "mujiang-comfyui::fasth3-omni-r2v-8step",
            seconds: "3",
            vquality: "1080p",
            videoStartFrameNodeId: "img-2",
            providerOptions: {
              "mujiang-comfyui": {
                frames: 158,
              },
            },
          },
        };
      }
      return node;
    });

    const plan = buildPlan({ canvasData: routeBCanvas, config, shots: "01-02" });
    assert.equal(plan.canvasTitle, "既往", "plan title should use canvasName fallback instead of project doc.title");
    assert.equal(plan.profile, "route-b");
    assert.equal(plan.defaults.resolution, "1280x720");

    // Shot 01: route-b without legacy seconds
    assert.equal(plan.shots[0].workflow.provider, "comfyui");
    assert.equal(plan.shots[0].workflow.workflowId, "IV2-图生视频");
    assert.equal(plan.shots[0].workflow.display, "comfyui:IV2-图生视频");
    assert.equal(plan.shots[0].current.frames, 124);
    assert.equal(plan.shots[0].current.framesSeconds, 5.17);
    assert.equal(plan.shots[0].current.seconds, 5.17);
    assert.equal(plan.shots[0].expected.resolution, "1280x720");

    // Shot 02: route-b with both frames and legacy seconds preserved
    assert.equal(plan.shots[1].workflow.provider, "comfyui");
    assert.equal(plan.shots[1].workflow.workflowId, "fasth3-omni-r2v-8step");
    assert.equal(plan.shots[1].current.frames, 158);
    assert.equal(plan.shots[1].current.framesSeconds, 6.58);
    assert.equal(plan.shots[1].current.seconds, 3);

    const rendered = formatPlanText(plan);
    assert.match(rendered, /《既往》冒烟计划/);
    assert.match(rendered, /Profile: route-b/);
    assert.match(rendered, /5\.17s \(124f\)/);
    assert.match(rendered, /6\.58s \(158f\)/);
  });

  test("plan supports MCP tool text-content envelope and rejects wrong canvas ID", () => {
    const config = loadConfig(DEFAULT_CONFIG_PATH);
    const wrapped = {
      content: [{ type: "text", text: JSON.stringify(makeFakeCanvasGetJson()) }],
    };
    const plan = buildPlan({ canvasData: wrapped, config, shots: "03" });
    assert.equal(plan.shots.length, 1);
    assert.equal(plan.shots[0].shot, "03");
    assert.equal(plan.shots[0].workflow.display, "local-plugin::iv2-video");
    assert.equal(plan.shots[0].firstFrame.nodeId, "img-3");

    assert.throws(
      () => buildPlan({ canvasData: makeFakeCanvasGetJson("other-canvas-id"), config }),
      /画布 ID 不匹配/,
    );
  });

  test("gate returns 0 when queue is empty and non-zero when running or pending", async () => {
    let queueResponse = { queue_running: [], queue_pending: [] };
    let lastMethod = "";
    let lastPath = "";

    const server = http.createServer((req, res) => {
      lastMethod = req.method;
      lastPath = req.url;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(queueResponse));
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Empty queue -> exit 0
      const out1 = [];
      const codeEmpty = await runCli(["gate", "--comfyui-url", baseUrl], {
        stdout: (m) => out1.push(m),
        stderr: () => {},
      });
      assert.equal(codeEmpty, 0);
      assert.equal(lastMethod, "GET");
      assert.equal(lastPath, "/queue");
      assert.match(out1.join("\n"), /门禁通过/);

      // Running task -> exit 1
      queueResponse = { queue_running: [["job-1"]], queue_pending: [] };
      const err2 = [];
      const codeRunning = await runCli(["gate", "--comfyui-url", baseUrl], {
        stdout: () => {},
        stderr: (m) => err2.push(m),
      });
      assert.equal(codeRunning, 1);
      assert.match(err2.join("\n"), /running=1/);

      // Pending task -> exit 1
      queueResponse = { queue_running: [], queue_pending: [["job-2"], ["job-3"]] };
      const err3 = [];
      const codePending = await runCli(["gate", "--comfyui-url", baseUrl], {
        stdout: () => {},
        stderr: (m) => err3.push(m),
      });
      assert.equal(codePending, 1);
      assert.match(err3.join("\n"), /pending=2/);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test("comfyuiReadOnlyGet blocks write endpoints like /prompt", async () => {
    await assert.rejects(
      () => comfyuiReadOnlyGet("http://127.0.0.1:8188", "/prompt"),
      /拒绝访问非只读 ComfyUI 接口/,
    );
    await assert.rejects(
      () => comfyuiReadOnlyGet("http://127.0.0.1:8188", "/history/../prompt"),
      /禁止路径穿越/,
    );
  });

  test("history extracts SaveVideo output file path from mocked /history/<id>", async () => {
    const promptId = "726564a2-test-prompt";
    const mockFetch = async (url, init) => {
      assert.equal(init.method, "GET");
      assert.match(url, /\/history\/726564a2-test-prompt$/);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          [promptId]: {
            status: { status_str: "success", completed: true },
            outputs: {
              7: {
                images: [
                  {
                    filename: "MiniMaxH3_Director_t2v_00242_.mp4",
                    subfolder: "video",
                    type: "output",
                    metadata: { kind: "video", width: 1952, height: 1088, duration: 5.167 },
                  },
                ],
                animated: [true],
              },
            },
          },
        }),
      };
    };

    const outLines = [];
    const outputDir = path.join(chineseSubDir, "ComfyUI输出");
    const code = await runCli(
      ["history", "--prompt-id", promptId, "--output-dir", outputDir, "--shot", "01", "--task-id", "t-1", "--json"],
      { stdout: (m) => outLines.push(m), stderr: () => {}, fetchImpl: mockFetch },
    );
    assert.equal(code, 0);
    const parsed = JSON.parse(outLines.join("\n"));
    assert.equal(parsed.found, true);
    assert.equal(parsed.videos.length, 1);
    assert.equal(parsed.videos[0].relativePath, "video/MiniMaxH3_Director_t2v_00242_.mp4");
    assert.equal(
      parsed.resultSnippet.file,
      path.join(outputDir, "video", "MiniMaxH3_Director_t2v_00242_.mp4"),
    );
    assert.equal(parsed.resultSnippet.shot, "01");
    assert.equal(parsed.resultSnippet.taskId, "t-1");
  });

  test("verify passes on matching mp4 (Chinese path) and writes Markdown + JSON reports", async () => {
    const config = loadConfig(DEFAULT_CONFIG_PATH);
    const customConfig = {
      ...config,
      defaultSeconds: 1.5,
      durationToleranceSeconds: 0.1,
      audio: "required",
      resolutions: { "180": { width: 320, height: 180 } },
      defaultQuality: "180",
    };
    const reportDir = path.join(tmpDir, "reports-pass");

    const { report, jsonPath, mdPath } = verifyResults({
      results: [{ shot: "01", taskId: "task-01", file: mp4WithAudio }],
      config: customConfig,
      reportDir,
    });

    assert.equal(report.passed, true);
    assert.equal(report.overallStatus, "通过");
    assert.equal(report.shots[0].status, "通过");
    assert.equal(report.shots[0].actual.resolution, "320x180");
    assert.equal(report.shots[0].actual.audioCount, 1);
    assert.equal(existsSync(jsonPath), true);
    assert.equal(existsSync(mdPath), true);

    const mdContent = readFileSync(mdPath, "utf8");
    assert.match(mdContent, /验收结论：\*\*通过\*\*/);
    assert.match(mdContent, /镜01_测试成片\.mp4/);
    const jsonContent = JSON.parse(readFileSync(jsonPath, "utf8"));
    assert.equal(jsonContent.summary.passed, 1);
    assert.equal(jsonContent.summary.failed, 0);
  });

  test("verify fails on resolution mismatch, duration mismatch, audio policy mismatch, and corrupt/missing files", async () => {
    const resultsPath = path.join(tmpDir, "results-fail.json");
    writeFileSync(
      resultsPath,
      JSON.stringify(
        [
          { shot: "01", taskId: "t-res", file: mp4WithAudio },
          { shot: "02", taskId: "t-audio", file: mp4NoAudio },
          { shot: "03", taskId: "t-corrupt", file: corruptMp4 },
          { shot: "04", taskId: "t-missing", file: path.join(chineseSubDir, "不存在.mp4") },
        ],
        null,
        2,
      ),
      "utf8",
    );

    const reportDir = path.join(tmpDir, "reports-fail");
    const outLines = [];
    const code = await runCli(
      [
        "verify",
        "--results",
        resultsPath,
        "--seconds",
        "1.5",
        "--resolution",
        "640x360",
        "--audio",
        "required",
        "--report-dir",
        reportDir,
      ],
      { stdout: (m) => outLines.push(m), stderr: () => {} },
    );

    assert.equal(code, 1, "Any failed shot must return non-zero exit code");
    const report = JSON.parse(readFileSync(path.join(reportDir, "report.json"), "utf8"));
    assert.equal(report.passed, false);
    assert.equal(report.overallStatus, "不通过");
    assert.equal(report.summary.failed, 4);

    // Shot 01: resolution mismatch (320x180 vs 640x360)
    assert.equal(report.shots[0].status, "不通过");
    assert.equal(report.shots[0].checks.resolutionOk, false);
    assert.match(report.shots[0].failures.join(";"), /分辨率不符/);

    // Shot 02: resolution mismatch + missing required audio
    assert.equal(report.shots[1].checks.audioOk, false);
    assert.match(report.shots[1].failures.join(";"), /音轨不符/);

    // Shot 03: corrupt file
    assert.equal(report.shots[2].checks.playable, false);

    // Shot 04: missing file
    assert.match(report.shots[3].failures.join(";"), /文件不存在/);

    // Also verify duration mismatch alone and audio=forbidden
    const reportDirDur = path.join(tmpDir, "reports-dur-fail");
    const durCheck = verifyResults({
      results: [{ shot: "01", file: mp4WithAudio }],
      config: loadConfig(DEFAULT_CONFIG_PATH),
      seconds: 3.0,
      resolution: "320x180",
      audio: "forbidden",
      reportDir: reportDirDur,
    });
    assert.equal(durCheck.report.passed, false);
    assert.equal(durCheck.report.shots[0].checks.durationOk, false);
    assert.equal(durCheck.report.shots[0].checks.audioOk, false);
    assert.match(durCheck.report.shots[0].failures.join(";"), /时长不符/);
    assert.match(durCheck.report.shots[0].failures.join(";"), /要求无音轨/);
  });
});
