import { revisionDifferences, type CurrentShot } from "./continuity-current";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type CanvasNodeMetadata } from "@/types/canvas";
import type { ReferenceImage } from "@/types/image";
import { ownedResourceStorageKey } from "@/services/api/resources";
import type { ContinuityPlan } from "./continuity";

export function continuityImageSnapshot(refs: ReferenceImage[]): ReferenceImage[] {
    return refs.map(ref => {
        const storageKey = ownedResourceStorageKey(ref.storageKey, ref.url || ref.dataUrl);
        // Embedded uploads have no durable resource ID before task preparation.
        // Keep their bytes; never use a mutable canvas node as the replay source.
        if (!storageKey) return {...ref};
        return {id:ref.id,name:ref.name,type:ref.type,storageKey,dataUrl:"",width:ref.width,height:ref.height};
    });
}

export type ShotRevision = { rowId: string; prompt: string; imageId?: string; referenceIndex?:number; useCurrent?:boolean; expectedCurrent?:string };
export type ContinuityJob = {
    scriptId: string;
    outputIds: string[];
    timeline: ContinuityPlan;
    storyboardInputs?: Record<string,CurrentShot>;
    delivered?: boolean;
    revision?: number;
    images?: ReferenceImage[];
    replay?: { ownerId: string; rowId: string; nodeId: string; storageKey: string; revision: number };
};

export function savedSequence(nodes: CanvasNodeData[], scriptId: string, rowId: string) {
    const script = nodes.find(node => node.id === scriptId);
    const row = script?.metadata?.storyboard?.rows.find(item => item.id === rowId);
    if (!row?.videoNodeId) return;
    const target = nodes.find(node => node.id === row.videoNodeId);
    if (!target?.metadata?.storageKey) return;
    for (const owner of nodes) {
        const job = owner.metadata?.continuityJob;
        if (!job?.delivered || job.replay || job.scriptId !== scriptId) continue;
        const index = job.timeline.shots.findIndex(shot => shot.id === rowId);
        if (index >= 0 && job.outputIds[index] === target.id) return { job, owner, target, index };
    }
}

