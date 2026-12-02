import { bindingSignature, revisionDifferences } from "./continuity-current";
import { AppModal } from "@/components/ui/product/app-modal";
import { Alert, Button, Checkbox, Input, Select } from "antd";
import { useState } from "react";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";
import { savedSequence, type ShotRevision } from "./continuity-replay";

export function ContinuityReplayButton({ nodes, connections, scriptId, rowId, disabled, onSubmit }: {
    connections:CanvasConnection[]; nodes:CanvasNodeData[]; scriptId:string; rowId?:string; disabled:boolean; onSubmit:(edit:ShotRevision)=>void;
}) {
    const [edit,setEdit]=useState<ShotRevision>();
    const [error,setError]=useState("");
    const saved = rowId ? savedSequence(nodes,scriptId,rowId) : undefined;
    const shot = saved?.job.timeline.shots[saved.index];
    const script=nodes.find(n=>n.id===scriptId);
    const differences=saved && script ? revisionDifferences(saved.job,script,nodes,connections):[];
    const legacy=!!saved&&!saved.job.storyboardInputs?.[rowId??""];
    const roleNames:Record<string,string>={character:"角色",environment:"场景",wardrobe:"服装",prop:"道具",weapon:"武器",style:"风格",audio:"音频"};
    const boundLabels=(list:{nodeId:string;role:string;priority:number}[])=>list.map(b=>`${nodes.find(n=>n.id===b.nodeId)?.title??b.nodeId}（${roleNames[b.role]??b.role}，优先级 ${b.priority}）`).join("、") || "无";
    const labels=(ids:string[])=>ids.map(id=>nodes.find(n=>n.id===id)?.title || id).join("、") || "无";
    const changed=differences.filter(item=>item.changes.length);
    const selected=differences.find(item=>item.id===rowId);
    const multiple=changed.some(item=>item.id!==rowId);
    const frames=saved?.job.timeline.shots.reduce((sum,part,i)=>sum+(edit?.useCurrent&&i===saved.index ? selected?.frames??part.frames : part.frames)+part.contextFrames,0)??0;
    // Local four-shot T8 run takes about 20–30 GPU minutes for roughly 1,450 sampled frames.
    const minutes=Math.max(1,Math.ceil(frames/60));
    const targetRefs = (shot?.referenceNodeIds ?? []).map((id,i) => ({
        value:i,label:`参考图 ${i+1} · ${nodes.find(node=>node.id===id)?.title ?? "原任务图片"}`,
    }));
    const legacyFirst = saved?.job.timeline.shots.every(part => !part.referenceNodeIds) && (saved.job.images?.[0] || saved.owner.metadata?.videoStartFrameNodeId);
    if (saved?.index === 0 && (saved.job.timeline.firstFrameNodeId || legacyFirst)) targetRefs.push({value:-1,label:"首帧图"});
    if (!targetRefs.length) targetRefs.push({value:0,label:"参考图 1"});
    const choices = nodes.filter(n=>n.type===CanvasNodeType.Image && n.metadata?.storageKey?.startsWith("resource:")).map(n=>({value:n.id,label:n.title}));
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
        <AppModal scrollBody title={`重生成镜头 ${shot?.shotNumber ?? ""}`} open={Boolean(edit)} onCancel={()=>setEdit(undefined)} onOk={confirm} okText="重生成此段">
            <p>会重跑整条连续段，约需 {minutes} 分钟 GPU（按本机采样帧数估算，排队另计）。沿用种子 {saved?.job.timeline.rootSeed}，交付时只替换所选镜头。</p>
            {legacy && <Alert message="旧任务只保存了提交给模型的提示词和采样帧数。无法逐字核对当时的分镜原文，可手动选择读取当前行。若多镜均有调整，请使用「生成连续段」。"/>}
            {(changed.length>0 || legacy) && <section className="my-3"><strong>与保存任务的差异</strong>
                {changed.map(item=><div key={item.id}>镜头 {item.number} · {item.changes.join("、")}
                    {item.previous && item.current && <ul>
                        {item.changes.includes("提示词") && <li>原提示词：{item.previous.prompt}<br/>当前：{item.current.prompt || "空"}</li>}
                        {item.changes.includes("时长") && <li>{item.previous.seconds} → {item.current.seconds} 秒，交付 {item.frames} 帧</li>}
                        {item.changes.includes("绑定") && item.previous.bindings && <li>原绑定：{boundLabels(item.previous.bindings)}<br/>当前：{boundLabels(item.current.bindings??[])}</li>}
                        {item.changes.includes("绑定") && <li>{labels(item.previous.ids)} → {labels([...(item.current.first?[item.current.first]:[]),...item.current.refs])}
                            {JSON.stringify(item.previous.ids)===JSON.stringify([...(item.current.first?[item.current.first]:[]),...item.current.refs]) && JSON.stringify(item.previous.keys)!==JSON.stringify(item.current.keys) && "（节点素材已更换）"}</li>}
                    </ul>}</div>)}
                {multiple ? <Alert type="warning" message="其他分镜也有修改。要采用这些修改，请改用「生成连续段」。"/> :
                    selected?.current && edit && <Checkbox checked={!!edit.useCurrent} onChange={e=>setEdit({...edit,useCurrent:e.target.checked,currentBindings:undefined,expectedCurrent:JSON.stringify(selected.current)})}>使用分镜表当前内容</Checkbox>}
            </section>}
            {edit?.useCurrent && selected?.current && <div className="whitespace-pre-wrap">{selected.current.prompt}<p>交付 {(selected.frames/24).toFixed(2)} 秒 · 首帧与参考图 {selected.current.keys.length} 张</p></div>}
            {edit && !edit.useCurrent && <>
                <label>目标镜头提示词<Input.TextArea autoSize={{minRows:3,maxRows:10}} value={edit.prompt} onChange={e=>setEdit({...edit,prompt:e.target.value})}/></label>
                {selected?.current && <Checkbox checked={!!edit.currentBindings} onChange={e=>setEdit({...edit,
                    currentBindings:e.target.checked ? bindingSignature(selected.current!) : undefined})}>
                    按分镜表当前绑定全部替换
                </Checkbox>}
                {edit.currentBindings && selected?.current ? <p>本镜参考图：{labels([...(selected.current.first ? [selected.current.first] : []),...selected.current.refs])}</p>
                    : targetRefs.map(slot=><label key={slot.value} className="mt-3 block">{slot.label}
                        <Select className="w-full" aria-label={slot.label} allowClear placeholder="沿用原图" value={edit.replacements?.[slot.value]} options={choices}
                            onChange={(id:string | undefined)=>{
                                const replacements={...edit.replacements};
                                if(id) replacements[slot.value]=id;
                                else delete replacements[slot.value];
                                setEdit({...edit,replacements});
                            }}/>
                    </label>)}
            </>}
            {error && <Alert type="error" message={error} className="mt-3"/>}
        </AppModal>
    </>;
}
