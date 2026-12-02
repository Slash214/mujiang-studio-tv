import {guardDirectorText} from "./director-sampling-prompt.mjs";

const continuingLead = "Continuing directly from the previous moment.";
const value = text => typeof text === "string" ? text.trim() : "";

function movement(text) {
  // Convert editorial changes of shot into physical camera movement before translation.
  return value(text)
    .replace(/(?:硬切|跳切|快切|切换|切镜头|切镜|剪接|剪辑)(?:到|至|为)?|切(?:到|至|向)|切(?=[^，。；\n]{1,12}(?:特写|近景|远景|全景|镜头))/gu, "镜头平滑移向")
    .replace(/\b(?:hard\s+cut|jump\s+cut|smash\s+cut|cut(?:s)?|switch(?:es)?)\s+(?:to|into)\b/gi, "the camera smoothly reframes on");
}

function beats(row) {
  const source = value(row.timeBeats) || value(row.motion) || value(row.videoMotionPrompt) || value(row.plotDescription);
  return source.split(/[，、。！？；;\n]+|\.\s+|(?:然后|接着|随后|最后|\bthen\b|\bnext\b|\bfinally\b)/iu)
    .map(part => part.replace(/^\s*(?:\[?\d+(?:\.\d+)?\s*[-–~至]\s*\d+(?:\.\d+)?\s*(?:秒|s)?\]?\s*[:：]?)?/u, "").trim())
    .filter(Boolean);
}

export function t8ActionWarning(row = {}) {
  const seconds = Number(row.durationSeconds);
  const count = beats(row).length;
  if (!Number.isFinite(seconds) || seconds <= 3 || count >= Math.ceil(seconds / 3)) return "";
  return `动作不足，建议缩短到 ${Math.max(1, count) * 3} 秒或补充动作`;
}

function speechLines(raw, subjects) {
  const text = value(raw);
  if (!text || /^(?:[（(]?\s*(?:无(?:人声|台词|对白|对话)?|没有(?:台词|对白|对话)|none|no (?:dialogue|voices)|n\/?a|[-—/]+)\s*[)）]?)[。.!！]?$/iu.test(text)) return [];
  if (/^[（(]?\s*(?:无(?:对白|对话|台词|人声)|仅(?:有)?环境[声音])(?:[，,；;][^）)\n]*)?[）)]?[。.]?$/u.test(text)) return [];
  const characters = subjects.map((s, i) => ({...s, number:i+1})).filter(s => s.role === "character");
  return text.split(/\r?\n/).map(value).filter(Boolean).map(line => {
    const tagged = line.match(/^([^:：]{1,60})[:：]\s*(.*)$/u);
    const label = tagged ? tagged[1].replace(/[（(][^()（）]*[)）]/gu,"").trim() : "";
    const tone = tagged?.[1].match(/[（(]([^()（）]+)[)）]/u)?.[1] || "";
    const speaker = label ? characters.find(s => s.name === label || s.speakerName === label)
      : characters.length === 1 ? characters[0] : undefined;
    const spoken = value(tagged?.[2] ?? line).replace(/^(?:“([\s\S]*)”|「([\s\S]*)」|"([\s\S]*)")$/u, (_,a,b,c)=>a??b??c);
    return {speaker: speaker ? `<Subject ${speaker.number}>` : label || "the scripted speaker", number:speaker?.number, tone, spoken};
  }).filter(line=>line.spoken);
}

function blockingLine(state) {
  return [value(state?.start) && "Start: " + value(state.start), value(state?.end) && "End: " + value(state.end)].filter(Boolean).join("; ");
}