export function makeRevisionNode(nodes: CanvasNodeData[], scriptId: string, edit: ShotRevision, connections:CanvasConnection[] = []) {
    const saved = savedSequence(nodes, scriptId, edit.rowId);
    if (!saved) throw new Error("此镜还没有已收回的 T8 连续段");
    const { job, owner, target, index } = saved;
    const script=nodes.find(n=>n.id===scriptId)!;
    const differences=edit.useCurrent ? revisionDifferences(job,script,nodes,connections) : [];
    const selected=differences[index];
    if(edit.useCurrent && (!selected?.current || differences.some((r,i)=>i!==index && r.changes.length))) throw new Error("其他分镜也有修改，请使用「生成连续段」");
    if(edit.useCurrent && edit.expectedCurrent!==JSON.stringify(selected.current)) throw new Error("分镜表内容已更新，请重新确认");
    const current=selected?.current;
    if(current?.issues?.length) throw new Error(current.issues.join("；"));
    const prompt = (current?.prompt ?? edit.prompt).trim();
    if (!prompt) throw new Error("请填写目标镜头的提示词");
    if (nodes.some(node => node.metadata?.continuityJob?.replay?.ownerId === owner.id && !node.metadata.continuityJob.delivered &&
        node.metadata.status !== "error" && node.metadata.taskStatus !== "cancelled")) throw new Error("同一连续段已有重生成任务，请等待完成");
    const images = [...(job.images ?? [])];
    if (!job.images) {
        // Older jobs retained their original ordered resource URLs in the output node.
        const sourceIds = [...new Set([job.timeline.firstFrameNodeId ?? owner.metadata?.videoStartFrameNodeId,
            ...job.timeline.shots.flatMap(part => part.referenceNodeIds ?? []), ...job.timeline.shots.map(part=>part.endAnchorNodeId)].filter((id):id is string => Boolean(id)))];
        const keys = (owner.metadata?.references ?? []).map(ref => ref.startsWith("resource:") ? ref : ownedResourceStorageKey("",ref));
        if (!sourceIds.length || !keys.length || keys.some(key => !key)) throw new Error("原任务缺少参考图快照，请先重新生成整段");
        for (const id of sourceIds) {
            const currentKey = nodes.find(node => node.id === id)?.metadata?.storageKey;
            const storageKey = sourceIds.length === 1 && keys.length === 1 ? keys[0] : currentKey && keys.includes(currentKey) ? currentKey : undefined;
            if (!storageKey) throw new Error("原任务的参考图已更换，无法确认原始绑定，请先重新生成整段");
            images.push({id, name:"原参考图", type:"image/png", dataUrl:"", storageKey});
        }
    }
    const shot = job.timeline.shots[index]!;
    let referenceNodeIds = shot.referenceNodeIds;
    const originalSlots = job.timeline.imageSlotNodeIds ?? [...new Set([job.timeline.firstFrameNodeId,
        ...job.timeline.shots.flatMap(part => part.referenceNodeIds ?? []), ...job.timeline.shots.map(part=>part.endAnchorNodeId)].filter((id):id is string => Boolean(id)))];
    const slots = [...originalSlots];
    if (!slots.length && images[0]) slots.push(images[0].id);
    let firstFrameNodeId = job.timeline.firstFrameNodeId;
    if (!firstFrameNodeId && job.timeline.shots.every(part => !part.referenceNodeIds)) firstFrameNodeId = images[0]?.id;
    if (current) {
        const snapshot=(id:string)=>{
            const node=nodes.find(n=>n.id===id && n.type===CanvasNodeType.Image);
            if(!node?.metadata?.storageKey?.startsWith("resource:"))throw new Error("当前绑定的参考图尚未保存，请检查分镜绑定");
            const key=node.metadata.storageKey;
            let ref=images.find(r=>r.storageKey===key);
            if(!ref){ref={id:images.some(r=>r.id===id)?id+":"+key:id,name:node.title,type:node.metadata.mimeType||"image/png",dataUrl:"",storageKey:key};images.push(ref)}
            return ref.id;
        };
        referenceNodeIds=current.refs.map(snapshot);
        if(index===0)firstFrameNodeId=current.first?snapshot(current.first):undefined;
        if(referenceNodeIds.length+(index===0 && firstFrameNodeId ? 1:0)>9)throw new Error("当前镜头最多可绑定 9 张参考图");
        const needed=new Set([firstFrameNodeId,...job.timeline.shots.flatMap((part,i)=>i===index?referenceNodeIds??[]:part.referenceNodeIds??[])].filter((id):id is string=>!!id));
        for(const id of needed){if(slots.includes(id))continue;const reuse=slots.findIndex(slot=>!needed.has(slot));if(reuse<0)slots.push(id);else slots[reuse]=id;}
        if(!needed.size || slots.length>16)throw new Error("请检查连续段绑定图片，整段需要 1 至 16 张");
    } else if (edit.imageId) {
        const image = nodes.find(node => node.id === edit.imageId && node.type === CanvasNodeType.Image);
        if (!image?.metadata?.storageKey?.startsWith("resource:")) throw new Error("请选择已保存到平台的参考图");
        const existing = images.findIndex(ref => ref.storageKey === image.metadata!.storageKey);
        const imageId = existing >= 0 ? images[existing]!.id : images.some(ref => ref.id === image.id) ? image.id + ":" + image.metadata.storageKey : image.id;
        if (existing < 0) images.push({id:imageId, name:image.title, type:image.metadata.mimeType || "image/png", dataUrl:"",storageKey:image.metadata.storageKey});
        const refIndex = edit.referenceIndex ?? (index === 0 && firstFrameNodeId && !referenceNodeIds?.length ? -1 : 0);
        if (refIndex === -1 && index === 0 && firstFrameNodeId) firstFrameNodeId = imageId;
        else {
            if (!Number.isInteger(refIndex) || refIndex < 0 || refIndex >= Math.max(1,referenceNodeIds?.length ?? 0)) throw new Error("需要替换的参考图已经变更");
            referenceNodeIds = [...(referenceNodeIds ?? [])];
            referenceNodeIds[refIndex] = imageId;
        }
        if (!slots.includes(imageId)) {
            const used = new Set(job.timeline.shots.flatMap((part,i) => i === index ? referenceNodeIds ?? [] : part.referenceNodeIds ?? []));
            for (const part of job.timeline.shots) if (part.endAnchorNodeId) used.add(part.endAnchorNodeId);
            if (firstFrameNodeId) used.add(firstFrameNodeId);
            const reusable = slots.findIndex(id => !used.has(id));
            if (reusable < 0) slots.push(imageId);
            else slots[reusable] = imageId;
        }
        if (slots.length > 16) throw new Error("当前序列超过 H3 的 16 个图片槽位");
    }
    const frames=selected?.frames ?? shot.frames;
    if (current && selected?.changes.includes("绑定") && prompt===shot.prompt && frames===shot.frames && firstFrameNodeId===job.timeline.firstFrameNodeId && JSON.stringify(referenceNodeIds??[])===JSON.stringify(shot.referenceNodeIds??[])) throw new Error("绑定角色或优先级已变，但原采样提示词和送入模型的图片顺序相同；请调整提示词或参考图后再生成");
    if (prompt===shot.prompt && frames===shot.frames && firstFrameNodeId===job.timeline.firstFrameNodeId &&
        JSON.stringify(referenceNodeIds ?? [])===JSON.stringify(shot.referenceNodeIds ?? [])) throw new Error("请修改目标镜的提示词、可用时长档位或参考图");
    const delta=frames-shot.frames;
    const timeline: ContinuityPlan = {...job.timeline, imageSlotNodeIds:slots, firstFrameNodeId, shots:job.timeline.shots.map((part,i) =>
        i===index ? {...part,prompt,frames,...(part.exportFrames!==undefined && {exportFrames:part.exportFrames+delta}),endFrame:part.endFrame+delta,...(referenceNodeIds && {referenceNodeIds})}
            : i>index && delta ? {...part,startFrame:part.startFrame+delta,endFrame:part.endFrame+delta}:part)};
    const replay = {ownerId:owner.id,rowId:edit.rowId,nodeId:target.id,storageKey:target.metadata!.storageKey!,revision:job.revision ?? 0};
    const {model,size,vquality,seconds,generateAudio,videoEditOperation,videoStartFrameNodeId} = owner.metadata!;
    const allPrompts = timeline.shots.map(s => s.prompt).join("\n");
    const runner = createCanvasNode(CanvasNodeType.Video, {x:target.position.x+target.width+240,y:target.position.y+target.height/2}, {
        model,size,vquality,seconds:delta?String(timeline.shots.at(-1)!.endFrame/24):seconds,generateAudio,videoEditOperation,videoStartFrameNodeId:current ? firstFrameNodeId : firstFrameNodeId || videoStartFrameNodeId,
        generationMode:"video",workflowKind:"shot",prompt:allPrompts,composerContent:allPrompts,
        continuityJob:{scriptId,outputIds:[...job.outputIds],timeline,storyboardInputs:current?{...job.storyboardInputs,[edit.rowId]:current}:job.storyboardInputs,images:images.filter(ref => slots.includes(ref.id)),replay},
    });
    runner.title = `T8 重生成 · 镜头 ${shot.shotNumber}`;
    return runner;
}

