import assert from "node:assert/strict";
import test from "node:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { models, submit } from "../provider.mjs";
import { estimateBatch, readCharacterLimit } from "../billing.mjs";

const voice = "x".repeat(20);
const config = { baseUrl: "https://api.elevenlabs.io", apiKey: "fixture" };
const request = { model: "eleven_multilingual_v2", extra: { audioVoice: voice }, prompt: "来。" };

test("同步 MP3、绑定音色和固定模型", async t => {
  const mock = t.mock.method(globalThis, "fetch", (url, init) => {
    assert.equal(url, config.baseUrl + "/v1/text-to-speech/" + voice + "?output_format=mp3_44100_192");
    assert.equal(init.headers["xi-api-key"], config.apiKey);
    assert.equal(init.redirect, "error");
    assert.deepEqual(JSON.parse(init.body), {model_id: request.model, text: request.prompt});
    return new Response("ID3fixture", {headers: {"Content-Type": "audio/mpeg"}});
  });
  assert.equal((await models())[0].capability, "audio");
  assert.match((await submit(request, {config})).result.audios[0].dataUrl, /^data:audio\/mpeg;base64,/);
  assert.equal(mock.mock.callCount(), 1);
});

test("五种模型沿用账号音色，显式设置按模型能力传入，保留零值", async t => {
  const bodies = [];
  t.mock.method(globalThis, "fetch", (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return new Response("ID3fixture", {headers: {"Content-Type":"audio/mpeg"}});
  });
  const ids = (await models()).map(m => m.id);
  assert.deepEqual(ids, ["eleven_v4","eleven_v4_turbo","eleven_flash_v2_5","eleven_v3","eleven_multilingual_v2"]);
  await submit({...request, model:undefined, extra:{...request.extra,audioSpeed:"1"}},{config});
  assert.deepEqual(bodies.pop(), {model_id:"eleven_v4",text:request.prompt});
  const options={stability:0,similarity_boost:0.8,style:0.2,speed:1.15,language_code:"zh"};
  const expected=[
    {stability:0,similarity_boost:0.8},{stability:0,similarity_boost:0.8},
    {stability:0,similarity_boost:0.8,style:0.2,speed:1.15},
    {stability:0},{stability:0,similarity_boost:0.8,style:0.2,speed:1.15},
  ];
  for(const [i,model] of ids.entries()){
    await submit({...request,model,providerOptions:{"mujiang-elevenlabs":options}},{config});
    assert.deepEqual(bodies.pop(),{model_id:model,text:request.prompt,voice_settings:expected[i],...(i===0?{language_code:"zh"}:{})});
  }
  await submit({...request,providerOptions:{"mujiang-elevenlabs":{style:0}}},{config});
  assert.deepEqual(bodies.pop().voice_settings,{style:0});
});

test("默认上限按 Unicode 码点计数，付费请求不能通过逐任务参数提高上限", async t => {
  const limit = readCharacterLimit();
  assert.equal(limit, 200);
  const mock = t.mock.method(globalThis, "fetch", () => new Response("ID3fixture", {headers: {"Content-Type": "audio/mpeg"}}));
  const base = { ...request, prompt: "😀".repeat(limit) };
  assert.equal((await submit(base, {config})).status, "succeeded");
  const rejected = await submit({...base, prompt: base.prompt + " ", providerOptions: {"mujiang-elevenlabs": {maxCharactersPerRequest: 9999}}}, {config});
  assert.equal(rejected.status, "failed");
  assert.match(rejected.message, /201.*200/);
  assert.equal(mock.mock.callCount(), 1);
});

test("预估累加同角色台词，包含空格标点、换行和超限行号", () => {
  const estimate = estimateBatch([{role:"甲",text:"一。"}, {role:"乙",text:"😀\n!"}, {role:"甲",text:" 来 "}], 2);
  assert.deepEqual(estimate.charactersByRole, {甲:5,乙:3});
  assert.equal(estimate.totalCharacters, 8);
  assert.equal(estimate.estimatedBaseCredits, 8);
  assert.deepEqual(estimate.overLimit.map(row => row.line), [2,3]);
  assert.throws(() => estimateBatch([{role:"甲",text:" "}], 2));
  assert.throws(() => estimateBatch([], 2));
});

