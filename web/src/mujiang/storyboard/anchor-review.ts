import { resolveResourceUrl } from "@/services/api/resources";
import { deriveNodeVideoFramesViaBackend } from "@/services/video-resource-derive";
import { buildVideoFrameNodes } from "@/lib/canvas/canvas-video-frame-nodes";
import { requestImageQuestion } from "@/services/api/image";
import { directorConfig, layoutDataUrl } from "./director-llm";
import type { CanvasNodeData, StoryboardRow } from "@/types/canvas";

export function anchorSources(row:StoryboardRow,previous:StoryboardRow|undefined,nodes:CanvasNodeData[]) {
    const byId=new Map(nodes.map(n=>[n.id,n]));
    const ready=(id?:string)=>{ const n=id && byId.get(id); return n && (n.metadata?.storageKey || n.metadata?.content) ? n : undefined; };
    const bound=(r:StoryboardRow|undefined,roles:string[]) => (r?.assetBindings ?? []).filter(b=>roles.includes(b.role)).flatMap(b=>ready(b.nodeId) ?? []);
    const characters=bound(row,["character","wardrobe"]);
    const scenes=bound(row,["environment"]);
    const continuous = !row.transition || row.transition === "continuous";
    const interior=bound(continuous ? previous : undefined,["environment"]);
    return {characters,scenes,interior, previousVideo:continuous ? ready(previous?.videoNodeId) : undefined,opening:ready(row.imageNodeId),previousStill:continuous ? ready(previous?.endAnchorNodeId) : undefined};
}
export async function boundaryStill(canvasId:string,row:StoryboardRow,previous:StoryboardRow|undefined,nodes:CanvasNodeData[]) {
    const {previousVideo,opening,previousStill}=anchorSources(row,previous,nodes);
    if(!previousVideo || row.transition==="time_jump" || row.transition==="location_change")return {node:opening || previousStill,derived:false};
    const range=previous?.continuityRange ?? previousVideo.metadata?.continuityRange;
    const req=range ? {timesMs:[Math.floor((range.endFrame-1)*1000/24)]} : {preset:"last" as const};
    const result=await deriveNodeVideoFramesViaBackend(previousVideo,req,{canvasId,idempotencyKey:["anchor-boundary",canvasId,previousVideo.id,previousVideo.metadata?.storageKey,range?.endFrame??"last"].join(":")});
    if(!result?.frames.length) throw new Error("无法提取前镜实际尾帧，请检查前镜视频资源");
    return {node:buildVideoFrameNodes(previousVideo,result.frames.slice(0,1),nodes)[0],derived:true};
}
export function anchorWarnings(review:{angleDegrees:number|null; wardrobe:string; location:string}) {
    const warnings:string[]=[];
    if(review.angleDegrees===null)warnings.push("缺少足够的固定地标，无法判断机位夹角，请人工核对。");
    else if(review.angleDegrees>=90)warnings.push("起点与锚点视角相差约 "+Math.round(review.angleDegrees)+"°，容易出现叠化。建议把锚点改成跟在人物身后、朝门外的同向视角，或明确设计转场。");
    if(review.wardrobe)warnings.push("服装不连续："+review.wardrobe);
    if(review.location)warnings.push("场景不连续："+review.location);
    return warnings;
}
export const anchorPrompt = (row:StoryboardRow) => [
    "以第一张起点画面为连续性依据，绘制本镜最终一帧。连续跟拍沿原拍摄轴向前。仅在剧本要求出门时，摄影机跟在人物身后跨过门槛，朝行进方向拍摄。",
    "以本镜角色参考锁定身份，服装款式、层次与主色沿用起点画面，不能换装。人物离开后，留在身后的角色允许自然出画。",
    "场景主图和方位图是同一地点，保持门框、柜台、墙面、招牌色带的相对位置和主色。画面没有字幕或可读文字。",
    row.plotDescription,row.videoMotionPrompt,row.continuityOut
].filter(Boolean).join("\n");
export async function reviewAnchor(canvasId:string,row:StoryboardRow,previous:StoryboardRow|undefined,nodes:CanvasNodeData[]) {
    const anchor=nodes.find(n=>n.id===row.endAnchorNodeId);
    const url=(n?:CanvasNodeData)=>resolveResourceUrl(n?.metadata?.storageKey,n?.metadata?.content);
    if(!url(anchor))throw new Error("结尾锚点还没有成图");
    const config=directorConfig();
    if(!config.textModel)return ["尚未配置视觉文本模型，机位、服装与场景需要人工核对。"];
    const {node:start}=await boundaryStill(canvasId,row,previous,nodes);
    if(!url(start))return ["没有可用的起点画面，无法比较机位、服装和场景。"];
    const refs=anchorSources(row,previous,nodes);
    const images=[url(start),url(anchor),...refs.interior.map(url)].filter((v):v is string=>!!v);
    const raw=await requestImageQuestion({...config,model:config.textModel,systemPrompt:"你是连续性审片员。只返回 JSON 对象。"},
        [{role:"user",content:[{type:"text",text:"图1为镜间起点，图2为镜尾锚点，后续图片为前镜场景参考。依据固定地标和门的内外估计镜头朝向夹角 angleDegrees（0到180度，无法判断用 null）。比较同一角色可见服装的颜色、款式及同一店铺的固定装潢。已出画的人不算换装。返回 {angleDegrees,wardrobe,location}，后两项为中文差异说明，一致用空串。"},...await Promise.all(images.map(async u=>({type:"image_url" as const,image_url:{url:await layoutDataUrl(u)}})))]}],()=>{});
    const parsed=JSON.parse(raw.replace(/^\s*```(?:json)?\s*|\s*```\s*$/gi,""));
    if ((parsed.angleDegrees!==null && !(Number.isFinite(parsed.angleDegrees)&&parsed.angleDegrees>=0&&parsed.angleDegrees<=180)) || typeof parsed.wardrobe!=="string" || typeof parsed.location!=="string")throw new Error("锚点核对没有返回有效结果，请重试");
    return anchorWarnings(parsed);
}
