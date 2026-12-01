import { Alert, Button, Input, Modal, Select } from "antd";
import { useState } from "react";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { savedSequence, type ShotRevision } from "./continuity-replay";

export function ContinuityReplayButton({ nodes, scriptId, rowId, disabled, onSubmit }: {
    nodes:CanvasNodeData[]; scriptId:string; rowId?:string; disabled:boolean; onSubmit:(edit:ShotRevision)=>void;
}) {
    const [edit,setEdit]=useState<ShotRevision>();
    const [error,setError]=useState("");
    const saved = rowId ? savedSequence(nodes,scriptId,rowId) : undefined;
    const shot = saved?.job.timeline.shots[saved.index];
    const targetRefs = (shot?.referenceNodeIds ?? []).map((id,i) => ({
        value:i,label:`参考图 ${i+1} · ${nodes.find(node=>node.id===id)?.title ?? "原任务图片"}`,
    }));
    if (saved?.index === 0 && saved.job.timeline.firstFrameNodeId) targetRefs.push({value:-1,label:"首帧图"});
    const start = () => {
        if (!shot) return;
        setError("");
        setEdit({rowId:shot.id,prompt:shot.prompt,referenceIndex:targetRefs[0]?.value});
    };
    const confirm = () => {
        if (!edit) return;
        try { onSubmit(edit); setEdit(undefined); }
        catch (cause) { setError(cause instanceof Error ? cause.message : "无法重生成"); }
    };
    return <>
        <Button disabled={disabled || !shot} onClick={start}>单段重生成</Button>
        <Modal title={`重生成镜头 ${shot?.shotNumber ?? ""}`} open={Boolean(edit)} onCancel={()=>setEdit(undefined)} onOk={confirm} okText="重生成此段">
            <p>将使用原种子 {saved?.job.timeline.rootSeed} 和原帧数重跑完整连续段，完成后只替换所选镜头。</p>
            {edit && <>
                <label>目标镜头提示词<Input.TextArea autoSize={{minRows:3,maxRows:10}} value={edit.prompt} onChange={e=>setEdit({...edit,prompt:e.target.value})}/></label>
                {targetRefs.length > 1 && <label className="mt-3 block">替换位置
                    <Select className="w-full" aria-label="替换位置" value={edit.referenceIndex} options={targetRefs}
                        onChange={referenceIndex=>setEdit({...edit,referenceIndex})}/>
                </label>}
                <label className="mt-3 block">更换参考图
                    <Select className="w-full" aria-label="更换参考图" allowClear placeholder="沿用原参考图" value={edit.imageId}
                        options={nodes.filter(n=>n.type===CanvasNodeType.Image && n.metadata?.storageKey?.startsWith("resource:")).map(n=>({value:n.id,label:n.title}))}
                        onChange={imageId=>setEdit({...edit,imageId})}/>
                </label>
            </>}
            {error && <Alert type="error" message={error} className="mt-3"/>}
        </Modal>
    </>;
}
