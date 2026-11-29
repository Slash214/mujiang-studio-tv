import assert from "node:assert/strict";
import test from "node:test";
import { models, submit } from "../provider.mjs";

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
  assert.equal((await submit(request, {config})).message, "ElevenLabs HTTP 401");
});
