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
  const response = await fetch(`${origin}/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
    method: "POST", redirect: "error", signal: ctx.signal,
    headers: { [provider.auth.header]: ctx.config.apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
    body: JSON.stringify(body)
  });
  if (!response.ok) {
    // A failed result without a task ID authorizes route fallback. After a paid
    // POST, let the host record submission_unknown instead.
    throw new Error(`ElevenLabs HTTP ${response.status}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (response.headers.get("content-type")?.split(";")[0] !== "audio/mpeg" ||
      !(bytes.subarray(0, 3).toString() === "ID3" || (bytes[0] === 255 && (bytes[1] & 224) === 224))) {
    throw new Error("ElevenLabs 返回的内容不是 MP3");
  }
  return { status: "succeeded", result: { audios: [{
    kind: "audio", mimeType: "audio/mpeg", dataUrl: "data:audio/mpeg;base64," + bytes.toString("base64")
  }] } };
}

export async function query() {
  return { status: "failed", message: "该配音接口同步返回音频，没有可查询的任务号" };
}