export function deliverRevision(nodes: CanvasNodeData[], runner: CanvasNodeData): CanvasNodeData[] {
    const m = runner.metadata!;
    const job = m.continuityJob!, replay = job.replay!;
    const saved = savedSequence(nodes,job.scriptId,replay.rowId);
    const fresh = saved && saved.owner.id === replay.ownerId && saved.target.id === replay.nodeId &&
        saved.target.metadata!.storageKey === replay.storageKey && (saved.job.revision ?? 0) === replay.revision;
    return nodes.map(node => {
        if (node.id === runner.id) return {...node, metadata:{...m, continuityJob:{...job,delivered:true}},
            title:fresh ? runner.title : runner.title + "（镜头已变更，保留新版完整片）"};
        if(fresh && node.id===job.scriptId && node.metadata?.storyboard){
            const part=job.timeline.shots[saved.index];
            const rows=node.metadata.storyboard.rows.map(row=>row.id===replay.rowId ? {...row,continuityRange:{startFrame:part.startFrame,endFrame:part.endFrame,totalFrames:job.timeline.shots.at(-1)!.endFrame}}:row);
            return {...node,metadata:{...node.metadata,storyboard:{...node.metadata.storyboard,rows}}};
        }
        if (!fresh || node.id !== saved.owner.id && node.id !== saved.target.id) return node;
        const metadata: CanvasNodeMetadata = {...node.metadata};
        if (node.id === saved.owner.id) metadata.continuityJob = {...saved.job, timeline:job.timeline, images:job.images, storyboardInputs:job.storyboardInputs, revision:replay.revision+1};
        if (node.id === saved.target.id) Object.assign(metadata,{
            continuityRange:{startFrame:job.timeline.shots[saved.index].startFrame,endFrame:job.timeline.shots[saved.index].endFrame,totalFrames:job.timeline.shots.at(-1)!.endFrame},
            storageKey:m.storageKey,content:m.content,durationMs:m.durationMs,mimeType:m.mimeType,videoPreview:m.videoPreview,
            naturalWidth:m.naturalWidth,naturalHeight:m.naturalHeight,bytes:m.bytes,hasAudio:m.hasAudio,
            assetId:m.assetId,previewContent:m.previewContent,status:"success",
        });
        return {...node,metadata};
    });
}
