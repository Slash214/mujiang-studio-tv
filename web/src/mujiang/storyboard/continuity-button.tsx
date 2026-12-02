import { App, Button, Select } from "antd";
import { useState } from "react";
import { AppModal } from "@/components/ui/product/app-modal";
import type { CanvasNodeData, StoryboardRow } from "@/types/canvas";
import { continuityPlan, directorExportFrames, displayFrameOptions, nearestDisplayFrames } from "./continuity";
import { adjacentShots, automaticCuts, groupsAtCuts, maxContinuityShots, moveFirstShotBack, type ContinuityCut } from "./continuity-groups";

export function ContinuityButton({rows,nodes,selected,disabled,onGenerate}: {
    rows:StoryboardRow[]; nodes:CanvasNodeData[]; selected:string[]; disabled:boolean;
    onGenerate:(ids:string[], frames:number[], cuts:string[]) => Promise<void> | void;
}) {
    const {message} = App.useApp();
    const [plan, setPlan] = useState<{shots: StoryboardRow[]; frames: Record<string,number>; cuts: ContinuityCut[]}>();
    const [errorMessage, setErrorMessage] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const start = () => {
        setErrorMessage("");
        try {
            const shots = adjacentShots(rows,selected);
            setPlan({shots, cuts: automaticCuts(shots,nodes), frames: Object.fromEntries(shots.map((r,i) => [r.id,nearestDisplayFrames(r.durationSeconds,i)]))});
        } catch (error) { message.warning((error as Error).message); }
    };
    const ids = plan?.shots.map(r => r.id) ?? [];
    const starts = plan?.cuts.map(c => c.rowId) ?? [];
    const groups = plan ? groupsAtCuts(plan.shots,ids,starts) : [];
    const confirm = async () => {
        if (!plan || submitting) return;
        setSubmitting(true);
        try {
            for (const group of groups) continuityPlan(rows,group.map(r=>r.id),group.map(r=>plan.frames[r.id]));
            await onGenerate(ids,ids.map(id=>plan.frames[id]),groups.slice(1).map(group=>group[0].id));
            setPlan(undefined);
        } catch (error) { setErrorMessage((error as Error).message); } finally { setSubmitting(false); }
    };
    const cardFrames = groups.reduce((sum,group)=>sum+group.slice(1).filter(row=>row.transition === "time_jump").length*48,0);
    const total = groups.reduce((sum,group)=>{
        const continuous = (i:number) => i > 0 && i < group.length && (!group[i].transition || group[i].transition === "continuous");
        return sum + group.reduce((count,row,i)=>count+directorExportFrames(plan!.frames[row.id],continuous(i),continuous(i+1)),0);
    },cardFrames);
    return <>
        <Button disabled={disabled || selected.length < 2} onClick={start}>生成连续段</Button>
        <AppModal scrollBody title="T8 连续段" open={Boolean(plan)} onCancel={()=>{if (!submitting) setPlan(undefined);}} onOk={confirm} confirmLoading={submitting} okText="生成整段">
            {plan && groups.map((group,batch)=><section key={group[0].id}>
                {groups.length > 1 && <h3>第 {batch+1} 批 · {group.length} 镜</h3>}
                {batch > 0 && <p>{plan.cuts.find(c=>c.rowId===group[0].id)?.reason === "手动切分" ? "手动切分"
                    : automaticCuts([...groups[batch-1],group[0]],nodes).find(c=>c.rowId===group[0].id)?.reason ?? "保留原切分点"}</p>}
                {group.map((row,i)=><div key={row.id} className="my-2 flex flex-wrap items-center gap-2">
                    <span>镜头 {row.shotNumber} · 采样帧数</span>
                    <Select aria-label={`镜头 ${row.shotNumber} 采样帧数`} disabled={submitting} value={plan.frames[row.id]} options={displayFrameOptions(i).map(f=>({value:f,label:`${f} 帧 · ${(f/24).toFixed(3)} 秒`}))}
                        onChange={(frames:number)=>setPlan({...plan,frames:{...plan.frames,[row.id]:frames}})}/>
                    {i > 0 && <Button size="small" disabled={submitting} onClick={()=>setPlan({...plan,cuts:[...plan.cuts,{rowId:row.id,reason:"手动切分"}]})}>从这里新起一批</Button>}
                    {i === 0 && batch > 0 && <Button size="small" disabled={submitting || groups[batch-1].length >= maxContinuityShots}
                        onClick={()=>setPlan({...plan,cuts:moveFirstShotBack(plan.cuts,group)})}>并入上一批</Button>}
                </div>)}
            </section>)}
            {errorMessage && <p role="alert">{errorMessage}</p>}
            <p>预计交付 {total} 帧 · {(total/24).toFixed(3)} 秒 · 24 fps。{cardFrames > 0 && "时长已包含跳时字幕卡。"}连续跟拍使用 Director 的 22 帧衔接。</p>
        </AppModal>
    </>;
}
