import assert from "node:assert/strict";
import test from "node:test";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
    assert.equal(url, config.baseUrl + "/v1/text-to-speech/" + voice + "?output_format=mp3_44100_128");
    assert.equal(init.headers["xi-api-key"], config.apiKey);
    assert.equal(init.redirect, "error");
    assert.deepEqual(JSON.parse(init.body), {model_id: request.model, text: request.prompt});
    return new Response("ID3fixture", {headers: {"Content-Type": "audio/mpeg"}});
  });
  assert.equal((await models())[0].capability, "audio");
  assert.match((await submit(request, {config})).result.audios[0].dataUrl, /^data:audio\/mpeg;base64,/);
  assert.equal(mock.mock.callCount(), 1);
});

test("四种模型沿用账号音色，显式设置按模型能力传入，保留零值", async t => {
  const bodies = [];
  t.mock.method(globalThis, "fetch", (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return new Response("ID3fixture", {headers: {"Content-Type":"audio/mpeg"}});
  });
  const ids = (await models()).map(m => m.id);
  assert.deepEqual(ids, ["eleven_v4","eleven_v4_turbo","eleven_v3","eleven_multilingual_v2"]);
  await submit({...request, model:undefined, extra:{...request.extra,audioSpeed:"1"}},{config});
  assert.deepEqual(bodies.pop(), {model_id:"eleven_v4",text:request.prompt});
  const options={stability:0,similarity_boost:0.8,style:0.2,speed:1.15,language_code:"zh"};
  const expected=[
    {stability:0,similarity_boost:0.8},{stability:0,similarity_boost:0.8},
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
  await assert.rejects(submit(request, {config}), /ElevenLabs HTTP 401/);
});
