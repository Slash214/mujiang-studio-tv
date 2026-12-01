import { resolveResourceUrl } from "@/services/api/resources";
import type { CanvasNodeData, StoryboardRow } from "@/types/canvas";


export const sceneViews = {reverse:"反打",left:"左侧",right:"右侧",overhead:"俯视"} as const;
export type SceneDirection=keyof typeof sceneViews;
export function isSceneMaster(node:CanvasNodeData) {
    return !node.metadata?.sceneMasterId && (node.metadata?.assetCategory==="environment" || /^(?:场景[·_：:]|scene[ ·_:])/iu.test(node.title));
}
export function sceneViewPrompt(source:CanvasNodeData,direction:SceneDirection) {
    const position = {reverse:"镜头原地转 180 度看向主图拍摄者原来的位置",left:"机位移到地点左侧，向右看",right:"机位移到地点右侧，向左看",overhead:"从正上方俯看，清楚展示通道、出入口、地面和固定物之间的关系"}[direction];
    return ["以参考图为同一地点的空间依据。"+position+"。场景名："+source.title+"。",
        "准确保留主图中地面、墙壁、出入口和所有固定物的相对位置与尺度。"+(source.metadata?.prompt || ""),
        "只画空场景，无人。所有招牌、菜单和包装均无字，招牌只保留空白发光色块。无标注、无水印。"].join("\n");
}
export function resolveSceneViews(row:StoryboardRow, nodes:CanvasNodeData[], desired:string[]) {
    const directionText=[row.camera,row.videoMotionPrompt,row.motion,row.plotDescription].filter(Boolean).join(" ");
    const direction:SceneDirection|undefined=/反打|回看|回望|店外往里|从门外|从柜台里往外|从店外往里|reverse angle|look(?:s)? back/i.test(directionText)?"reverse":
        /左侧机位|从左侧|camera left/i.test(directionText)?"left":/右侧机位|从右侧|camera right/i.test(directionText)?"right":undefined;
    const result:string[]=[], backgrounds:string[]=[], layouts:string[]=[], missing:string[]=[];
    const byId=new Map(nodes.map(n=>[n.id,n]));
    for(const id of desired){
        const node=byId.get(id);
        if(!node || node.metadata?.sceneDirection==="overhead") continue;
        const isScene=isSceneMaster(node) || row.assetBindings?.some(b=>b.nodeId===id && b.role==="environment");
        result.push(id);
        if(!isScene) continue;
        const variants=nodes.filter(n=>n.metadata?.sceneMasterId===id && (n.metadata.content || n.metadata.storageKey));
        const view=variants.find(n=>n.metadata?.sceneDirection===direction && direction);
        if(view) {result.push(view.id);backgrounds.push(view.id);}
        else {
            backgrounds.push(id);
            if(direction) missing.push(node.title+" · "+sceneViews[direction]);
        }
        const top=variants.find(n=>n.metadata?.sceneDirection==="overhead");
        if(top){const uri=resolveResourceUrl(top.metadata?.storageKey,top.metadata?.content);if(uri) layouts.push(uri);}
    }
    return {ids:[...new Set(result)], backgrounds, layouts, missing};
}
