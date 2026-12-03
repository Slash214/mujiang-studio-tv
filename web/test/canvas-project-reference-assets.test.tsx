import { describe, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";

import { CanvasProjectSidebar } from "@/components/canvas/canvas-project-sidebar";
import { createStoryboardRow } from "@/lib/canvas/canvas-project-domain";
import { matchStoryboardRowCharacters, projectCharacterIdentities, projectReferenceAssets } from "@/lib/canvas/canvas-project-reference-assets";
import type { ProjectAsset, ProjectDetail } from "@/services/api/projects";

const character = (id: string, title: string, aliases: string[] = []): ProjectAsset => ({
    id, title, mediaType: "entity", category: "character", status: "confirmed", versionCount: 1, usages: [], position: 0, updatedAt: "2026-12-03T08:00:00.000Z",
    character: { versionId: `${id}-v1`, version: 1, definition: { aliases }, representations: [], visualStatus: "ready", voiceStatus: "missing" },
});
const asset = (id: string, mediaType: string, extra: Partial<ProjectAsset> = {}): ProjectAsset => ({ id, title: id, mediaType, category: "environment", status: "confirmed", versionCount: 1, usages: [], position: 0, updatedAt: "2026-12-03T08:00:00.000Z", ...extra });

// 《图灵》项目实测：3 个角色都是 kind=entity、category=character，没有图片/视频素材。
const turing = { project: { id: "project-turing", name: "图灵测试的盲区" }, units: [], assetFolders: [], assets: [character("lynn", "林恩", ["Lynn"]), character("interrogator", "审讯官"), character("yuan", "小远")] } as unknown as ProjectDetail;

describe("项目资产计数（走查 #16）", () => {
    test("只有角色的项目也计数，模型和未建卡的实体不算", () => {
        expect(projectReferenceAssets(turing).map((item) => item.title)).toEqual(["林恩", "审讯官", "小远"]);
        const mixed = { ...turing, assets: [...turing.assets, asset("scene", "image"), asset("lora", "model"), asset("bare-entity", "entity", { category: "character" })] } as ProjectDetail;
        expect(projectReferenceAssets(mixed).map((item) => item.id)).toEqual(["lynn", "interrogator", "yuan", "scene"]);
    });

    test("画布左栏「引用项目资产」显示 3", () => {
        const html = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><MemoryRouter><CanvasProjectSidebar projectId="project-turing" detail={turing} onAddChapter={() => undefined} onLocateStyle={() => undefined} onOpenAssets={() => undefined} /></MemoryRouter></QueryClientProvider>);
        expect(html).toMatch(/引用项目资产<\/span><span[^>]*>3<\/span>/);
    });
});

describe("拆分结果的角色名对上项目角色（走查 #15）", () => {
    const characters = projectCharacterIdentities(turing);

    test("按名称和别名匹配，补上角色 ID 与版本", () => {
        const rows = [createStoryboardRow(1, { characters: [{ characterName: "林恩" }, { characterName: "LYNN" }, { characterName: "路人甲" }] })];
        const { rows: next, matched } = matchStoryboardRowCharacters(rows, characters);
        expect(next[0].characters).toEqual([
            { characterName: "林恩", characterAssetId: "lynn", characterVersionId: "lynn-v1" },
            { characterName: "LYNN", characterAssetId: "lynn", characterVersionId: "lynn-v1" },
            { characterName: "路人甲" },
        ]);
        expect(matched.map((item) => item.asset.id)).toEqual(["lynn"]);
    });

    test("唯一正式名优先，重名和共享别名均留给人工", () => {
        const pool = projectCharacterIdentities({ ...turing, assets: [
            character("one", "一号", ["林恩", "共同"]), character("two", "林恩", ["共同"]),
            character("three", "张三"), character("four", "张三"),
        ] });
        const rows = [createStoryboardRow(1, { characters: ["共同", "张三", "林恩"].map((characterName) => ({ characterName })) })];
        expect(matchStoryboardRowCharacters(rows, pool).rows[0].characters.map((ref) => ref.characterAssetId)).toEqual([undefined, undefined, "two"]);
        expect(matchStoryboardRowCharacters(rows, pool, new Set(["one"])).rows).toBe(rows);
    });

    test("已经绑定的角色不被改写；没有可匹配项时原样返回", () => {
        const rows = [createStoryboardRow(1, { characters: [{ characterName: "林恩", characterAssetId: "other", characterVersionId: "other-v3" }, { characterName: "路人甲" }] })];
        const result = matchStoryboardRowCharacters(rows, characters);
        expect(result.rows).toBe(rows);
        expect(result.matched).toEqual([]);
    });
});
