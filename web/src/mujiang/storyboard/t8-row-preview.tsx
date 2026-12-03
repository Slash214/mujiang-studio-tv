import { useEffect, useState } from "react";
import { Button, Input, Segmented } from "antd";
import { compiledT8Row, t8RowInput, type T8ProjectStyle } from "./t8-row-prompt";
import { nearestDisplayFrames } from "./continuity";
import { storyboardVideoNodePatch } from "./video-defaults";
import type { CanvasConnection, CanvasNodeData, StoryboardRow } from "@/types/canvas";

type Props = {
    row:StoryboardRow; script:CanvasNodeData; nodes:CanvasNodeData[]; connections:CanvasConnection[];
    onReviewAnchor?:(rowId:string,firstInSequence?:boolean)=>Promise<string[]>; project?:T8ProjectStyle; sequence:StoryboardRow[]; readOnly:boolean; onEdit:(value?:string)=>void;
};

export function T8RowPreview({row, script, nodes, connections, project, sequence, readOnly, onEdit,onReviewAnchor}:Props) {
    const [mode,setMode] = useState<"single"|"continuous">("continuous");
    const [result,setResult] = useState<{key:string;prompt?:string;endLedger?:string;warnings?:string[];error?:string}>();
    const [requested,setRequested]=useState("");
    const [retry,setRetry] = useState(0);
    const continuous = mode === "continuous";
    const segmentIndex = Math.max(0, sequence.findIndex(shot => shot.id === row.id));
    const video = nodes.find(node=>node.id===row.videoNodeId);
    const settings = storyboardVideoNodePatch(video,row,{script,nodes});
    const {input} = t8RowInput(row,script,nodes,connections,project,{
        useEndAnchor:continuous, continuing:continuous && segmentIndex>0,
        firstFrameId:continuous ? (segmentIndex===0 ? row.imageNodeId : undefined) : settings.videoStartFrameNodeId,
        aspectRatio:continuous ? "16:9" : video?.metadata?.size,
        seconds:continuous ? nearestDisplayFrames(row.durationSeconds,segmentIndex)/24 : Number(settings.seconds),
    });
    const prior = continuous && !input.override ? sequence.slice(0,segmentIndex).map((shot,i) =>
        t8RowInput(shot,script,nodes,connections,project,{useEndAnchor:true,continuing:i>0,firstFrameId:i===0 ? shot.imageNodeId : undefined,
            aspectRatio:"16:9",seconds:nearestDisplayFrames(shot.durationSeconds,i)/24}).input) : [];
    const key = JSON.stringify([...prior,input]);
    useEffect(()=>{
        if (!input.override && requested!==key) return;
        let active=true;
        async function compile() {
            let result:Awaited<ReturnType<typeof compiledT8Row>> | undefined;
            for (const shot of JSON.parse(key) as Array<typeof input>) {
                if (!active) return;
                result = await compiledT8Row(shot,result?.endLedger);
            }
            const warnings = requested===key && continuous && row.endAnchorNodeId && onReviewAnchor ? await onReviewAnchor(row.id,segmentIndex===0) : [];
            return result && {...result,warnings};
        }
        compile().then(result=>{
            if(active && result) setResult({key,prompt:result.prompt,endLedger:result.endLedger,warnings:result.warnings});
        }, (e:Error)=>{ if(active) setResult({key,error:e.message}); });
        return ()=>{active=false;};
    },[key,retry,requested]);
    const current=result?.key===key ? result : undefined;
    return <div className="grid gap-2 p-2">
        <div className="flex items-center gap-2">
            <Segmented options={[{label:"连续段",value:"continuous"},{label:"单镜",value:"single"}]} value={mode}
                onChange={v=>setMode(v as typeof mode)}/>
            {row.t8PromptOverride !== undefined && <Button size="small" disabled={readOnly} onClick={()=>onEdit(undefined)}>恢复自动编译</Button>}
            {!row.t8PromptOverride && requested!==key && <Button size="small" disabled={readOnly} onClick={()=>setRequested(key)}>{prior.length ? "编译至本镜（含前镜账本）" : "用文本模型编译"}</Button>}
            {current?.error && <Button size="small" onClick={()=>setRetry(x=>x+1)}>重试编译</Button>}
        </div>
        {current?.warnings?.map(w=><div role="alert" key={w}>{w}</div>)}
        {current?.error && <div role="alert">{current.error}</div>}
        <Input.TextArea aria-label={"镜头 "+row.shotNumber+" 的 T8 编译提示词"} autoSize={{minRows:6,maxRows:16}}
            readOnly={readOnly} value={row.t8PromptOverride ?? current?.prompt ?? ""}
            placeholder={current?.error ? "可在此手动输入英文提示词" : requested===key ? "正在编译提示词…" : "可手写覆盖，或点击用文本模型编译"}
            onChange={event=>onEdit(event.target.value || undefined)}/>
        {!row.t8PromptOverride && current?.endLedger && <details><summary>镜尾站位与落脚点</summary><p>{current.endLedger}</p></details>}
        {row.t8PromptOverride && current?.prompt && current.prompt !== row.t8PromptOverride && <details>
            <summary>查看含衔接指令的完整提示词</summary>
            <pre className="whitespace-pre-wrap">{current.prompt}</pre>
        </details>}
    </div>;
}