function renderCuts(cuts, translated) {
  return cuts.map((cut,index) => {
    const ms = Math.round(cut.startSec * 1000);
    const clock = [Math.floor(ms / 60000), Math.floor(ms / 1000) % 60].map(n=>String(n).padStart(2,"0")).join(":") + "." + String(ms%1000).padStart(3,"0");
    const label = "[Shot " + (index+1) + "]";
    const refs = cut.refs?.map(n=>"<Picture "+n+">").join(", ");
    return label + " At " + clock + ", the camera cuts to " + (translated?.[index] ?? [cut.shotSize,cut.camera,cut.action].filter(Boolean).join(". ")) + "." +
      (cut.angle ? " <Picture " + cut.angle + "> is the camera angle for " + label + "." : "") +
      (refs ? " Additional references for " + label + ": " + refs + "." : "");
  }).join("\n");
}

export function parseDirectorReply(raw, input) {
  const json = raw.trim().replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\s*\x60\x60\x60$/, "");
  const { prompt, endLedger, cutDescriptions } = JSON.parse(json);
  const fields = ["subject_definitions", "summary", "retention_analysis", "detailed_description", "overall_soundscape", "non_diegetic_music"];
  if (typeof prompt !== "string" || fields.some(field => !prompt.includes(field + ":")) ||
      typeof endLedger !== "string" || !endLedger.trim()) throw new Error("导演编译缺少六段正文或镜尾站位账本，请检查后重新编译");
  const spoken = [...prompt.matchAll(/<d>([\s\S]*?)<\/d>/gi)].map(([, line]) => line.replace(/^\s*\[Chinese\]\s*/i, "").trim());
  const expected = speechLines(input.row?.dialogue, input.subjects ?? []).map(line => line.spoken);
  if (spoken.length !== expected.length || spoken.some((line, index) => line !== expected[index])) {
    throw new Error("导演编译改动了剧本台词，请检查后重新编译");
  }
  const count = (input.subjects?.length ?? 0) + (input.openingFrame ? 1 : 0);
  for (const [, number] of prompt.matchAll(/<Picture\s+(\d+)>/gi)) {
    if (Number(number) < 1 || Number(number) > count) throw new Error("导演编译引用了不存在的图片，请检查参考图");
  }
  const missingBackgrounds = (input.backgrounds ?? []).filter(binding => !prompt.toLowerCase().includes(binding.toLowerCase()));
  const normalized = prompt.replace(/<d>\s*(?:\[Chinese\]\s*)?/gi, "<d>[Chinese] ");
  const withBackgrounds = missingBackgrounds.length
    ? normalized.replace("detailed_description:", "detailed_description:\n" + missingBackgrounds.join(". ") + ".")
    : normalized;
  // The director manual also covers edited sequences. Within one storyboard row
  // the model needs temporal beats of one take, not several indexed shots.
  const start = withBackgrounds.indexOf("detailed_description:") + "detailed_description:".length;
  const end = withBackgrounds.indexOf("overall_soundscape:",start);
  if (end < start) throw new Error("导演编译的动作段和声音段顺序不正确");
  const blocking = blockingLine(input.continuity);
  if (input.subShots?.length) {
    if (!Array.isArray(cutDescriptions) || cutDescriptions.length !== input.subShots.length ||
        cutDescriptions.some(item=>!value(item) || /<d>|<Picture|\[Shot\s+\d+\]|\d{2}:\d{2}\.\d{3}/i.test(item)))
      throw new Error("导演编译缺少逐刀机位和动作说明，请重新编译");
    // Only the authored cut list supplies clock, picture slots and cut order.
    // Keep validated speech, including its speaker, using the script's bindings.
    const f = sourceFields(input);
    const dialogue = f.lines.map(line=>line.speaker+" says: <d>[Chinese] "+line.spoken+"</d>").join("\n");
    const structured = [blocking && "Blocking: "+blocking,renderCuts(input.subShots,cutDescriptions), ...(input.backgrounds ?? []),dialogue].filter(Boolean).join("\n");
    const before = withBackgrounds.slice(0,start), after = withBackgrounds.slice(end);
    if (/<d>/i.test(before+after)) throw new Error("导演编译把对白写在动作段外，请重新编译");
    return {prompt:guardDirectorText(before+"\n"+structured+"\n\n"+after),endLedger:value(input.continuity?.end) || endLedger.trim()};
  }
  let detail = withBackgrounds.slice(start,end).replace(/\[Shot\s+\d+\]/gi, "");
  const seconds = Number(input.row?.durationSeconds);
  if (spoken.length && seconds > 3) {
    const last = Math.floor((seconds - 2) * 10) / 10;
    detail = " All scripted speech occurs between 1.0s and " + last +
      "s. After the final syllable the speaker closes their mouth; only ambience continues.\n" + detail.trimStart();
  }
  const singleTake = withBackgrounds.slice(0,start) + (blocking ? "\nBlocking: "+blocking+"\n" : "") +
    " One unbroken camera take, with all action beats seen along the same continuous camera path.\n" +
    detail.trim() + "\n\n" + withBackgrounds.slice(end);
  return { prompt: guardDirectorText(singleTake), endLedger: value(input.continuity?.end) || endLedger.trim() };
}

