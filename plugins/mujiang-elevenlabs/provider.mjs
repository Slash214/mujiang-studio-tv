import { setTimeout as wait } from "node:timers/promises";
import { countCharacters, readCharacterLimit } from "./billing.mjs";
import definition from "./package.json" with {type:"json"};

const provider = definition.beeftv.contributes.providers[0];
const origin = provider.baseUrl;

export async function models() {
  return definition.mujiangModels.map(entry => ({...entry}));
}

export async function submit(request, ctx) {
  if (ctx.config.baseUrl?.replace(/\/$/, "") !== origin || !ctx.config.apiKey) {
    return { status: "failed", message: "请在幕匠渠道设置中填写 ElevenLabs 官方地址和密钥" };
  }
  const model = request.model || definition.mujiangModels[0].id;
  const spec = definition.mujiangModels.find(entry => entry.id === model);
  const voice = request.extra?.audioVoice;
  if (!/^[A-Za-z0-9]{20}$/.test(voice) || !spec || typeof request.prompt !== "string" || !request.prompt.trim()) {
    return { status: "failed", message: "请选择已绑定的 ElevenLabs 音色并填写台词" };
  }
  try {
    const count = countCharacters(request.prompt);
    const limit = readCharacterLimit();
    if (count > limit) return { status: "failed", message: `台词共 ${count} 字，超过单次上限 ${limit} 字，请拆分后重新预估。` };
  } catch {
    return { status: "failed", message: "请检查配音插件 billing.json 的单次字符上限" };
  }
  const options = request.providerOptions?.[provider.id] ?? {};
  const body = { model_id: model, text: request.prompt };
  const settings = {};
  for (const key of spec.voiceSettings) {
    const value = options[key];
    if (value == null || value === "") continue;
    const min = key === "speed" ? 0.7 : 0;
    const max = key === "speed" ? 1.2 : 1;
    if (!Number.isFinite(value) || value < min || value > max) {
      return {status: "failed", message: `音色参数 ${key} 需在 ${min} 至 ${max} 之间`};
    }
    settings[key] = value;
  }
  if (Object.keys(settings).length) body.voice_settings = settings;
  if (spec.enforceLanguage && options.language_code) body.language_code = options.language_code;
  if (["eleven_v4", "eleven_v4_turbo", "eleven_v3"].includes(model) && /<break\b/i.test(body.text)) {
    return { status: "failed", terminal: true, message: "当前模型不支持 SSML break，请用标点或表演标签表示停顿" };
  }
  const timed = options.withTimestamps === true;
  const format = options.outputFormat ?? spec.defaultOutputFormat ?? provider.defaultOutputFormat;
  if (!["mp3_44100_128", "mp3_44100_192"].includes(format)) {
    return {status:"failed", terminal:true, message:"配音输出格式需选 44.1 kHz MP3，128 或 192 kbps"};
  }
  const endpoint = origin + "/v1/text-to-speech/" + voice + (timed ? "/with-timestamps" : "");
  const send = selected => sendSpeech(endpoint, selected, body, timed, ctx);
  const first = await send(format);
  if (!first.formatDenied) return first;

  const warning = "当前 ElevenLabs 套餐不支持 192 kbps，已回退到 128 kbps";
  try {
    const fallback = await send("mp3_44100_128");
    if (fallback.status === "succeeded") {
      fallback.message = warning;
      fallback.result.audios[0].metadata.formatWarning = warning;
    } else {
      fallback.message = warning + "；" + fallback.message;
    }
    return fallback;
  } catch {
    throw new Error(warning + "；128 kbps 配音结果尚未确认，请核对账号生成记录");
  }
}

