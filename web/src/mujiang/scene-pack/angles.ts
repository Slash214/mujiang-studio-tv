import type { ScenePackDirection } from "@/types/canvas";

/** 换机位通用前缀，出自《场景多视角模板》第 2 节：图 1 是锁定的无人主参考图，只移动相机。 */
export const SCENE_PACK_PREFIX =
    "图1是该场景已锁定的主参考图（无人空镜）。保持同一物理空间：建筑结构、门窗位置、家具摆放、材质颜色、光线方向和画风都不变。只移动相机，不要重新发明这个房间，不要增删标志性道具，不要出现人物和文字。";

/** 每次追加的一致性约束，出自模板第 5 节。 */
export const SCENE_PACK_SUFFIX =
    "没有人物、脸、文字、标题、水印、分屏。不要把门窗移到别的墙，不要镜像空间，不要把家具左右对调。不要换画风。";

export type ScenePackAngle = { key: string; label: string; direction?: ScenePackDirection; prompt: string; defaultOn: boolean };

/** 默认勾选反打、侧面、俯视；提示词可在确认框里按具体场景补全。 */
export const SCENE_PACK_ANGLES: ScenePackAngle[] = [
    {
        key: "reverse", label: "反打", direction: "S", defaultOn: true,
        prompt: "相机原地旋转 180 度，看向图1里相机身后的那一面空间。必须清楚看到图1中看不到的另一面，不能把图1同一面墙再拍一次。正反两张的左右关系必须对得上。",
    },
    {
        key: "side-left", label: "侧面（左）", direction: "W", defaultOn: true,
        prompt: "相机移到图1画面左侧的墙边，沿空间纵向看向右侧和深处。左侧最近的家具作为前景边缘入画，不要挡住标志性道具。35mm，家具左右关系与图1一致。",
    },
    {
        key: "top", label: "俯视", direction: "top", defaultOn: true,
        prompt: "生成同一空间的 90 度正俯视图，像带家具的平面布置图，但保持同样的画风，不要纯线框。比例正确，不改相对位置。",
    },
    {
        key: "side-right", label: "侧面（右）", direction: "E", defaultOn: false,
        prompt: "相机移到图1画面右侧的墙边，沿空间纵向看向左侧和深处。右侧最近的家具作为前景边缘入画，不要挡住标志性道具。35mm，家具左右关系与图1一致。",
    },
    {
        key: "detail", label: "局部特写", defaultOn: false,
        prompt: "相机靠近图1里最有辨识度的一处道具，拍它的局部特写。背景虚化，但仍能认出所在空间的主色和灯光。光线方向不变，不改道具外形。85mm，浅景深。",
    },
];

/** 组装一张角度图的完整提示词：通用前缀 → 空间说明（可选）→ 机位 → 一致性约束。 */
export function scenePackPrompt(anglePrompt: string, spaceNote: string) {
    const note = spaceNote.trim();
    return [SCENE_PACK_PREFIX, note ? `空间说明：${note}` : "", anglePrompt.trim(), SCENE_PACK_SUFFIX].filter(Boolean).join("\n");
}
