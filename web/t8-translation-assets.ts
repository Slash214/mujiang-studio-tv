import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Plugin } from "vite";

const prefix = "/local-translation/bergamot-0.4.9/";
const files = ["translator.js","worker/translator-worker.js","worker/bergamot-translator-worker.js","worker/bergamot-translator-worker.wasm"];
const require = createRequire(import.meta.url);

export function t8TranslationAssets(): Plugin {
    const dir = dirname(require.resolve("@browsermt/bergamot-translator/package.json"));
    return {
        name: "mujiang-local-translation",
        configureServer(server) {
            server.middlewares.use((req,res,next) => {
                const url = req.url?.split("?")[0];
                if (!url?.startsWith(prefix) || !files.includes(url.slice(prefix.length))) return next();
                res.setHeader("Content-Type",url.endsWith(".wasm") ? "application/wasm" : "application/javascript");
                res.end(readFileSync(join(dir,url.slice(prefix.length))));
            });
        },
        generateBundle() {
            for (const file of files) this.emitFile({type:"asset",fileName:prefix.slice(1)+file,source:readFileSync(join(dir,file))});
        },
    };
}
