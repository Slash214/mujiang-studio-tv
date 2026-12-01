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
    const start = () => {
        if (!shot) return;
        setError("");
        setEdit({rowId:shot.id,prompt:shot.prompt});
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