function lead(text, continuing) {
  if (!continuing || text.trimStart().startsWith(continuingLead)) return text;
  return continuingLead + "\n" + text;
}

function render(input, fields) {
  const subjects = input.subjects ?? [];
  const offset = input.openingFrame ? 1 : 0;
  const definitions = subjects.map((s,i) => `<Subject ${i+1}> is ${fields.names[i] || s.name || s.role} in <Picture ${i+1+offset}>`);
  if (offset) definitions.unshift("<Picture 1> anchors the opening composition");
  const retention = subjects.map((s,i) => `<Subject ${i+1}> (appears in [Shot 1]): fully_preserved - ${fields.retention[i] || fields.names[i] || s.name}. ${s.role === "character" ? "Keep a single instance of this character." : ""}`.trim());
  const ratio = value(input.aspectRatio) || "16:9";
  const framing = ratio === "9:16" ? "Vertical 9:16." : ratio === "16:9" ? "Horizontal 16:9." : `Frame aspect ratio ${ratio}.`;
  const sounds = fields.lines;
  const dialogue = sounds.map(s => `${s.speaker}${s.number ? ` (S${s.number})` : ""}, on-screen${s.tone ? ", "+s.tone : ""}, says: <d>[Chinese] ${s.spoken}</d>`).join("\n");
  const speakers = [...new Set(sounds.map(s=>s.speaker))];
  const soundRule = !sounds.length ? "No voices, no dialogue, no whispering, no humming, no singing."
    : sounds.length === 1 ? `Only ${speakers[0]} speaks, one line. No other voices.`
    : `Only ${speakers.join(" and ")} may speak the ${sounds.length} scripted lines, in order. No other voices.`;
  const prompt = [
    "subject_definitions: " + (definitions.length ? definitions.join("; ")+ "." : "No picture references."),
    "summary: [reference generation] " + (fields.summary || fields.action),
    "retention_analysis: " + (retention.join("\n") || "Maintain visual continuity throughout the shot."),
    "detailed_description: " + [blockingLine(input.continuity) && "Blocking: "+blockingLine(input.continuity),fields.style,framing,
      !input.subShots?.length && "One smooth continuous take with no cuts; the camera moves slowly and fluidly.",
      input.subShots?.length ? renderCuts(input.subShots) : "[Shot 1] " + [fields.action,fields.beats,fields.camera].filter(Boolean).join(" "),dialogue].filter(Boolean).join("\n"),
    "overall_soundscape: " + [fields.sound || "Natural ambient sound.",soundRule].join(" "),
    "non_diegetic_music: N/A",
  ].join("\n\n");
  return guardDirectorText(lead(prompt, input.continuing));
}

