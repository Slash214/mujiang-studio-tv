import { requestImageQuestion } from "@/services/api/image";
import { effectiveConfigForCustomChannels, useConfigStore } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import method from "../../../../plugins/mujiang-comfyui/prompts/director-method.md?raw";
import currentRules from "../../../../plugins/mujiang-comfyui/prompts/continuity-rules.txt?raw";

export function directorConfig() {
    return effectiveConfigForCustomChannels(useConfigStore.getState().config,
        useUserStore.getState().features.customChannelsEnabled);
}

export async function directShot(input:unknown, previousLedger:string, config:ReturnType<typeof directorConfig>) {
    const raw = await requestImageQuestion({...config,model:config.textModel,systemPrompt:method+"\n\n"+currentRules},
        [{role:"user",content:JSON.stringify({shot:input,previousLedger})}],()=>{});
    const parsed = JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,"").replace(/\s*\x60\x60\x60$/,""));
    const fields=["subject_definitions","summary","retention_analysis","detailed_description","overall_soundscape","non_diegetic_music"];
    if (typeof parsed.prompt!=="string" || fields.some(field=>!parsed.prompt.includes(field+":")) ||
        typeof parsed.endLedger!=="string" || !parsed.endLedger.trim()) throw new Error("文本模型未返回完整的六段提示词或镜尾站位账本，请检查后重新编译");
    return {prompt:parsed.prompt.trim(),endLedger:parsed.endLedger.trim()};
}
