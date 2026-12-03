import { createContext, useContext } from "react";

import type { ProjectAsset } from "@/services/api/projects";
import type { CanvasNodeData } from "@/types/canvas";

/**
 * 画布级的项目关联信息与入口，供深层节点面板（如配音节点）使用，避免逐层透传。
 * 无 Provider 时（预览、测试）全部为空，按钮会隐藏。
 */
export type CanvasProjectLinkContextValue = {
    linkedProjectId?: string;
    /** 打开项目角色卡选择，把角色卡加入画布。 */
    openProjectCharacters?: () => void;
    /** 未关联项目时打开「关联到项目」。 */
    openAttachProject?: () => void;
    /** 关联项目里能放上画布引用的角色和素材（分镜行「+ 关联」列出它们）。 */
    projectAssets?: ProjectAsset[];
    /** 把项目资产放上画布并返回对应节点；已经在画布上的直接返回原节点。 */
    insertProjectAssets?: (assets: ProjectAsset[]) => Promise<CanvasNodeData[]>;
};

export const CanvasProjectLinkContext = createContext<CanvasProjectLinkContextValue>({});

export function useCanvasProjectLink() {
    return useContext(CanvasProjectLinkContext);
}