test("配置可降低上限，配置损坏时拒绝请求", async t => {
  const dir = mkdtempSync(join(tmpdir(), "elevenlabs-limit-"));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  for (const file of ["provider.mjs", "billing.mjs", "package.json"]) cpSync(new URL("../" + file, import.meta.url), join(dir, file));
  const local = await import(pathToFileURL(join(dir, "provider.mjs")).href);
  t.mock.method(globalThis, "fetch", () => assert.fail("should not submit"));
  writeFileSync(join(dir, "billing.json"), JSON.stringify({maxCharactersPerRequest: 1}));
  assert.match((await local.submit(request, {config})).message, /2.*1/);
  writeFileSync(join(dir, "billing.json"), "{}");
  assert.match((await local.submit(request, {config})).message, /billing.json/);
});

test("拒绝未绑定音色、非官方地址和缺少凭据的请求", async t => {
  t.mock.method(globalThis, "fetch", () => assert.fail());
  for (const [req, cfg] of [[{...request, extra: {}}, config], [request, {...config, baseUrl: "https://example.org"}], [request, {}]]) {
    assert.equal((await submit(req, {config: cfg})).status, "failed");
  }
});

test("拒绝异常音频并保留上游错误状态", async t => {
  const mock = t.mock.method(globalThis, "fetch", () => new Response("html"));
  await assert.rejects(submit(request, {config}), /MP3/);
  mock.mock.mockImplementation(() => new Response(null, {status: 401}));
  assert.match((await submit(request, {config})).message, /ElevenLabs HTTP 401/);
});

test("带时间戳只提交一次，保留中文字符和实际扣费", async t => {
  const alignment = {characters:["来","。"],character_start_times_seconds:[0,0.3],character_end_times_seconds:[0.3,0.5]};
  const mock = t.mock.method(globalThis,"fetch",(url,init) => {
    assert.match(url,/\/with-timestamps\?/);
    assert.equal(JSON.parse(init.body).language_code,"yue");
    return Response.json({audio_base64:Buffer.from("ID3test").toString("base64"),alignment},{headers:{"character-cost":"0.5"}});
  });
  const out = await submit({...request,model:"eleven_v4",providerOptions:{"mujiang-elevenlabs":{withTimestamps:true,language_code:"yue"}}},{config});
  assert.deepEqual(out.result.audios[0].metadata.alignment,alignment);
  assert.deepEqual(out.result.usage,{characterCost:0.5});
  assert.equal(mock.mock.callCount(),1);
  mock.mock.mockImplementation(() => Response.json({audio_base64:"SUQz",alignment:{}}));
  await assert.rejects(submit({...request,providerOptions:{"mujiang-elevenlabs":{withTimestamps:true}}},{config}),/字符时间戳/);
});

test("确定拒绝只提交一次，429 依类型处理，错误消息脱敏", async t => {
  let status, code;
  const mock = t.mock.method(globalThis,"fetch",() => Response.json({detail:{status:code,message:"private-credential"}},{status,headers:{"Retry-After":"60"}}));
  for (const [s,c,hint] of [[400,"text_too_long","拆分"],[401,"invalid_api_key","密钥"],[402,"insufficient_credits","额度"],[403,"missing_permissions","权限"],[404,"voice_not_found","绑定"],[429,"concurrent_limit_exceeded","并发"],[429,"rate_limit_exceeded","频率"],[429,"system_busy","繁忙"]]) {
    status=s;code=c;
    const before=mock.mock.callCount();
    const out=await submit(request,{config});
    assert.equal(out.terminal,true);assert.ok(out.message.includes(hint));assert.ok(!out.message.includes("private-credential"));
    assert.equal(mock.mock.callCount(),before+1);
  }
  let tries=0;
  mock.mock.mockImplementation(() => ++tries===1 ? Response.json({detail:{code:"rate_limit_exceeded"}},{status:429}) : new Response("ID3ok",{headers:{"Content-Type":"audio/mpeg","character-cost":"0"}}));
  assert.deepEqual((await submit(request,{config})).result.usage,{characterCost:0});
  assert.equal(tries,2);
});

