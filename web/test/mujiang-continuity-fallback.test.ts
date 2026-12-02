import { test, spyOn } from "bun:test";
import assert from "node:assert/strict";
import { createCanvasNode, createStoryboardRow } from "@/lib/canvas/canvas-project-domain";
import { CanvasNodeType } from "@/types/canvas";
import { compiledT8Row, t8RowInput } from "@/mujiang/storyboard/t8-row-prompt";

test("文字模型断线回退原文，同次跨批不重复请求，新一次生成可再试，校验错误仍中止",async()=>{

    const director=await import("@/mujiang/storyboard/director-llm");
    const imageApi=await import("@/services/api/image");
    const {compileT8Prompt}=await import("../../plugins/mujiang-comfyui/lib/t8-prompt.mjs");
    const config=director.directorConfig();
    const configured=spyOn(director,"directorConfig").mockReturnValue({...config,textModel:"test-offline"});
    const request=spyOn(imageApi,"requestImageQuestion").mockRejectedValue(new Error("模拟模型离线"));
    try {
        const row=createStoryboardRow(1,{plotDescription:"雨中穿过街道",durationSeconds:5});
        const script=createCanvasNode(CanvasNodeType.Script,{x:0,y:0},{storyboard:{rows:[row],visibleColumns:[],referenceNodeIds:[]}});
        const nodes=[script];
        const {input}=t8RowInput(row,script,nodes,[]);
        const sequence={useOriginal:false};
        for(const previous of ["","上一镜衔接",""]) {
            const result=await compiledT8Row(input,previous,sequence);
            assert.equal(result.prompt,compileT8Prompt(input).prompt);
            assert.equal(result.endLedger,input.continuity?.end || input.blocking.exit || input.blocking.positions || result.prompt);
        }
        assert.equal(sequence.useOriginal,true);
        assert.equal(request.mock.calls.length,1);
        await assert.rejects(compiledT8Row({...input,missingSceneViews:["反打"]},"",sequence),/缺少场景角度图/);
        await assert.rejects(compiledT8Row({...input,issues:["参考图不可用"]},"",sequence),/参考图不可用/);
        await compiledT8Row(input,"",{useOriginal:false});
        assert.equal(request.mock.calls.length,2);
    } finally {
        request.mockRestore();
        configured.mockRestore();
    }
});
