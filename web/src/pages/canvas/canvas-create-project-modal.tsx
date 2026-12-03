import { Input, Segmented } from "antd";
import { useState } from "react";

import { AppModal } from "@/components/ui/product/app-modal/app-modal";
import type { CanvasAspectRatio } from "@/services/api/canvas-project-link";

export type CanvasProjectAspectRatio = CanvasAspectRatio;
export type CanvasNewProjectIntent = { name: string; aspectRatio: CanvasAspectRatio };

const aspectRatioOptions: Array<{ label: string; value: CanvasProjectAspectRatio }> = [
    { label: "16:9 横屏", value: "16:9" },
    { label: "9:16 竖屏", value: "9:16" },
];

/** 首页与「全部项目」共用的新建入口：名称与画幅一起提交，由后端建立同名项目并挂上画布。 */
export function CanvasCreateProjectModal({ open, creating, onCancel, onCreate }: {
    open: boolean;
    creating: boolean;
    onCancel: () => void;
    onCreate: (intent: CanvasNewProjectIntent) => void;
}) {
    const [name, setName] = useState("");
    const [aspectRatio, setAspectRatio] = useState<CanvasProjectAspectRatio>("16:9");
    const trimmed = name.trim();
    const submit = () => {
        if (!trimmed || creating) return;
        onCreate({ name: trimmed, aspectRatio });
    };
    return (
        <AppModal title="新建项目" open={open} okText="创建" confirmLoading={creating} okButtonProps={{ disabled: !trimmed }} onOk={submit} onCancel={onCancel}
            afterOpenChange={(visible) => { if (!visible) { setName(""); setAspectRatio("16:9"); } }}>
            <div className="grid gap-3">
                <Input aria-label="项目名称" placeholder="项目名称" autoFocus value={name} maxLength={120} onChange={(event) => setName(event.target.value)} onPressEnter={submit} />
                <div className="grid gap-1.5">
                    <span id="canvas-create-aspect-label" className="text-xs font-medium text-[var(--user-ink-muted)]">画幅</span>
                    <Segmented<CanvasProjectAspectRatio> aria-labelledby="canvas-create-aspect-label" block options={aspectRatioOptions} value={aspectRatio} onChange={setAspectRatio} />
                </div>
            </div>
        </AppModal>
    );
}