async function sendSpeech(endpoint, format, body, timed, ctx) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(endpoint + "?output_format=" + format, {
      method: "POST", redirect: "error", signal: ctx.signal,
      headers: { [provider.auth.header]: ctx.config.apiKey, "Content-Type": "application/json", Accept: timed ? "application/json" : "audio/mpeg" },
      body: JSON.stringify(body)
    });
    const cost = response.headers.get("character-cost");
    const usage = cost !== null && /^\d+(?:\.\d+)?$/.test(cost) && Number.isFinite(Number(cost)) ? {characterCost:Number(cost)} : undefined;
    if (response.ok) {
      try {
        return await readSpeech(response, timed, usage, format);
      } catch (error) {
        if (!usage) throw error;
        return {status:"failed", terminal:true, result:{usage}, message:"ElevenLabs 已报告用量，返回的音频或时间戳无效，请核对生成记录"};
      }
    }
    const detail = (await response.json().catch(() => ({})))?.detail;
    const code = detail?.code || detail?.status || detail?.type;
    if (format === "mp3_44100_192" && (cost === null || usage?.characterCost === 0) &&
        [400,401,402,403,422].includes(response.status) && deniedByFormatEntitlement(detail, code)) {
      return {formatDenied:true};
    }
    const pause = throttleDelay(response, code, attempt);
    if (!usage?.characterCost && pause !== null && attempt < 2 && pause <= 15000) {
      await wait(pause, undefined, { signal: ctx.signal });
      continue;
    }
    const reasons = {
      400: code === "text_too_long" ? "台词过长，请拆分文本" : "请检查文本和模型参数",
      401: "请检查渠道密钥", 402: "额度不足，请检查账号余额", 403: "请检查音色权限、密钥范围和 IP 白名单",
      404: "音色或模型不可用，请检查角色绑定",
      429: code === "concurrent_limit_exceeded" ? "并发已满，请等待正在生成的任务" : code === "system_busy" ? "服务繁忙，请稍后再试" : "请求频率受限，请稍后再试"
    };
    const reason = reasons[response.status];
    if (reason && (response.status !== 429 || code || usage)) return { status: "failed", terminal: true, httpStatus: response.status, result: {usage}, message: `ElevenLabs HTTP ${response.status}，${reason}` };
    if (usage) return {status:"failed", terminal:true, httpStatus:response.status, result:{usage}, message:`ElevenLabs HTTP ${response.status}，已报告用量，请核对账号生成记录`};
    // Transport and server errors leave the paid submission outcome uncertain.
    throw new Error(`ElevenLabs HTTP ${response.status}`);
  }
}

function deniedByFormatEntitlement(detail, code) {
  if (code === "output_format_not_allowed") return true;
  const message = typeof detail === "string" ? detail : detail?.message;
  return typeof message === "string" && /mp3_44100_192|192\s*k(?:b|bit)|output format/i.test(message) &&
    /subscription|subscribed|tier|pricing plan|creator plan|your plan/i.test(message) &&
    /only available|not available|not allowed|not support|does not include|requires?|upgrade|access to/i.test(message);
}

function throttleDelay(response, code, attempt) {
  if (response.status !== 429) return null;
  const delays = {rate_limit_exceeded: 1000 * 2 ** attempt + Math.random() * 500, concurrent_limit_exceeded: 3000, system_busy: 5000};
  if (!Object.hasOwn(delays, code)) return null;
  const header = response.headers.get("retry-after");
  const seconds = header == null ? NaN : Number(header);
  const retryAfter = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Math.max(delays[code], Number.isFinite(retryAfter) ? retryAfter : 0);
}

async function readSpeech(response, timed, usage, format) {
  let bytes, alignment;
  if (timed) {
    const data = await response.json();
    alignment = data.alignment;
    const chars = alignment?.characters, starts = alignment?.character_start_times_seconds, ends = alignment?.character_end_times_seconds;
    if (!Array.isArray(chars) || !chars.length || !Array.isArray(starts) || !Array.isArray(ends) ||
        starts.length !== chars.length || ends.length !== chars.length ||
        !chars.every((c, i) => typeof c === "string" && Number.isFinite(starts[i]) && Number.isFinite(ends[i]) && starts[i] >= 0 && ends[i] >= starts[i])) {
      throw new Error("ElevenLabs 返回的字符时间戳无效");
    }
    alignment = {characters: chars, character_start_times_seconds: starts, character_end_times_seconds: ends};
    bytes = Buffer.from(data.audio_base64, "base64");
  } else {
    if (response.headers.get("content-type")?.split(";")[0] !== "audio/mpeg") throw new Error("ElevenLabs 返回的内容不是 MP3");
    bytes = Buffer.from(await response.arrayBuffer());
  }
  if (!(bytes.subarray(0, 3).toString() === "ID3" || (bytes[0] === 255 && (bytes[1] & 224) === 224))) throw new Error("ElevenLabs 返回的内容不是 MP3");
  return {status: "succeeded", result: {usage, audios: [{
    kind: "audio", mimeType: "audio/mpeg", dataUrl: "data:audio/mpeg;base64," + bytes.toString("base64"),
    metadata: {outputFormat: format, ...(timed ? {alignment} : {})}
  }]}};

}

export async function query() {
  return { status: "failed", message: "该配音接口同步返回音频，没有可查询的任务号" };
}
