// Only GET requests for immutable public model weights leave the origin. Prompt text
// stays inside the local worker; downloaded model files can be reused offline.
const runtime = "/local-translation/bergamot-0.4.9/translator.js";
const bucket = "moz-fx-translations-data--303e-prod-translations-data";
const directory = "models/zh-en/cjk_icu_base_LQeOIbF7Sbq3XA8lsRPotw/exported/";
const files = {
    model: ["model.zhen.intgemm.alphas.bin.gz", "820f50dc36b1e25c97208fff0470bae7fda62bd6f371c4c4bf94947a9de58497"],
    lex: ["lex.50.50.zhen.s2t.bin.gz", "b1bef5f75f5068877afdb2db0eeb670129165976bfa2af4889928f59c264b7b9"],
    vocab: ["vocab.zhen.spm.gz", "fd0cc08ddcbe480e3be06e6a86cb8aaf75f946263a5d9fc7d2773a197990cfb2"],
} as const;

async function modelFile(filename: string, sha: string) {
    const url = `https://storage.googleapis.com/download/storage/v1/b/${bucket}/o/${encodeURIComponent(directory+filename)}?alt=media`;
    const cache = await globalThis.caches?.open("mujiang-t8-zhen-v1").catch(() => undefined);
    const cached = await cache?.match(url);
    const response = cached || await fetch(url, {credentials:"omit",referrerPolicy:"no-referrer"});
    if (!response.ok) throw new Error("无法下载本地中译英模型，请检查网络后重试");
    const buffer = await response.arrayBuffer();
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",buffer)), b => b.toString(16).padStart(2,"0")).join("");
    if (digest !== sha) {
        await cache?.delete(url);
        throw new Error("本地中译英模型校验失败，请重试");
    }
    if (!cached) await cache?.put(url,new Response(buffer)).catch(() => {});
    if (typeof DecompressionStream !== "undefined") {
        return new Response(new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    }
    // Older desktop WebViews support WASM but have no native gzip streams.
    const { gunzipSync } = await import("fflate");
    return new Uint8Array(gunzipSync(new Uint8Array(buffer))).buffer;
}

type LocalTranslator = { translate(input:{from:string;to:string;text:string}):Promise<{target:{text:string}}> };
let instance: Promise<LocalTranslator> | undefined;
async function init(): Promise<LocalTranslator> {
    const { BatchTranslator, TranslatorBacking } = await import(/* @vite-ignore */ runtime);
    class ModelBacking extends TranslatorBacking {
        async loadModelRegistery() {
            return [{ from:"zh",to:"en",files:Object.fromEntries(Object.entries(files).map(([k,[name,hash]]) => [k,{name,expectedSha256Hash:hash}])) }];
        }
        async fetch(name:string, hash:string) { return modelFile(name,hash); }
    }
    return new BatchTranslator({workers:1},new ModelBacking());
}

export async function translateT8Text(text: string): Promise<string> {
    if (!/\p{Script=Han}/u.test(text)) return text;
    instance ??= init().catch(error => { instance = undefined; throw error; });
    const translator = await instance;
    return (await translator.translate({from:"zh",to:"en",text})).target.text;
}
