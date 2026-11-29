import { readFileSync } from "node:fs";

export function readCharacterLimit() {
  const config = JSON.parse(readFileSync(new URL("./billing.json", import.meta.url), "utf8"));
  if (!Number.isSafeInteger(config.maxCharactersPerRequest) || config.maxCharactersPerRequest < 1) {
    throw new Error("billing.json 的 maxCharactersPerRequest 必须为正整数");
  }
  return config.maxCharactersPerRequest;
}

export function countCharacters(text) {
  if (typeof text !== "string" || !text.trim()) throw new Error("每句台词必须包含文字");
  return Array.from(text).length;
}

// Multilingual v2 base rate: one credit per character, excluding custom voice rates.
export function estimateBatch(lines, limit) {
  if (!Array.isArray(lines) || !lines.length) throw new Error("需要非空台词列表");
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("单次上限必须为正整数");
  const roles = new Map();
  let totalCharacters = 0;
  const overLimit = [];
  for (const [index, line] of lines.entries()) {
    if (typeof line?.role !== "string" || !line.role.trim()) throw new Error(`第 ${index + 1} 句缺少角色名`);
    const role = line.role.trim();
    const characters = countCharacters(line.text);
    roles.set(role, (roles.get(role) ?? 0) + characters);
    totalCharacters += characters;
    if (characters > limit) overLimit.push({ line: index + 1, role, characters });
  }
  return { model: "eleven_multilingual_v2", totalCharacters, charactersByRole: Object.fromEntries(roles),
    estimatedBaseCredits: totalCharacters, maxCharactersPerRequest: limit, overLimit };
}
