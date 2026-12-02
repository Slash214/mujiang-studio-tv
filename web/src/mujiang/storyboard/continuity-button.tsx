import { App, Button, Modal, Select } from "antd";
import { useState } from "react";
import type { StoryboardRow } from "@/types/canvas";
import { continuityGroups, continuityPlan, displayFrameOptions, nearestDisplayFrames } from "./continuity";

export function ContinuityButton({rows,selected,disabled,onGenerate}: {
    rows:StoryboardRow[]; selected:string[]; disabled:boolean; onGenerate:(ids:string[], frames:number[]) => void;
}) {
    const {message} = App.useApp();
    const [plan, setPlan] = useState<{ids:string[];frames:number[]}[]>();
    const [errorMessage, setErrorMessage] = useState("");
    const start = () => {
        setErrorMessage("");
        try {
            const groups = continuityGroups(rows,selected);
            setPlan(groups.map(group => ({ids:group.map(r=>r.id), frames:group.map((r,i)=>nearestDisplayFrames(r.durationSeconds,i))})));
        } catch (error) { message.warning((error as Error).message); }
    };
    const confirm = () => {
        if (!plan) return;
        try {
            for (const group of plan) continuityPlan(rows,group.ids,group.frames);
            onGenerate(plan.flatMap(group=>group.ids),plan.flatMap(group=>group.frames));
            setPlan(undefined);
        } catch (error) { setErrorMessage((error as Error).message); }
    };
    const total = plan?.flatMap(group=>group.frames).reduce((a,b)=>a+b,0) ?? 0;
    return <>
        <Button disabled={disabled || selected.length < 2} onClick={start}>生成连续段</Button>
        <Modal title="T8 连续段" open={Boolean(plan)} onCancel={()=>setPlan(undefined)} onOk={confirm} okText="生成整段">
            {plan?.map((group,batch)=><section key={group.ids[0]}>
                {plan.length > 1 && <h3>第 {batch + 1} 批 · {group.ids.length} 镜</h3>}
                {group.ids.map((id,i)=><label key={id} className="my-2 flex items-center justify-between gap-4">
                镜头 {rows.find(row=>row.id===id)?.shotNumber} · 展示帧数
                <Select value={group.frames[i]} options={displayFrameOptions(i).map(f=>({value:f,label:`${f} 帧 · ${(f/24).toFixed(3)} 秒`}))}
                    onChange={(frames:number)=>setPlan(plan.map((item,index)=>index===batch ? {...item,frames:item.frames.map((v,j)=>i===j ? frames : v)} : item))}/>
            </label>)}
            </section>)}
            {errorMessage && <p role="alert" className="text-red-600">{errorMessage}</p>}
            <p>共 {total} 帧 · {(total/24).toFixed(3)} 秒 · 24 fps。每批首镜独立生成，批内续镜沿用前一镜末尾 39 帧。</p>
        </Modal>
    </>;
}
