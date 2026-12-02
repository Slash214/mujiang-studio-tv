import { App, Button, Modal, Select } from "antd";
import { useState } from "react";
import type { StoryboardRow } from "@/types/canvas";
import { adjacentShots, continuityPlan, directorExportFrames, displayFrameOptions, nearestDisplayFrames } from "./continuity";

export function ContinuityButton({rows,selected,disabled,onGenerate}: {
    rows:StoryboardRow[]; selected:string[]; disabled:boolean; onGenerate:(ids:string[], frames:number[]) => Promise<void> | void;
}) {
    const {message} = App.useApp();
    const [plan, setPlan] = useState<{ids:string[];frames:number[]}>();
    const [errorMessage, setErrorMessage] = useState("");
    const start = () => {
        setErrorMessage("");
        try {
            const ordered = adjacentShots(rows,selected);
            setPlan({ids:ordered.map(r=>r.id), frames:ordered.map((r,i)=>nearestDisplayFrames(r.durationSeconds,i))});
        } catch (error) { message.warning((error as Error).message); }
    };
    const [submitting, setSubmitting] = useState(false);
    const confirm = async () => {
        if (!plan || submitting) return;
        setSubmitting(true);
        try {
            continuityPlan(rows,plan.ids,plan.frames);
            await onGenerate(plan.ids,plan.frames);
            setPlan(undefined);
        } catch (error) { setErrorMessage((error as Error).message); } finally { setSubmitting(false); }
    };
    const cardFrames = (plan?.ids.slice(1).filter(id => rows.find(row => row.id === id)?.transition === "time_jump").length ?? 0) * 48;
    const continuous = (i:number) => {
        const row = rows.find(row => row.id === plan?.ids[i]);
        return Boolean(row && i > 0 && (!row.transition || row.transition === "continuous"));
    };
    const total = (plan?.frames.reduce((sum,frames,i)=>sum+directorExportFrames(frames,continuous(i),continuous(i+1)),0) ?? 0) + cardFrames;
    return <>
        <Button disabled={disabled || selected.length < 2} onClick={start}>生成连续段</Button>
        <Modal title="T8 连续段" open={Boolean(plan)} onCancel={()=>setPlan(undefined)} onOk={confirm} confirmLoading={submitting} okText="生成整段">
            {plan?.ids.map((id,i)=><label key={id} className="my-2 flex items-center justify-between gap-4">
                镜头 {rows.find(row=>row.id===id)?.shotNumber} · 采样帧数
                <Select value={plan.frames[i]} options={displayFrameOptions(i).map(f=>({value:f,label:`${f} 帧 · ${(f/24).toFixed(3)} 秒`}))}
                    onChange={(frames:number)=>setPlan({...plan,frames:plan.frames.map((v,j)=>i===j ? frames : v)})}/>
            </label>)}
            {errorMessage && <p role="alert" className="text-red-600">{errorMessage}</p>}
            <p>预计交付 {total} 帧 · {(total/24).toFixed(3)} 秒 · 24 fps。{cardFrames > 0 && "时长已包含跳时字幕卡。"}连续跟拍使用 Director 的 22 帧衔接。</p>
        </Modal>
    </>;
}
