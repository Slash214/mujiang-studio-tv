import { expect, test } from "bun:test";
import { defaultConfig, createModelChannel } from "../src/stores/use-config-store";
import { buildConfirmedGenerationConfig } from "../src/pages/canvas/canvas-assistant-proposal-execution";
import { CanvasNodeType } from "../src/types/canvas";
test("explicit missing image model cannot submit with the channel default", () => {
 const ch=createModelChannel({id:"openai-image",models:["gpt-image-2.5-flare"],modelProfiles:[{model:"gpt-image-2.5-flare",capability:"image"}]});
 const config={...defaultConfig,imageModel:"openai-image::gpt-image-2.5-flare",channels:[ch]};
 const node={id:"n",type:CanvasNodeType.Image,title:"镜头",position:{x:0,y:0},metadata:{model:"openai-image::gpt-image-2"}};
 expect(()=>buildConfirmedGenerationConfig(config,node,"image",undefined)).toThrow(/gpt-image-2.*不可用/);
});
