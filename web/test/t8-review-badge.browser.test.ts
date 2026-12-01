import { expect, test } from "bun:test";
import { chromium } from "playwright";

test("点击视频节点的黄标可查看全部警告和 12 帧资源，关闭后留在画布", async()=>{
    const build = await Bun.build({
        entrypoints:[import.meta.dir+"/fixtures/t8-review-badge.tsx"],target:"browser",
        define:{"process.env.NODE_ENV":'"production"'},
        plugins:[{name:"app-aliases",setup(builder){
            builder.onResolve({filter:/^@\//},args=>({path:Bun.resolveSync("../src/"+args.path.slice(2),import.meta.dir)}));
        }}],
    });
    expect(build.success).toBe(true);
    const script=await build.outputs[0]!.text();
    const server=Bun.serve({port:0,fetch(req){
        const path=new URL(req.url).pathname;
        if(path==="/app.js") return new Response(script,{headers:{"Content-Type":"application/javascript"}});
        if(path==="/api/resources/test-sheet/file") return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270"/>',{headers:{"Content-Type":"image/svg+xml"}});
        return new Response('<div id="root"></div><script src="/app.js"></script>',{headers:{"Content-Type":"text/html; charset=utf-8"}});
    }});
    const browser=await chromium.launch();
    try {
        const page=await browser.newPage();
        await page.goto(server.url.href);
        const badge=page.getByRole("button",{name:"审片提醒 · 镜头内切换 3 次"});
        await badge.click();
        const dialog=page.getByRole("dialog",{name:"视频审片"});
        await dialog.waitFor();
        expect(await dialog.getByText("第 4–13 秒检测到人声，但本行没有台词").isVisible()).toBe(true);
        const sheet=dialog.getByAltText("按时间顺序排列的 12 帧审片图");
        expect(await sheet.evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBe(480);
        await page.keyboard.press("Escape");
        await dialog.waitFor({state:"hidden"});
        expect(await badge.isVisible()).toBe(true);
    } finally {await browser.close();server.stop(true);}
},30000);
