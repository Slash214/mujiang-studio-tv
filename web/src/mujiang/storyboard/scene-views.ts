import { resolveResourceUrl } from "@/services/api/resources";
import type { CanvasNodeData, StoryboardRow } from "@/types/canvas";


export const exteriorSceneTitle = (title:string) => /店外|室外|门口|屋檐|exterior/i.test(title);
export const reverseInteriorGuide = "Picture 1 fixes the camera location and exterior geometry. Picture 2 is the interior of this exact location. Match the colors of walls, shelves and fascia and their positions behind the windows.";
export const sceneViews = {reverse:"反打",left:"左侧",right:"右侧",overhead:"俯视"} as const;
export type SceneDirection=keyof typeof sceneViews;
export function isSceneMaster(node:CanvasNodeData) {
    return !node.metadata?.sceneMasterId && (node.metadata?.assetCategory==="environment" || /^(?:场景[·_：:]|scene[ ·_:])/iu.test(node.title));
}
export function sceneViewPrompt(source:CanvasNodeData,direction:SceneDirection) {
    const position = {
        reverse: "Reverse angle, 180-degree camera turn. Place the camera on the opposite side of the set, looking back toward where the original camera stood. Reveal the wall or entrance behind the original camera. The former background is now behind the camera.",
        left: "Left-side angle. Move the camera to the far LEFT wall and rotate it 90 degrees to face RIGHT across the set. Show side profiles of the fixed furniture and the opposite wall; the original front-to-back aisle now runs horizontally.",
        right: "Right-side angle. Move the camera to the far RIGHT wall and rotate it 90 degrees to face LEFT across the set. Show the opposite side profiles of the furniture, with reversed depth and occlusion compared to the left view.",
        overhead: "True top-down overhead view. Move directly above the center and aim straight at the floor. Show the footprint of the entrances, fixed furniture and walkable aisles.",
    }[direction];
    return [position, "Construct a new camera view of the same physical location shown in the reference image. Use the supplied interior master as the location reference even for an exterior reverse shot. Preserve the exact wall, shelving, counter and fascia colors, the order of colored bands, glass mullions and checkout layout. Match its architecture, lighting, material and weather. Keep the door, windows and furniture fixed in world space while changing perspective. Empty set. Every sign and package is a blank color block without letters, symbols or numbers.",
        "地点：" + source.title, "场景设定，仅用于识别地点、材质与气候：" + (source.metadata?.prompt || ""), position].join("\n");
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
        const view=variants.slice().reverse().find(n=>n.metadata?.sceneDirection===direction && direction);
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
