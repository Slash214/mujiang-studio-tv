import { createContext, useContext } from "react";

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
};

export const CanvasProjectLinkContext = createContext<CanvasProjectLinkContextValue>({});

export function useCanvasProjectLink() {
    return useContext(CanvasProjectLinkContext);
}