test("v4 的 SSML 停顿在提交前提示", async t => {
  t.mock.method(globalThis,"fetch",() => assert.fail("unexpected submit"));
  assert.match((await submit({...request,model:"eleven_v4",prompt:'来<break time="1s"/>了'},{config})).message,/标点/);
});

test("套餐明确拒绝 192 时，两种配音入口都保留台词和选项，仅改码率", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", (url, init) => {
    calls.push({url: new URL(url), body:init.body});
    if (url.endsWith("_192")) return Response.json({detail:{status:"output_format_not_allowed"}},{status:403});
    if (url.includes("with-timestamps")) return Response.json({
      audio_base64:"SUQz", alignment:{characters:["来"],character_start_times_seconds:[0],character_end_times_seconds:[1]}
    });
    return new Response("ID3ok",{headers:{"Content-Type":"audio/mpeg"}});
  });
  for (const timed of [false,true]) {
    const options = {withTimestamps:timed};
    const reply = await submit({...request,providerOptions:{"mujiang-elevenlabs":options}},{config});
    const [a,b] = calls.splice(0);
    assert.equal(a.url.pathname,b.url.pathname);
    assert.equal(a.url.pathname.endsWith("/with-timestamps"),timed);
    assert.equal(a.body,b.body);
    assert.equal(a.url.searchParams.get("output_format"),"mp3_44100_192");
    assert.equal(b.url.searchParams.get("output_format"),"mp3_44100_128");
    assert.equal(reply.result.audios[0].metadata.outputFormat,"mp3_44100_128");
    assert.match(reply.message,/套餐.*192.*128/);
    assert.equal(reply.result.audios[0].metadata.formatWarning,reply.message);
  }
  const reply = await submit({...request,providerOptions:{"mujiang-elevenlabs":{outputFormat:"mp3_44100_128"}}},{config});
  assert.equal(calls.length,1);
  assert.equal(reply.result.audios[0].metadata.formatWarning,undefined);
});

test("模型默认值覆盖渠道，节点可显式覆盖模型", async t => {
  const dir = mkdtempSync(join(tmpdir(),"elevenlabs-bitrate-"));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  for (const file of ["provider.mjs","billing.mjs","billing.json"]) {
    cpSync(new URL("../" + file, import.meta.url), join(dir,file));
  }
  const catalog = JSON.parse(readFileSync(new URL("../package.json", import.meta.url),"utf8"));
  catalog.beeftv.contributes.providers[0].defaultOutputFormat = "mp3_44100_128";
  catalog.mujiangModels.find(entry => entry.id === request.model).defaultOutputFormat = "mp3_44100_192";
  writeFileSync(join(dir,"package.json"),JSON.stringify(catalog));
  const plugin = await import(pathToFileURL(join(dir,"provider.mjs")).href);
  const formats = [];
  t.mock.method(globalThis,"fetch",url => {
    formats.push(new URL(url).searchParams.get("output_format"));
    return new Response("ID3ok",{headers:{"Content-Type":"audio/mpeg"}});
  });
  await plugin.submit({...request,model:"eleven_v4"},{config});
  await plugin.submit(request,{config});
  await plugin.submit({...request,providerOptions:{"mujiang-elevenlabs":{outputFormat:"mp3_44100_128"}}},{config});
  assert.deepEqual(formats,["mp3_44100_128","mp3_44100_192","mp3_44100_128"]);
});

test("已记费或普通权限错误不回退，128 失败时说明回退原因", async t => {
  let mode = "charged";
  const mock = t.mock.method(globalThis,"fetch",url => {
    if (url.endsWith("_128")) return Response.json({detail:{status:"insufficient_credits"}},{status:402});
    if (mode === "denied") return Response.json({detail:{status:"missing_permissions",message:"Missing voice permission"}},{status:403});
    return Response.json({detail:{status:"invalid_output_format",message:"MP3 at 192 kbps requires Creator tier"}},{status:403,headers:mode === "charged" ? {"character-cost":"1"} : {}});
  });
  for (const scenario of ["charged","denied","fallback"]) {
    mode=scenario;
    const before=mock.mock.callCount();
    const out=await submit(request,{config});
    assert.equal(out.status,"failed");
    assert.equal(mock.mock.callCount()-before,scenario === "fallback" ? 2 : 1);
    if (scenario === "fallback") assert.match(out.message,/192.*128.*额度/);
  }
});
