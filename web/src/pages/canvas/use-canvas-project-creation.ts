import { useRef, useState } from "react";

import { createCanvasWithProject, nextCanvasCreateIntent, type CanvasCreateParams, type CanvasCreateResult, type CanvasOperationIntent } from "@/services/api/canvas-project-link";
import { openLocalCanvasProjectFromBackend } from "@/services/local-workspace-repository";

import type { CanvasNewProjectIntent } from "./canvas-create-project-modal";

/**
 * 首页与「全部项目」新建入口共用的创建流程：`canvas.create` 由后端原子建立同名项目并挂上画布，
 * 本地只从服务端读回。失败后用同样的名称与画幅重试时复用同一 opId 与 canvasId，不会重复建项目。
 */
export function useCanvasProjectCreation({ onCreated, onError }: {
    onCreated: (result: CanvasCreateResult) => void;
    onError: (error: unknown) => void;
}) {
    const [creating, setCreating] = useState(false);
    const [failed, setFailed] = useState(false);
    const inFlight = useRef(false);
    const pending = useRef<CanvasOperationIntent<CanvasCreateParams> | null>(null);

    const create = async (intent: CanvasNewProjectIntent) => {
        if (inFlight.current) return;
        inFlight.current = true;
        setCreating(true);
        setFailed(false);
        try {
            const creation = nextCanvasCreateIntent(pending.current, { title: intent.name, aspectRatio: intent.aspectRatio });
            pending.current = creation;
            const result = await createCanvasWithProject(creation);
            // 已建成功但读回失败时保留意图：重试重放同一 opId，后端返回同一画布，不会重复建项目。
            const loaded = await openLocalCanvasProjectFromBackend(result.canvasId);
            if (!loaded) throw new Error("画布已创建，但读取失败，请重试");
            pending.current = null;
            onCreated(result);
        } catch (error) {
            setFailed(true);
            onError(error);
        } finally {
            inFlight.current = false;
            setCreating(false);
        }
    };

    return { creating, failed, inFlight, create };
}
