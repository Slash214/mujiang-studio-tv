import { expect, test } from 'bun:test';
import graph from '../../fixtures/workflows/fasth3-omni-r2v-8step.json';
import { workflowVideoFieldsFromJson, workflowVideoCapabilityConfig, modelCapabilityConfigFor } from '@/lib/model-capabilities';
import { buildGenerationConfig } from '@/lib/canvas/canvas-project-generation';
import { CanvasNodeType } from '@/types/canvas';
import { ensureComfyUIWorkflowFieldBindings } from '@/lib/canvas/comfyui-field-bindings';
import { defaultConfig, normalizeConfigSnapshot } from '@/stores/use-config-store';

test('Omni R2V retains ordered optional multimodal bindings through settings normalization', () => {
    const config=normalizeConfigSnapshot({config:{...structuredClone(defaultConfig),comfyUI:{...defaultConfig.comfyUI,workflows:[{kind:'workflow',workflowId:'omni',capability:'video',usageSlot:'video_r2v',workflowJson:graph,fields:workflowVideoFieldsFromJson(graph)}]}}});
    const result=ensureComfyUIWorkflowFieldBindings(config.config.comfyUI);
    const fields=result.config.workflows[0].fields;
    for(const [source,count] of [['referenceImage',9],['referenceVideo',3],['referenceAudio',3]] as const) {
        const refs=fields.filter(f=>f.source===source);
        expect(refs).toHaveLength(count);
        expect(refs.map(f=>f.sourceIndex)).toEqual(Array.from({length:count},(_,i)=>i));
        expect(refs.every(f=>f.required===false)).toBe(true);
    }
    expect(fields.find(f=>f.source==='prompt')?.nodeId).toBe('136');
    expect(ensureComfyUIWorkflowFieldBindings(result.config).config).toEqual(result.config);
    const caps=workflowVideoCapabilityConfig(fields);
    expect(caps.references.maxImages).toBe(9);
    expect(caps.references.maxVideos).toBe(3);
    expect(caps.references.maxAudios).toBe(3);
    const selected={...config.config, comfyUI:{...result.config, enabled:true, workflowId:'omni',defaultWorkflows:{video_rv2v:'old-rv2v'}}};
    const generation=buildGenerationConfig(selected,{id:'test',type:CanvasNodeType.Video,title:'test',position:{x:0,y:0},width:320,height:180,metadata:{workflowProvider:'comfyui',comfyUIWorkflowId:'omni',videoEditOperation:'reference_video_to_video'}},'video');
    expect(generation.comfyUI.workflowId).toBe('omni');
    expect(modelCapabilityConfigFor(generation,generation.model).video?.references.maxVideos).toBe(3);
});
