import { requestImageQuestion } from "@/services/api/image";
import { effectiveConfigForCustomChannels, useConfigStore } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import method from "../../../../plugins/mujiang-comfyui/prompts/director-method.md?raw";
import currentRules from "../../../../plugins/mujiang-comfyui/prompts/continuity-rules.txt?raw";

export function directorConfig() {
    return effectiveConfigForCustomChannels(useConfigStore.getState().config,
        useUserStore.getState().features.customChannelsEnabled);
}

async function layoutDataUrl(url:string) {
    if(url.startsWith("data:image/")) return url;
    const local=new URL(url,location.origin);
    if(local.origin!==location.origin || !local.pathname.startsWith("/api/resources/")) throw new Error("请先把俯视布局图保存到平台");
    const response=await fetch(local,{credentials:"same-origin"});
    if(!response.ok) throw new Error("无法读取俯视布局图");
    const blob=await response.blob();
    return new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error("布局图读取失败"));reader.readAsDataURL(blob);});
}

export async function directShot(input:{layoutGuides:string[]}, previousLedger:string, config:ReturnType<typeof directorConfig>) {
    const {layoutGuides,...shot}=input;
    const guides=await Promise.all(layoutGuides.map(layoutDataUrl));
    const raw = await requestImageQuestion({...config,model:config.textModel,systemPrompt:method+"\n\n"+currentRules},
        [{role:"user",content:[{type:"text",text:JSON.stringify({shot,previousLedger})},...guides.map(url=>({type:"image_url" as const,image_url:{url}}))]}],()=>{});
    const parsed = JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,"").replace(/\s*\x60\x60\x60$/,""));
    const fields=["subject_definitions","summary","retention_analysis","detailed_description","overall_soundscape","non_diegetic_music"];
    if (typeof parsed.prompt!=="string" || fields.some(field=>!parsed.prompt.includes(field+":")) ||
        typeof parsed.endLedger!=="string" || !parsed.endLedger.trim()) throw new Error("文本模型未返回完整的六段提示词或镜尾站位账本，请检查后重新编译");
    return {prompt:parsed.prompt.trim(),endLedger:parsed.endLedger.trim()};
}
