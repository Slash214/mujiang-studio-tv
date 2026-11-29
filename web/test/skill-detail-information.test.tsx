import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { skillFailureMessage } from "../src/pages/skills/skill-feedback";
import { SkillPackageAbout, sourceLabel } from "../src/pages/skills/skill-detail-drawer";
import { skillCategoryLabel } from "../src/pages/skills/skill-catalog";

test("errors retain the actual reason and an explicit recovery step", () => {
    expect(skillFailureMessage(new Error("文件格式无效。"), "安装失败", "请重新选择 SKILL.md。")).toBe("安装失败：文件格式无效。请重新选择 SKILL.md。");
    expect(skillFailureMessage(undefined, "读取失败", "请重新打开详情。")).toBe("读取失败：未返回具体原因。请重新打开详情。");
});

test("installed skill about section retains version, author, market source and category fallback", () => {
    expect(sourceLabel("market")).toBe("技能市场");
    expect(skillCategoryLabel("drama", [])).toBe("短剧影视");
    const html = renderToStaticMarkup(
        <SkillPackageAbout
            skill={{
                description: "漫剧拆分与参考图设定",
                version: "2.1.0",
                effectiveUser: { name: "BeefTV 官方", avatarUrl: "", uid: "official" },
                sourceType: "market",
                tag: "drama",
                updatedAt: "2026-11-06T00:00:00Z",
            }}
            categories={[]}
        />,
    );
    for (const value of ["技能介绍", "漫剧拆分与参考图设定", "2.1.0", "BeefTV 官方", "技能市场", "短剧影视"]) {
        expect(html).toContain(value);
    }
});