function sourceFields(input) {
  const row = input.row ?? {};
  const subjects = input.subjects ?? [];
  const action = input.subShots?.length ? input.subShots.map(cut=>cut.action).join(". ") : movement(row.videoMotionPrompt || row.motion || row.plotDescription);
  return {summary:movement(row.plotDescription) || action, action, beats:movement(row.timeBeats), camera:movement(row.camera),
    style:value(input.style), sound:value(row.audioEffects), names:subjects.map(s=>value(s.name)), retention:subjects.map(s=>value(s.retention)),
    lines:speechLines(row.dialogue, subjects).map(line=>({...line, tone:line.tone || value(row.emotion)}))};
}

export function compileT8Prompt(input) {
  const manual = value(input.override) ? input.override : "";
  return {prompt:manual ? lead(manual,input.continuing) : render(input,sourceFields(input)),warning:t8ActionWarning(input.row)};
}

export async function compileTranslatedT8Prompt(input, translate) {
  if (value(input.override)) return compileT8Prompt(input);
  const f = sourceFields(input);
  const names = [...new Set((input.subjects ?? []).filter(s => s.role === "character")
    .flatMap(s => [value(s.name), value(s.speakerName)]).filter(name => name && /\p{Script=Han}/u.test(name)))].sort((a,b)=>b.length-a.length);
  const translateField = async text => {
    if (!text || !/\p{Script=Han}/u.test(text)) return movement(text);
    // Translate whole clauses while retaining bound identities, even with an MT
    // engine that transliterates or literally translates Chinese given names.
    const parts = [{text, protected:false}];
    for (const name of names) {
      for (let i=parts.length-1;i>=0;i--) {
        if (parts[i].protected || !parts[i].text.includes(name)) continue;
        const pieces=parts[i].text.split(name).flatMap((piece,j)=>[
          ...(j ? [{text:name,protected:true}] : []), ...(piece ? [{text:piece,protected:false}] : [])]);
        parts.splice(i,1,...pieces);
      }
    }
    const translated=await Promise.all(parts.map(part=>part.protected || !/\p{Script=Han}/u.test(part.text) ? part.text : translate(part.text)));
    const result=value(translated.join(" "));
    if (!result) throw new Error("T8 提示词翻译为空，请重试或编辑英文预览");
    return movement(result);
  };
  const keys = ["summary","action","beats","camera","style","sound"];
  const translated = await Promise.all(keys.map(key => translateField(f[key])));
  keys.forEach((key,i)=>{ f[key]=translated[i]; });
  f.retention = await Promise.all(f.retention.map(translateField));
  f.names = await Promise.all(f.names.map((name,i) => input.subjects[i].role === "character" ? name : translateField(name)));
  f.lines = await Promise.all(f.lines.map(async line => ({...line,tone:await translateField(line.tone)})));
  return {prompt:render(input,f),warning:t8ActionWarning(input.row)};
}

// H3C resolves @imageN against wired Timeline slots, then numbers this box's
// pictures in ascending slot order. Subject order belongs to the storyboard,
// so bind every authored Picture mention to its actual slot before rendering.
export function bindTimelinePictures(prompt, subjectIds, slots, openingId) {
  const localIds = [...new Set([openingId, ...subjectIds].filter(Boolean))];
  const lookup = id => {
    const slot = slots.get(id);
    if (!slot) throw new Error("连续段提示词引用的图片未连接：" + id);
    return "@" + slot;
  };
  if (!/subject_definitions\s*:|<Picture\s+\d+>/i.test(prompt)) {
    return [...subjectIds.map(lookup), prompt].join(" ");
  }
  const used = new Set();
  const bound = prompt.split(/(<d>[\s\S]*?<\/d>)/i).map(part => {
    if (/^<d>/i.test(part)) return part;
    return part.replace(/<Picture\s+(\d+)>/gi, (_,raw) => {
      const id = localIds[Number(raw)-1];
      if (!id) throw new Error(`连续段提示词的 Picture ${raw} 没有对应图片，请检查参考图或编辑后的提示词`);
      used.add(id);
      return lookup(id);
    });
  }).join("");
  const missing = subjectIds.filter(id => !used.has(id)).map(lookup);
  return missing.length ? [bound,...missing].join(" ") : bound;
}
