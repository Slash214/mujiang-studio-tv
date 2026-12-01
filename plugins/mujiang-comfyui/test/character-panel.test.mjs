import { it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { firstPanelUpload } from "../lib/character-panel.mjs";

const ffmpeg = process.env.CANVAS_FFMPEG_PATH || "ffmpeg";
it("未标记的原图和场景原样传递", async () => {
  const ref={id:"original"};
  assert.equal(await firstPanelUpload(async x => x, ["sheet"])(ref,"slot"),ref);
});
it("只上传左边四分之一的像素，其他三格不会交给模型", {skip:spawnSync(ffmpeg,["-version"]).error ? "缺少 FFmpeg" : false}, async () => {
  const ppm=Buffer.concat([Buffer.from("P6\n9 2\n255\n"),Buffer.from(Array.from({length:18},(_,i)=>i%9<2 ? [255,0,0] : [0,255,0]).flat())]);
  const ref = {id:"s",dataUrl:"data:image/x-portable-pixmap;base64,"+ppm.toString("base64")};
  const cropped=await firstPanelUpload(async x=>x, ["s"])(ref,"slot");
  const png=Buffer.from(cropped.dataUrl.split(",")[1],"base64");
  assert.equal(png.readUInt32BE(16),2);
  assert.equal(png.readUInt32BE(20),2);
  const result=spawnSync(ffmpeg,["-loglevel","error","-i","pipe:0","-f","rawvideo","-pix_fmt","rgb24","pipe:1"],{input:png});
  assert.equal(result.status,0);
  assert.deepEqual([...result.stdout],[255,0,0,255,0,0,255,0,0,255,0,0]);
});
it("无法读取时阻止上传整卡", async () => {
  await assert.rejects(firstPanelUpload(()=>assert.fail("不应上传"),["s"])({id:"s"},"slot"),/缺少/);
});
