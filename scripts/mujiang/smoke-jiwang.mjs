#!/usr/bin/env node
/**
 * 《既往》出片链路冒烟脚本（只负责计划、队列门禁、历史产物查询与成片验收）。
 *
 * 硬约束：
 * - 不读取、不存储、不打印任何凭据。
 * - 不提交任何生成任务；真实生成由具备 MCP 的 Agent 通过 beeftv MCP 提交。
 * - 对本机 ComfyUI (8188) 仅发起只读 GET 请求：/queue、/history、/object_info。
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..", "..");

export const DEFAULT_CONFIG_PATH = path.join(__dirname, "smoke-jiwang.config.json");
export const DEFAULT_REPORT_ROOT = path.join(REPO_ROOT, ".local", "smoke");

const ALLOWED_COMFYUI_GET_PREFIXES = ["/queue", "/history", "/object_info"];
const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v", ".gif"]);
const VALID_AUDIO_POLICIES = new Set(["required", "forbidden", "any"]);
const ROUTE_B_MODEL_PREFIX = "mujiang-comfyui::";
const DEFAULT_VIDEO_FPS = 24;

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function readJsonFile(filePath) {
  const resolved = path.resolve(filePath);
  const raw = readFileSync(resolved, "utf8");
  return JSON.parse(stripBom(raw));
}

export function loadConfig(configPath = DEFAULT_CONFIG_PATH, profileName = "") {
  const data = readJsonFile(configPath);
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error(`配置文件必须是 JSON 对象: ${configPath}`);
  }
  const profiles = data.profiles && typeof data.profiles === "object" && !Array.isArray(data.profiles)
    ? data.profiles
    : null;
  const defaultProfile = String(data.defaultProfile || (profiles?.["route-b"] ? "route-b" : "")).trim();
  const requestedProfile = String(profileName || "").trim();

  let activeProfile = requestedProfile || defaultProfile || "default";
  let resolutions = data.resolutions && typeof data.resolutions === "object" ? data.resolutions : {};
  let profileDescription = "";

  if (profiles) {
    const profileEntry = profiles[activeProfile];
    if (!profileEntry || typeof profileEntry !== "object") {
      const available = Object.keys(profiles).join(", ") || "(空)";
      throw new Error(`未找到分辨率 profile "${activeProfile}"（可用项：${available}）`);
    }
    resolutions = profileEntry.resolutions && typeof profileEntry.resolutions === "object"
      ? profileEntry.resolutions
      : {};
    profileDescription = String(profileEntry.description || "");
  } else if (requestedProfile) {
    throw new Error(`当前配置文件未定义 profiles，无法切换 --profile "${requestedProfile}"`);
  }

  return {
    canvasId: String(data.canvasId || "mjQi7rhK3UanCofqJSj3y"),
    canvasName: String(data.canvasName || "既往"),
    defaultShots: String(data.defaultShots || "01-05"),
    defaultSeconds: Number.isFinite(Number(data.defaultSeconds)) ? Number(data.defaultSeconds) : 5.17,
    durationToleranceSeconds: Number.isFinite(Number(data.durationToleranceSeconds))
      ? Number(data.durationToleranceSeconds)
      : 0.1,
    defaultQuality: String(data.defaultQuality || "720"),
    audio: normalizeAudioPolicy(data.audio || "required"),
    comfyuiBaseUrl: String(data.comfyuiBaseUrl || "http://127.0.0.1:8188").replace(/\/+$/, ""),
    profile: activeProfile,
    profileDescription,
    profiles: profiles || {},
    resolutions,
    configPath: path.resolve(configPath),
  };
}

export function normalizeAudioPolicy(value) {
  const normalized = String(value ?? "required").trim().toLowerCase();
  if (normalized === "optional") return "any";
  if (!VALID_AUDIO_POLICIES.has(normalized)) {
    throw new Error(`无效的音轨策略 "${value}"，支持：required | forbidden | any`);
  }
  return normalized;
}

export function normalizeShotId(shot) {
  if (typeof shot === "number" && Number.isInteger(shot) && shot > 0) {
    return String(shot).padStart(2, "0");
  }
  const text = String(shot ?? "").trim();
  if (!text) return "";
  const digitsMatch = text.match(/^(?:镜|shot[-_\s]*)?0*(\d+)$/i);
  if (digitsMatch) {
    const num = Number.parseInt(digitsMatch[1], 10);
    if (Number.isInteger(num) && num > 0) {
      return String(num).padStart(2, "0");
    }
  }
  return text;
}

export function parseShotSpec(spec) {
  if (spec == null || String(spec).trim() === "") return null;
  const trimmed = String(spec).trim().toLowerCase();
  if (trimmed === "all" || trimmed === "*") return null;

  const result = new Set();
  for (const part of trimmed.split(",")) {
    const token = part.trim();
    if (!token) continue;
    const rangeMatch = token.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      const start = Number.parseInt(rangeMatch[1], 10);
      const end = Number.parseInt(rangeMatch[2], 10);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start <= 0 || end < start) {
        throw new Error(`无效的分镜范围 "${token}"`);
      }
      for (let i = start; i <= end; i += 1) result.add(i);
      continue;
    }
    const singleMatch = token.match(/^(\d+)$/);
    if (singleMatch) {
      const num = Number.parseInt(singleMatch[1], 10);
      if (!Number.isInteger(num) || num <= 0) {
        throw new Error(`无效的分镜编号 "${token}"`);
      }
      result.add(num);
      continue;
    }
    throw new Error(`无法解析分镜选择 "${token}"，示例：01-05 或 1,3,5`);
  }
  if (result.size === 0) {
    throw new Error(`分镜选择不能为空: "${spec}"`);
  }
  return [...result].sort((a, b) => a - b);
}

export function parseResolutionString(raw) {
  if (!raw) return null;
  const match = String(raw).trim().match(/^(\d+)\s*[xX×*]\s*(\d+)$/);
  if (!match) {
    throw new Error(`无效的分辨率格式 "${raw}"，应为 宽x高（例如 1952x1088 或 1280x720）`);
  }
  const width = Number.parseInt(match[1], 10);
  const height = Number.parseInt(match[2], 10);
  if (width <= 0 || height <= 0) {
    throw new Error(`分辨率宽高必须大于 0: "${raw}"`);
  }
  return { width, height };
}

export function resolveExpectedResolution({ quality, resolution, aspect, config }) {
  if (resolution) {
    const parsed = typeof resolution === "string" ? parseResolutionString(resolution) : resolution;
    return {
      width: Number(parsed.width),
      height: Number(parsed.height),
      source: "cli",
    };
  }
  const targetQuality = String(quality || config.defaultQuality || "720").trim();
  const table = config.resolutions || {};
  const bareQuality = targetQuality.replace(/[pP]$/, "");
  const isPortrait = String(aspect || "").trim() === "9:16" || /portrait|vertical|竖/i.test(String(aspect || ""));
  const candidates = [
    ...(isPortrait
      ? [`${bareQuality}p:9:16`, `${bareQuality}:9:16`, `${bareQuality}p-portrait`, `${bareQuality}-portrait`]
      : []),
    targetQuality,
    targetQuality.toLowerCase(),
    targetQuality.toUpperCase(),
    bareQuality,
    `${bareQuality}p`,
    `${bareQuality}P`,
  ];
  for (const key of candidates) {
    const entry = table[key];
    if (entry && Number(entry.width) > 0 && Number(entry.height) > 0) {
      return {
        width: Number(entry.width),
        height: Number(entry.height),
        quality: targetQuality,
        note: entry.note || "",
        source: "config",
      };
    }
  }
  const available = Object.keys(table).join(", ") || "(空)";
  throw new Error(
    `在 profile "${config.profile || "default"}" 的分辨率对照表中找不到画质 "${targetQuality}"（可用项：${available}）`,
  );
}

function tryParseEmbeddedJson(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    return JSON.parse(stripBom(trimmed));
  } catch {
    return null;
  }
}

export function extractCanvasDocument(rawJson, expectedCanvasId) {
  let cursor = rawJson;

  // 解包 MCP content 数组或响应信封（structuredContent / result / data / payload）
  for (let depth = 0; depth < 6; depth += 1) {
    if (!cursor || typeof cursor !== "object") break;

    if (Array.isArray(cursor.content)) {
      const textItem = cursor.content.find((item) => item && item.type === "text" && typeof item.text === "string");
      const parsed = textItem ? tryParseEmbeddedJson(textItem.text) : null;
      if (parsed) {
        cursor = parsed;
        continue;
      }
    }
    if (cursor.structuredContent && typeof cursor.structuredContent === "object") {
      cursor = cursor.structuredContent;
      continue;
    }
    if (cursor.result && typeof cursor.result === "object" && !Array.isArray(cursor.nodes)) {
      cursor = cursor.result;
      continue;
    }
    if (cursor.data && typeof cursor.data === "object" && !Array.isArray(cursor.nodes)) {
      cursor = cursor.data;
      continue;
    }
    break;
  }

  // 支持从列表里按 canvasId 查找
  if (Array.isArray(cursor)) {
    const matched = cursor.find((item) => {
      const id = item?.canvasId || item?.id || item?.canvas?.id;
      return expectedCanvasId ? id === expectedCanvasId : Boolean(item?.nodes || item?.canvas?.nodes);
    });
    if (!matched) {
      throw new Error(`JSON 数组中未找到画布 ${expectedCanvasId || ""}`.trim());
    }
    cursor = matched;
  } else if (Array.isArray(cursor?.items) && !Array.isArray(cursor?.nodes) && !cursor?.canvas) {
    const matched = cursor.items.find((item) => {
      const id = item?.canvasId || item?.id || item?.canvas?.id;
      return expectedCanvasId ? id === expectedCanvasId : Boolean(item?.nodes || item?.canvas?.nodes);
    });
    if (!matched) {
      throw new Error(`画布列表中未找到画布 ${expectedCanvasId || ""}`.trim());
    }
    cursor = matched;
  }

  const canvasId = cursor?.canvasId || cursor?.canvas?.id || cursor?.id || "";
  const doc = cursor?.canvas && typeof cursor.canvas === "object" ? cursor.canvas : cursor;

  if (!doc || typeof doc !== "object" || !Array.isArray(doc.nodes)) {
    throw new Error("无法识别画布 JSON：缺少 nodes 数组（请传入 MCP canvas.get 导出的 JSON）");
  }
  if (expectedCanvasId && canvasId && canvasId !== expectedCanvasId) {
    throw new Error(
      `画布 ID 不匹配：期望 "${expectedCanvasId}"，实际 "${canvasId}"（如需检查其他画布请传 --canvas-id）`,
    );
  }

  return {
    canvasId: canvasId || expectedCanvasId || "",
    canvasName: String(doc.canvasTitle || doc.canvasName || doc.name || "").trim(),
    projectTitle: String(doc.title || "").trim(),
    revision: doc.revision ?? null,
    nodes: doc.nodes,
    connections: Array.isArray(doc.connections)
      ? doc.connections
      : Array.isArray(doc.edges)
        ? doc.edges
        : [],
  };
}

function sanitizePublicRef(value) {
  if (!value || typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  // 去掉任何查询参数，防止无意间打印签名参数或临时令牌
  const withoutQuery = trimmed.split("?")[0].split("#")[0];
  return withoutQuery;
}

function describeNodeWorkflowOrModel(node) {
  const meta = node?.metadata && typeof node.metadata === "object" ? node.metadata : {};
  const provider = String(meta.workflowProvider || "").trim().toLowerCase();
  const comfyId = String(meta.comfyUIWorkflowId || "").trim();
  const rhId = String(meta.runningHubWorkflowId || "").trim();
  const model = String(meta.model || "").trim();

  // 路线 B：插件工作流模型以 mujiang-comfyui::<workflowId> 写入 metadata.model
  if (model.startsWith(ROUTE_B_MODEL_PREFIX)) {
    const routeBWorkflowId = model.slice(ROUTE_B_MODEL_PREFIX.length).trim();
    return {
      provider: "comfyui",
      workflowId: routeBWorkflowId || null,
      model,
      display: routeBWorkflowId ? `comfyui:${routeBWorkflowId}` : "comfyui:(未选工作流)",
    };
  }
  if (provider === "comfyui" || (!provider && comfyId && !model)) {
    return {
      provider: "comfyui",
      workflowId: comfyId || null,
      model: model || null,
      display: comfyId ? `comfyui:${comfyId}` : "comfyui:(未选工作流)",
    };
  }
  if (provider === "runninghub" || (!provider && rhId && !model)) {
    return {
      provider: "runninghub",
      workflowId: rhId || null,
      model: model || null,
      display: rhId ? `runninghub:${rhId}` : "runninghub:(未选工作流)",
    };
  }
  if (model) {
    return {
      provider: provider || "model",
      workflowId: comfyId || rhId || null,
      model,
      display: model,
    };
  }
  return {
    provider: provider || "unset",
    workflowId: null,
    model: null,
    display: "(未配置)",
  };
}

function findFirstFrameInfo({ row, videoNode, nodesById, connections }) {
  const videoMeta = videoNode?.metadata && typeof videoNode.metadata === "object" ? videoNode.metadata : {};
  let frameNodeId = String(videoMeta.videoStartFrameNodeId || row.imageNodeId || "").trim();

  if (!frameNodeId && videoNode?.id) {
    const incomingImageEdge = connections.find((edge) => {
      if (!edge || edge.toNodeId !== videoNode.id) return false;
      const sourceNode = nodesById.get(edge.fromNodeId);
      return sourceNode?.type === "image";
    });
    if (incomingImageEdge) {
      frameNodeId = String(incomingImageEdge.fromNodeId || "");
    }
  }

  const frameNode = frameNodeId ? nodesById.get(frameNodeId) : null;
  if (!frameNode) {
    return frameNodeId
      ? { nodeId: frameNodeId, title: "", source: "", found: false }
      : { nodeId: null, title: "", source: "", found: false };
  }

  const meta = frameNode.metadata && typeof frameNode.metadata === "object" ? frameNode.metadata : {};
  const assetSource = sanitizePublicRef(
    meta.assetName || meta.fileName || meta.filename || meta.imageUrl || meta.url || frameNode.content || "",
  );
  return {
    nodeId: String(frameNode.id),
    title: String(frameNode.title || ""),
    source: assetSource,
    found: true,
  };
}

function findVideoNodeForRow({ row, nodesById, connections }) {
  const directId = String(row.videoNodeId || "").trim();
  if (directId && nodesById.has(directId)) {
    return nodesById.get(directId);
  }
  if (row.id) {
    const edge = connections.find((conn) => {
      if (!conn || conn.storyboardRowId !== row.id) return false;
      const target = nodesById.get(conn.toNodeId);
      return target?.type === "video";
    });
    if (edge) {
      return nodesById.get(edge.toNodeId) || null;
    }
  }
  return null;
}

export function buildPlan({
  canvasData,
  config,
  shots,
  seconds,
  quality,
  resolution,
  audio,
  canvasId,
}) {
  const targetCanvasId = canvasId === null ? "" : (canvasId || config.canvasId);
  const canvas = extractCanvasDocument(canvasData, targetCanvasId);

  const nodesById = new Map();
  for (const node of canvas.nodes) {
    if (node && typeof node === "object" && node.id) {
      nodesById.set(String(node.id), node);
    }
  }

  const scriptNodes = canvas.nodes.filter(
    (node) => node?.type === "script" && Array.isArray(node?.metadata?.storyboard?.rows),
  );
  if (scriptNodes.length === 0) {
    throw new Error(`画布 ${canvas.canvasId || "(未知)"} 中未找到包含分镜行（metadata.storyboard.rows）的 script 节点`);
  }

  const allRows = [];
  for (const scriptNode of scriptNodes) {
    const rows = scriptNode.metadata.storyboard.rows;
    for (let idx = 0; idx < rows.length; idx += 1) {
      const row = rows[idx];
      if (!row || typeof row !== "object") continue;
      const shotNumber = Number.isFinite(Number(row.shotNumber)) ? Number(row.shotNumber) : idx + 1;
      allRows.push({
        scriptNodeId: String(scriptNode.id || ""),
        scriptNodeTitle: String(scriptNode.title || ""),
        shotNumber,
        row,
      });
    }
  }
  allRows.sort((a, b) => a.shotNumber - b.shotNumber);

  const selectedNumbers = parseShotSpec(shots ?? config.defaultShots);
  const filteredRows = selectedNumbers
    ? allRows.filter((item) => selectedNumbers.includes(item.shotNumber))
    : allRows;

  if (filteredRows.length === 0) {
    throw new Error(`未匹配到任何分镜行（筛选条件：${shots ?? config.defaultShots}）`);
  }

  const expectedSeconds = seconds !== undefined && seconds !== null
    ? Number(seconds)
    : Number(config.defaultSeconds);
  if (!Number.isFinite(expectedSeconds) || expectedSeconds <= 0) {
    throw new Error(`期望时长必须是大于 0 的数字: ${seconds}`);
  }

  const expectedQuality = String(quality || config.defaultQuality || "720").trim();
  const expectedRes = resolveExpectedResolution({
    quality: expectedQuality,
    resolution,
    config,
  });
  const expectedAudio = normalizeAudioPolicy(audio ?? config.audio ?? "required");
  const tolerance = Number(config.durationToleranceSeconds ?? 0.1);

  const plannedShots = filteredRows.map(({ scriptNodeId, shotNumber, row }) => {
    const shot = normalizeShotId(shotNumber);
    const videoNode = findVideoNodeForRow({ row, nodesById, connections: canvas.connections });
    const videoMeta = videoNode?.metadata && typeof videoNode.metadata === "object" ? videoNode.metadata : {};
    const firstFrame = findFirstFrameInfo({
      row,
      videoNode,
      nodesById,
      connections: canvas.connections,
    });
    const workflow = describeNodeWorkflowOrModel(videoNode);
    const framesRaw = videoMeta.providerOptions?.["mujiang-comfyui"]?.frames ?? null;
    const currentFrames = framesRaw !== null && framesRaw !== "" && Number.isFinite(Number(framesRaw)) && Number(framesRaw) > 0
      ? Number(framesRaw)
      : null;
    const currentFramesSeconds = currentFrames !== null
      ? Number((currentFrames / DEFAULT_VIDEO_FPS).toFixed(2))
      : null;
    const currentSecondsRaw = videoMeta.seconds ?? videoMeta.videoSeconds ?? null;
    const legacySeconds = currentSecondsRaw !== null && currentSecondsRaw !== "" && Number.isFinite(Number(currentSecondsRaw))
      ? Number(currentSecondsRaw)
      : (currentSecondsRaw ? String(currentSecondsRaw) : null);
    const currentSeconds = legacySeconds !== null ? legacySeconds : currentFramesSeconds;
    const currentQuality = String(videoMeta.vquality || videoMeta.quality || "").trim() || null;
    const currentSize = String(videoMeta.size || "").trim() || null;
    const rowSeconds = Number.isFinite(Number(row.durationSeconds)) ? Number(row.durationSeconds) : null;

    const warnings = [];
    if (!videoNode) warnings.push("分镜行未绑定视频节点");
    if (!firstFrame.nodeId) warnings.push("未找到首帧图片节点");
    else if (!firstFrame.found) warnings.push(`首帧节点 ${firstFrame.nodeId} 不在当前画布中`);
    if (videoNode && workflow.provider === "unset") warnings.push("视频节点未配置工作流或模型");

    return {
      shot,
      shotNumber,
      rowId: String(row.id || ""),
      scriptNodeId,
      videoNodeId: videoNode ? String(videoNode.id) : null,
      videoNodeTitle: videoNode ? String(videoNode.title || "") : "",
      firstFrame,
      workflow,
      current: {
        seconds: currentSeconds,
        frames: currentFrames,
        framesSeconds: currentFramesSeconds,
        rowDurationSeconds: rowSeconds,
        quality: currentQuality,
        size: currentSize,
        generateAudio: videoMeta.generateAudio ?? null,
      },
      expected: {
        seconds: expectedSeconds,
        toleranceSeconds: tolerance,
        quality: expectedQuality,
        width: expectedRes.width,
        height: expectedRes.height,
        resolution: `${expectedRes.width}x${expectedRes.height}`,
        audio: expectedAudio,
      },
      warnings,
    };
  });

  const missingRequestedShots = selectedNumbers
    ? selectedNumbers
        .filter((num) => !filteredRows.some((item) => item.shotNumber === num))
        .map((num) => normalizeShotId(num))
    : [];

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    canvasId: canvas.canvasId,
    canvasTitle: canvas.canvasName || config.canvasName || canvas.projectTitle,
    canvasRevision: canvas.revision,
    profile: config.profile || "default",
    selection: shots ?? config.defaultShots,
    missingRequestedShots,
    defaults: {
      seconds: expectedSeconds,
      toleranceSeconds: tolerance,
      quality: expectedQuality,
      width: expectedRes.width,
      height: expectedRes.height,
      resolution: `${expectedRes.width}x${expectedRes.height}`,
      audio: expectedAudio,
      resolutionNote: expectedRes.note || "",
    },
    shots: plannedShots,
  };
}

export function formatPlanText(plan) {
  const lines = [];
  lines.push(`《${plan.canvasTitle || "既往"}》冒烟计划（dry-run，只读不写）`);
  lines.push(
    `画布 ID: ${plan.canvasId}${plan.canvasRevision != null ? ` (revision ${plan.canvasRevision})` : ""} | Profile: ${plan.profile || "default"}`,
  );
  lines.push(
    `期望标准: 时长 ${plan.defaults.seconds}s (±${plan.defaults.toleranceSeconds}s) | 画质 ${plan.defaults.quality} → ${plan.defaults.resolution} | 音轨 ${plan.defaults.audio}`,
  );
  if (plan.defaults.resolutionNote) {
    lines.push(`分辨率说明: ${plan.defaults.resolutionNote}`);
  }
  lines.push("");
  lines.push("| 镜号 | 视频节点 ID | 首帧 | 工作流 / 模型 | 当前时长 / 画质 | 期望时长 / 分辨率 | 备注 |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- |");

  for (const item of plan.shots) {
    const frameLabel = item.firstFrame.nodeId
      ? `${item.firstFrame.nodeId}${item.firstFrame.title ? ` (${item.firstFrame.title})` : ""}`
      : "(无首帧)";
    const currentDur = item.current.frames != null
      ? `${item.current.framesSeconds}s (${item.current.frames}f)`
      : item.current.seconds != null
        ? `${item.current.seconds}s`
        : item.current.rowDurationSeconds != null
          ? `行 ${item.current.rowDurationSeconds}s`
          : "-";
    const currentQual = item.current.quality || "-";
    const expectedText = `${item.expected.seconds}s / ${item.expected.resolution}`;
    const note = item.warnings.length > 0 ? item.warnings.join("；") : "就绪";
    lines.push(
      `| ${item.shot} | ${item.videoNodeId || "(未绑定)"} | ${frameLabel} | ${item.workflow.display} | ${currentDur} / ${currentQual} | ${expectedText} | ${note} |`,
    );
  }

  if (plan.missingRequestedShots?.length) {
    lines.push("");
    lines.push(`警告：以下请求的分镜号在画布中不存在：${plan.missingRequestedShots.join(", ")}`);
  }
  return lines.join("\n");
}

function assertReadOnlyComfyUIPath(endpointPath) {
  if (typeof endpointPath !== "string" || !endpointPath.startsWith("/")) {
    throw new Error(`ComfyUI 只读路径无效: ${endpointPath}`);
  }
  const pathname = endpointPath.split("?")[0];
  if (pathname.includes("..")) {
    throw new Error(`禁止路径穿越: ${endpointPath}`);
  }
  const allowed = ALLOWED_COMFYUI_GET_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  if (!allowed) {
    throw new Error(`安全策略拒绝访问非只读 ComfyUI 接口: ${pathname}（仅允许 /queue、/history、/object_info）`);
  }
}

export async function comfyuiReadOnlyGet(baseUrl, endpointPath, { fetchImpl = globalThis.fetch, timeoutMs = 5000 } = {}) {
  assertReadOnlyComfyUIPath(endpointPath);
  const cleanBase = String(baseUrl || "http://127.0.0.1:8188").replace(/\/+$/, "");
  const url = `${cleanBase}${endpointPath}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`ComfyUI GET ${endpointPath} 返回 HTTP ${response.status}`);
    }
    return await response.json();
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error(`ComfyUI GET ${endpointPath} 超时（${timeoutMs}ms）`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkGate({ comfyuiUrl = "http://127.0.0.1:8188", fetchImpl = globalThis.fetch, timeoutMs = 5000 } = {}) {
  const payload = await comfyuiReadOnlyGet(comfyuiUrl, "/queue", { fetchImpl, timeoutMs });
  if (!payload || !Array.isArray(payload.queue_running) || !Array.isArray(payload.queue_pending)) {
    throw new Error("ComfyUI /queue 响应格式异常：缺少 queue_running 或 queue_pending 数组");
  }
  const running = payload.queue_running.length;
  const pending = payload.queue_pending.length;
  return {
    ok: running === 0 && pending === 0,
    running,
    pending,
    comfyuiUrl: String(comfyuiUrl).replace(/\/+$/, ""),
  };
}

function isVideoOutputItem(key, item, animatedFlags, index) {
  if (item?.metadata?.kind === "video") return true;
  if (key === "videos" || key === "gifs") return true;
  if (Array.isArray(animatedFlags) && animatedFlags[index] === true) return true;
  const ext = path.extname(String(item?.filename || "")).toLowerCase();
  return VIDEO_EXTENSIONS.has(ext);
}

export async function fetchPromptHistory({
  promptId,
  comfyuiUrl = "http://127.0.0.1:8188",
  outputDir = "",
  fetchImpl = globalThis.fetch,
  timeoutMs = 5000,
}) {
  const cleanId = String(promptId || "").trim();
  if (!cleanId) {
    throw new Error("缺少 --prompt-id");
  }
  const endpoint = `/history/${encodeURIComponent(cleanId)}`;
  const payload = await comfyuiReadOnlyGet(comfyuiUrl, endpoint, { fetchImpl, timeoutMs });
  const entry = payload && typeof payload === "object" ? payload[cleanId] : null;
  if (!entry || typeof entry !== "object") {
    return {
      found: false,
      promptId: cleanId,
      status: null,
      outputs: [],
      videos: [],
    };
  }

  const outputs = [];
  const rawOutputs = entry.outputs && typeof entry.outputs === "object" ? entry.outputs : {};
  for (const [nodeId, nodeOut] of Object.entries(rawOutputs)) {
    if (!nodeOut || typeof nodeOut !== "object") continue;
    for (const bucketKey of ["videos", "gifs", "images", "audio", "files"]) {
      const items = nodeOut[bucketKey];
      if (!Array.isArray(items)) continue;
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (!item || typeof item !== "object" || !item.filename) continue;
        const filename = String(item.filename);
        const subfolder = String(item.subfolder || "");
        const type = String(item.type || "output");
        const relativePosix = subfolder ? `${subfolder.replace(/\\/g, "/")}/${filename}` : filename;
        const resolvedFile = outputDir
          ? path.join(outputDir, subfolder, filename)
          : subfolder
            ? path.join(subfolder, filename)
            : filename;
        outputs.push({
          nodeId,
          bucket: bucketKey,
          type,
          filename,
          subfolder,
          relativePath: relativePosix,
          file: resolvedFile,
          isVideo: isVideoOutputItem(bucketKey, item, nodeOut.animated, i),
          metadata: item.metadata || null,
        });
      }
    }
  }

  const videos = outputs.filter((item) => item.isVideo);
  return {
    found: true,
    promptId: cleanId,
    status: entry.status?.status_str || null,
    completed: Boolean(entry.status?.completed),
    outputs,
    videos,
  };
}

export function probeMediaFile(filePath, { ffprobeBin = "ffprobe", execFileImpl = execFileSync } = {}) {
  const resolved = path.resolve(filePath);
  if (!existsSync(resolved)) {
    return {
      ok: false,
      file: resolved,
      error: `文件不存在: ${resolved}`,
      raw: null,
    };
  }
  const args = [
    "-v",
    "error",
    "-show_entries",
    "format=duration:stream=index,codec_type,codec_name,width,height,duration",
    "-of",
    "json",
    resolved,
  ];
  try {
    const stdout = execFileImpl(ffprobeBin, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
    });
    const parsed = JSON.parse(stripBom(String(stdout || "")));
    return {
      ok: true,
      file: resolved,
      error: null,
      raw: parsed,
    };
  } catch (err) {
    const stderrText = err?.stderr ? String(err.stderr).trim() : "";
    return {
      ok: false,
      file: resolved,
      error: `ffprobe 执行失败: ${stderrText || err?.message || String(err)}`,
      raw: null,
    };
  }
}

function parseFinitePositive(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function normalizeResultsList(rawResults) {
  if (Array.isArray(rawResults)) return rawResults;
  if (rawResults && typeof rawResults === "object") {
    if (Array.isArray(rawResults.results)) return rawResults.results;
    if (Array.isArray(rawResults.shots)) return rawResults.shots;
  }
  throw new Error("results JSON 必须是 [{ shot, taskId?, file }] 数组");
}

function formatTimestampDir(date = new Date()) {
  const pad = (n, len = 2) => String(n).padStart(len, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function resolveUniqueReportDir(baseDir, now) {
  const base = path.join(baseDir, formatTimestampDir(now));
  if (!existsSync(base)) return base;
  for (let suffix = 1; suffix < 1000; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!existsSync(candidate)) return candidate;
  }
  return `${base}-${Date.now()}`;
}

export function verifyResults({
  results,
  plan = null,
  config,
  profileExplicit = false,
  seconds,
  quality,
  resolution,
  tolerance,
  audio,
  reportDir,
  ffprobeBin = "ffprobe",
  probeImpl,
  now = new Date(),
}) {
  const items = normalizeResultsList(results);
  const planByShot = new Map();
  if (plan && Array.isArray(plan.shots)) {
    for (const entry of plan.shots) {
      planByShot.set(normalizeShotId(entry.shot ?? entry.shotNumber), entry);
    }
  }

  const cliSeconds = seconds !== undefined && seconds !== null ? Number(seconds) : null;
  if (cliSeconds !== null && (!Number.isFinite(cliSeconds) || cliSeconds <= 0)) {
    throw new Error(`期望时长无效: ${seconds}`);
  }
  const cliResolution = resolution ? parseResolutionString(resolution) : null;
  const cliQualityResolution = !cliResolution && (quality || profileExplicit)
    ? resolveExpectedResolution({ quality: quality || config.defaultQuality, config })
    : null;
  const defaultResolution = resolveExpectedResolution({
    quality: config.defaultQuality,
    config,
  });
  const effectiveTolerance = tolerance !== undefined && tolerance !== null
    ? Number(tolerance)
    : Number(config.durationToleranceSeconds ?? 0.1);
  if (!Number.isFinite(effectiveTolerance) || effectiveTolerance < 0) {
    throw new Error(`时长容差无效: ${tolerance}`);
  }
  const cliAudio = audio !== undefined && audio !== null ? normalizeAudioPolicy(audio) : null;

  const runProbe = probeImpl || ((filePath) => probeMediaFile(filePath, { ffprobeBin }));

  const seenShots = new Set();
  const shotReports = [];

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const shot = normalizeShotId(item?.shot ?? i + 1);
    seenShots.add(shot);
    const planned = planByShot.get(shot) || null;

    const itemRes = item?.expectedResolution
      ? parseResolutionString(item.expectedResolution)
      : item?.expectedWidth && item?.expectedHeight
        ? { width: Number(item.expectedWidth), height: Number(item.expectedHeight) }
        : null;

    const expectedWidth = itemRes?.width
      ?? cliResolution?.width
      ?? cliQualityResolution?.width
      ?? planned?.expected?.width
      ?? defaultResolution.width;
    const expectedHeight = itemRes?.height
      ?? cliResolution?.height
      ?? cliQualityResolution?.height
      ?? planned?.expected?.height
      ?? defaultResolution.height;
    const expectedSeconds = parseFinitePositive(item?.expectedSeconds ?? item?.expectedDuration)
      ?? cliSeconds
      ?? planned?.expected?.seconds
      ?? config.defaultSeconds;
    const expectedAudio = normalizeAudioPolicy(
      item?.expectedAudio ?? cliAudio ?? planned?.expected?.audio ?? config.audio ?? "required",
    );

    const filePath = String(item?.file || "").trim();
    const probe = filePath
      ? runProbe(filePath)
      : { ok: false, file: "", error: "结果条目缺少 file 路径", raw: null };

    const streams = Array.isArray(probe.raw?.streams) ? probe.raw.streams : [];
    const videoStream = streams.find((s) => s?.codec_type === "video") || null;
    const audioStreams = streams.filter((s) => s?.codec_type === "audio");

    const actualWidth = videoStream && Number.isFinite(Number(videoStream.width)) ? Number(videoStream.width) : null;
    const actualHeight = videoStream && Number.isFinite(Number(videoStream.height)) ? Number(videoStream.height) : null;
    const actualDuration = parseFinitePositive(probe.raw?.format?.duration)
      ?? parseFinitePositive(videoStream?.duration);

    const failures = [];
    const playable = Boolean(probe.ok && videoStream && videoStream.codec_name && actualWidth > 0 && actualHeight > 0);
    if (!probe.ok) {
      failures.push(probe.error || "ffprobe 检测失败");
    } else if (!playable) {
      failures.push("无有效视频流，文件不可播放");
    }

    let durationOk = false;
    let durationDelta = null;
    if (actualDuration !== null) {
      durationDelta = Number((actualDuration - expectedSeconds).toFixed(4));
      durationOk = Math.abs(actualDuration - expectedSeconds) <= effectiveTolerance + 1e-9;
      if (!durationOk) {
        failures.push(
          `时长不符：期望 ${expectedSeconds}s (±${effectiveTolerance}s)，实际 ${actualDuration.toFixed(3)}s（偏差 ${durationDelta >= 0 ? "+" : ""}${durationDelta.toFixed(3)}s）`,
        );
      }
    } else if (probe.ok) {
      failures.push("无法从 ffprobe 读取有效时长");
    }

    const resolutionOk = actualWidth === expectedWidth && actualHeight === expectedHeight;
    if (playable && !resolutionOk) {
      failures.push(`分辨率不符：期望 ${expectedWidth}x${expectedHeight}，实际 ${actualWidth}x${actualHeight}`);
    }

    let audioOk = true;
    const hasAudio = audioStreams.length > 0;
    if (expectedAudio === "required" && !hasAudio) {
      audioOk = false;
      failures.push("音轨不符：要求包含音轨，实际无音频流");
    } else if (expectedAudio === "forbidden" && hasAudio) {
      audioOk = false;
      failures.push(`音轨不符：要求无音轨，实际检测到 ${audioStreams.length} 条音频流`);
    }

    const passed = probe.ok && playable && durationOk && resolutionOk && audioOk;
    shotReports.push({
      shot,
      status: passed ? "通过" : "不通过",
      passed,
      taskId: item?.taskId ? String(item.taskId) : null,
      promptId: item?.promptId ? String(item.promptId) : null,
      videoNodeId: planned?.videoNodeId || null,
      workflow: planned?.workflow?.display || null,
      file: filePath,
      expected: {
        seconds: expectedSeconds,
        toleranceSeconds: effectiveTolerance,
        width: expectedWidth,
        height: expectedHeight,
        resolution: `${expectedWidth}x${expectedHeight}`,
        audio: expectedAudio,
      },
      actual: {
        playable,
        videoCodec: videoStream?.codec_name || null,
        width: actualWidth,
        height: actualHeight,
        resolution: actualWidth && actualHeight ? `${actualWidth}x${actualHeight}` : null,
        durationSeconds: actualDuration,
        durationDeltaSeconds: durationDelta,
        audioCount: audioStreams.length,
        audioCodecs: audioStreams.map((s) => s.codec_name).filter(Boolean),
      },
      checks: {
        playable,
        durationOk,
        resolutionOk,
        audioOk,
      },
      failures,
      ffprobe: probe.raw,
    });
  }

  // 若传入了 plan，检查计划中是否有缺失的分镜
  for (const [plannedShot, planned] of planByShot.entries()) {
    if (seenShots.has(plannedShot)) continue;
    shotReports.push({
      shot: plannedShot,
      status: "不通过",
      passed: false,
      taskId: null,
      promptId: null,
      videoNodeId: planned.videoNodeId || null,
      workflow: planned.workflow?.display || null,
      file: "",
      expected: planned.expected,
      actual: {
        playable: false,
        videoCodec: null,
        width: null,
        height: null,
        resolution: null,
        durationSeconds: null,
        durationDeltaSeconds: null,
        audioCount: 0,
        audioCodecs: [],
      },
      checks: {
        playable: false,
        durationOk: false,
        resolutionOk: false,
        audioOk: false,
      },
      failures: ["results 中缺少该分镜的输出记录"],
      ffprobe: null,
    });
  }

  shotReports.sort((a, b) => a.shot.localeCompare(b.shot, "en", { numeric: true }));

  const passedCount = shotReports.filter((s) => s.passed).length;
  const failedCount = shotReports.length - passedCount;
  const allPassed = shotReports.length > 0 && failedCount === 0;

  const report = {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    canvasId: plan?.canvasId || config.canvasId,
    canvasTitle: plan?.canvasTitle || config.canvasName,
    profile: config.profile || plan?.profile || "default",
    overallStatus: allPassed ? "通过" : "不通过",
    passed: allPassed,
    summary: {
      total: shotReports.length,
      passed: passedCount,
      failed: failedCount,
    },
    shots: shotReports,
  };

  const outDir = reportDir
    ? path.resolve(reportDir)
    : resolveUniqueReportDir(DEFAULT_REPORT_ROOT, now);
  mkdirSync(outDir, { recursive: true });

  const jsonPath = path.join(outDir, "report.json");
  const mdPath = path.join(outDir, "report.md");
  const markdown = formatVerifyMarkdown(report);

  writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  writeFileSync(mdPath, `${markdown}\n`, "utf8");

  return {
    report,
    markdown,
    outputDir: outDir,
    jsonPath,
    mdPath,
  };
}

export function formatVerifyMarkdown(report) {
  const lines = [];
  lines.push(`# 《${report.canvasTitle || "既往"}》冒烟验收报告`);
  lines.push("");
  lines.push(`- 验收结论：**${report.overallStatus}**（通过 ${report.summary.passed} / 总计 ${report.summary.total}，不通过 ${report.summary.failed}）`);
  lines.push(`- 画布 ID：\`${report.canvasId}\` | Profile：\`${report.profile || "default"}\``);
  lines.push(`- 生成时间：${report.generatedAt}`);
  lines.push("");
  lines.push("## 逐镜验收结果");
  lines.push("");
  lines.push("| 镜号 | 结论 | Task ID | 分辨率（实际 / 期望） | 时长（实际 / 期望） | 音轨（实际 / 期望） | 文件 | 失败原因 |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");

  for (const s of report.shots) {
    const resText = `${s.actual.resolution || "-"} / ${s.expected.resolution}`;
    const durText = `${s.actual.durationSeconds != null ? `${s.actual.durationSeconds.toFixed(3)}s` : "-"} / ${s.expected.seconds}s (±${s.expected.toleranceSeconds}s)`;
    const audioActual = s.actual.audioCount > 0
      ? `${s.actual.audioCount}条(${s.actual.audioCodecs.join(",") || "unknown"})`
      : "无";
    const audioText = `${audioActual} / ${s.expected.audio}`;
    const fileName = s.file ? path.basename(s.file) : "-";
    const reason = s.failures.length > 0 ? s.failures.join("；") : "-";
    lines.push(
      `| ${s.shot} | **${s.status}** | ${s.taskId || "-"} | ${resText} | ${durText} | ${audioText} | \`${fileName}\` | ${reason} |`,
    );
  }

  lines.push("");
  lines.push("## ffprobe 原始摘录");
  for (const s of report.shots) {
    lines.push("");
    lines.push(`### 镜 ${s.shot}（${s.status}）`);
    if (s.file) lines.push(`- 文件：\`${s.file}\``);
    if (s.ffprobe) {
      lines.push("```json");
      lines.push(JSON.stringify(s.ffprobe, null, 2));
      lines.push("```");
    } else {
      lines.push(`- 无 ffprobe 输出：${s.failures.join("；")}`);
    }
  }
  return lines.join("\n");
}

export function parseCliArgs(argv) {
  const args = [...argv];
  const command = args[0] && !args[0].startsWith("-") ? args.shift() : "";
  const options = {};
  const positional = [];

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (!token.startsWith("--")) {
      if (token === "-h") {
        options.help = true;
      } else {
        positional.push(token);
      }
      continue;
    }
    const eqIndex = token.indexOf("=");
    if (eqIndex > 2) {
      const key = token.slice(2, eqIndex);
      options[key] = token.slice(eqIndex + 1);
      continue;
    }
    const key = token.slice(2);
    if (key === "dry-run" || key === "json" || key === "help") {
      options[key] = true;
      continue;
    }
    const next = args[i + 1];
    if (next === undefined || next.startsWith("--")) {
      options[key] = true;
    } else {
      options[key] = next;
      i += 1;
    }
  }
  return { command, options, positional };
}

function usageText() {
  return [
    "用法：node scripts/mujiang/smoke-jiwang.mjs <subcommand> [options]",
    "",
    "子命令：",
    "  plan     读取 MCP canvas.get 导出的画布 JSON，生成《既往》分镜冒烟计划（默认 dry-run 只打印不写入）",
    "           --canvas-json <file> [--shots 01-05] [--seconds 5.17] [--quality 720]",
    "           [--profile route-b|legacy] [--resolution 1280x720] [--audio required|forbidden|any]",
    "           [--config <file>] [--canvas-id <id>] [--dry-run] [--write|--out <file>] [--json]",
    "",
    "  gate     只读检查 ComfyUI /queue，running 与 pending 均为空时退出码 0，否则非 0",
    "           [--comfyui-url http://127.0.0.1:8188] [--config <file>] [--timeout 5000] [--json]",
    "",
    "  verify   对 results JSON 中每个成片运行 ffprobe 并逐镜比对，写出 Markdown + JSON 报告",
    "           --results <json> [--plan <plan.json>] [--canvas-json <file>] [--shots 01-05]",
    "           [--profile route-b|legacy] [--seconds 5.17] [--quality 720] [--resolution 1280x720]",
    "           [--tolerance 0.1] [--audio required|forbidden|any] [--config <file>]",
    "           [--report-dir <dir>] [--ffprobe <bin>] [--json]",
    "",
    "  history  只读查询 ComfyUI /history/<prompt_id>，提取输出文件路径（方便填入 results）",
    "           --prompt-id <id> [--comfyui-url http://127.0.0.1:8188] [--output-dir <dir>]",
    "           [--shot 01] [--task-id <id>] [--config <file>] [--timeout 5000] [--json]",
  ].join("\n");
}

export async function runCli(argv, io = {}) {
  const stdout = io.stdout || ((msg) => console.log(msg));
  const stderr = io.stderr || ((msg) => console.error(msg));
  const fetchImpl = io.fetchImpl || globalThis.fetch;
  const probeImpl = io.probeImpl;

  const { command, options } = parseCliArgs(argv);
  if (!command || command === "help" || options.help) {
    stdout(usageText());
    return 0;
  }

  const config = loadConfig(options.config || DEFAULT_CONFIG_PATH, options.profile);

  if (command === "plan") {
    if (!options["canvas-json"]) {
      stderr("错误：plan 需要 --canvas-json <file>");
      return 2;
    }
    const canvasData = readJsonFile(options["canvas-json"]);
    const plan = buildPlan({
      canvasData,
      config,
      shots: options.shots,
      seconds: options.seconds,
      quality: options.quality,
      resolution: options.resolution,
      audio: options.audio,
      canvasId: options["canvas-id"],
    });

    if (options.json) {
      stdout(JSON.stringify(plan, null, 2));
    } else {
      stdout(formatPlanText(plan));
    }

    const writePath = options.write || options.out;
    if (writePath && !options["dry-run"]) {
      const resolvedWrite = path.resolve(String(writePath));
      mkdirSync(path.dirname(resolvedWrite), { recursive: true });
      writeFileSync(resolvedWrite, `${JSON.stringify(plan, null, 2)}\n`, "utf8");
      if (!options.json) {
        stdout(`\n已写入计划文件：${resolvedWrite}`);
      }
    } else if (writePath && options["dry-run"] && !options.json) {
      stdout("\n（--dry-run 生效，未写入任何文件）");
    }
    return 0;
  }

  if (command === "gate") {
    const comfyuiUrl = options["comfyui-url"] || config.comfyuiBaseUrl;
    const timeoutMs = options.timeout ? Number(options.timeout) : 5000;
    try {
      const result = await checkGate({ comfyuiUrl, fetchImpl, timeoutMs });
      if (options.json) {
        stdout(JSON.stringify(result, null, 2));
      } else if (result.ok) {
        stdout(`门禁通过：ComfyUI (${result.comfyuiUrl}) 队列空闲（running=0, pending=0）`);
      } else {
        stderr(`门禁拦下：ComfyUI (${result.comfyuiUrl}) 队列非空（running=${result.running}, pending=${result.pending}）`);
      }
      return result.ok ? 0 : 1;
    } catch (err) {
      if (options.json) {
        stdout(JSON.stringify({ ok: false, error: err.message }, null, 2));
      } else {
        stderr(`门禁失败：${err.message}`);
      }
      return 1;
    }
  }

  if (command === "history") {
    const promptId = options["prompt-id"];
    if (!promptId) {
      stderr("错误：history 需要 --prompt-id <id>");
      return 2;
    }
    const comfyuiUrl = options["comfyui-url"] || config.comfyuiBaseUrl;
    const timeoutMs = options.timeout ? Number(options.timeout) : 5000;
    const outputDir = options["output-dir"] || "";
    try {
      const history = await fetchPromptHistory({
        promptId,
        comfyuiUrl,
        outputDir,
        fetchImpl,
        timeoutMs,
      });
      if (!history.found) {
        if (options.json) {
          stdout(JSON.stringify(history, null, 2));
        } else {
          stderr(`未在 ComfyUI /history 中找到 prompt_id: ${promptId}`);
        }
        return 1;
      }

      const primary = history.videos[0] || history.outputs[0] || null;
      const resultSnippet = primary
        ? {
            shot: options.shot ? normalizeShotId(options.shot) : "01",
            ...(options["task-id"] ? { taskId: String(options["task-id"]) } : {}),
            promptId: history.promptId,
            file: primary.file,
          }
        : null;

      if (options.json) {
        stdout(JSON.stringify({ ...history, resultSnippet }, null, 2));
      } else {
        stdout(`prompt_id: ${history.promptId} | 状态: ${history.status || "unknown"} | 输出数: ${history.outputs.length}`);
        for (const out of history.outputs) {
          stdout(`  - [${out.isVideo ? "video" : out.bucket}] ${out.file} (type=${out.type}, node=${out.nodeId})`);
        }
        if (resultSnippet) {
          stdout("\n可填入 results 的条目：");
          stdout(JSON.stringify(resultSnippet, null, 2));
        }
      }
      return history.outputs.length > 0 ? 0 : 1;
    } catch (err) {
      if (options.json) {
        stdout(JSON.stringify({ found: false, promptId, error: err.message }, null, 2));
      } else {
        stderr(`查询 /history 失败：${err.message}`);
      }
      return 1;
    }
  }

  if (command === "verify") {
    if (!options.results) {
      stderr("错误：verify 需要 --results <json>");
      return 2;
    }
    const results = readJsonFile(options.results);
    let plan = null;
    if (options.plan) {
      plan = readJsonFile(options.plan);
    } else if (options["canvas-json"]) {
      const canvasData = readJsonFile(options["canvas-json"]);
      plan = buildPlan({
        canvasData,
        config,
        shots: options.shots,
        seconds: options.seconds,
        quality: options.quality,
        resolution: options.resolution,
        audio: options.audio,
        canvasId: options["canvas-id"],
      });
    }

    const { report, outputDir, jsonPath, mdPath } = verifyResults({
      results,
      plan,
      config,
      profileExplicit: Boolean(options.profile),
      seconds: options.seconds,
      quality: options.quality,
      resolution: options.resolution,
      tolerance: options.tolerance,
      audio: options.audio,
      reportDir: options["report-dir"],
      ffprobeBin: options.ffprobe || "ffprobe",
      probeImpl,
    });

    if (options.json) {
      stdout(JSON.stringify({ ...report, reportDir: outputDir, jsonPath, mdPath }, null, 2));
    } else {
      stdout(`验收结果：${report.overallStatus}（通过 ${report.summary.passed}/${report.summary.total}）`);
      for (const s of report.shots) {
        const detail = s.passed
          ? `${s.actual.resolution}, ${s.actual.durationSeconds.toFixed(3)}s, 音轨=${s.actual.audioCount}`
          : s.failures.join("；");
        stdout(`  - 镜 ${s.shot}：${s.status}（${detail}）`);
      }
      stdout(`报告已写入：\n  - Markdown: ${mdPath}\n  - JSON:     ${jsonPath}`);
    }
    return report.passed ? 0 : 1;
  }

  stderr(`未知子命令: ${command}\n\n${usageText()}`);
  return 2;
}

function isDirectEntry() {
  if (!process.argv[1]) return false;
  const entry = path.resolve(process.argv[1]);
  const self = path.resolve(__filename);
  if (process.platform === "win32") {
    return entry.toLowerCase() === self.toLowerCase();
  }
  return entry === self;
}

if (isDirectEntry()) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(`执行失败：${err?.message || err}`);
      process.exitCode = 1;
    });
}
