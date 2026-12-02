import { parseDirectorReply, type T8PromptInput } from "../../../../plugins/mujiang-comfyui/lib/t8-prompt.mjs";
import { requestImageQuestion } from "@/services/api/image";
import { effectiveConfigForCustomChannels, useConfigStore } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import method from "../../../../plugins/mujiang-comfyui/prompts/director-method.md?raw";
import currentRules from "../../../../plugins/mujiang-comfyui/prompts/continuity-rules.txt?raw";

export function directorConfig() {
    return effectiveConfigForCustomChannels(useConfigStore.getState().config,
        useUserStore.getState().features.customChannelsEnabled);
}

export async function layoutDataUrl(url:string) {
    if(url.startsWith("data:image/")) return url;
    const local=new URL(url,location.origin);
    if(local.origin!==location.origin || !local.pathname.startsWith("/api/resources/")) throw new Error("请先把俯视布局图保存到平台");
    const response=await fetch(local,{credentials:"same-origin"});
    if(!response.ok) throw new Error("无法读取俯视布局图");
    const blob=await response.blob();
    return new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error("布局图读取失败"));reader.readAsDataURL(blob);});
}

export class DirectorModelError extends Error {}

export async function directShot(input:T8PromptInput & {layoutGuides:string[];endAnchor?:string}, previousLedger:string, config:ReturnType<typeof directorConfig>) {
    const {layoutGuides,endAnchor,...shot}=input;
    const guides=await Promise.all(layoutGuides.map(layoutDataUrl));
    const anchor = endAnchor ? await layoutDataUrl(endAnchor) : undefined;
    try {
        const raw = await requestImageQuestion({...config,model:config.textModel,systemPrompt:method+"\n\n"+currentRules+(input.subShots?.length ? "\nThis row explicitly requests edited cuts. Use the supplied subShots, not the unstructured videoMotionPrompt. Also return cutDescriptions: one concise English description per subShot in the given order, including its shot size, camera, action and any applicable lighting or end-anchor cues. Do not put timestamps, picture labels, shot labels or quoted speech inside these descriptions. Put scripted speech only inside detailed_description. The caller binds the supplied timestamps, angle images and exact dialogue." : "")},
        [{role:"user",content:[{type:"text",text:JSON.stringify({shot,previousLedger})},...guides.map(url=>({type:"image_url" as const,image_url:{url}})), ...(anchor ? [{type:"text" as const,text:"下一张是结尾锚点图。镜尾逐项匹配图中的人物、服装、动作、朝向、遮挡、机位及站位，把可见落点写入正文与 endLedger。用自然语言描述，不使用图片或视频槽位标签。保留 No readable text；无对白镜头保留 No voices。"}, {type:"image_url" as const,image_url:{url:anchor}}] : [])]}],()=>{});
        return parseDirectorReply(raw, input);
    } catch (error) {
        if (error instanceof Error && error.name === "AbortError") throw error;
        throw new DirectorModelError(error instanceof Error ? error.message : "文字模型调用失败");
    }
}
