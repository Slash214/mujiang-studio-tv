import type { StoryboardRow } from "@/types/canvas";
import { subShotIssues } from "./sub-shots";

export type ContinuityIssue = { kind: "empty" | "conflict"; text: string };

const CLAUSE_SPLIT = /[，,。；;、\n]+/u;

const normalize = (text: string) => text.replace(/\s+/gu, "").replace(/[。！!？?]+$/u, "");

function clauses(text: string) {
    return text.split(CLAUSE_SPLIT).map(normalize).filter(Boolean);
}

/** 把一段状态按人物拆开：同一个人的几个分句合在一起，便于和另一段逐人对比。 */
function stateByName(text: string, names: string[]) {
    const result = new Map<string, string[]>();
    let current: string | undefined;
    for (const clause of clauses(text)) {
        const named = names.find((name) => clause.includes(name));
        if (named) current = named;
        if (!current) continue;
        result.set(current, [...(result.get(current) ?? []), clause.replaceAll(current, "")]);
    }
    return result;
}

function rowNames(...rows: StoryboardRow[]) {
    const names = rows.flatMap((row) => (row.characters || []).map((item) => (item.characterName || "").trim())).filter(Boolean);
    // 长名字优先匹配，避免「阿烬」先吃掉「小阿烬」。
    return [...new Set(names)].sort((a, b) => b.length - a.length);
}

/**
 * 本行开始状态与上一行结束状态的文字比对。只做提示，不拦生成：
 * 空字段提醒；同一人物在两边的描述不同则提示；不认识人物时整段不一致也提示。
 */
export function continuityIssues(previous: StoryboardRow | undefined, row: StoryboardRow): ContinuityIssue[] {
    const issues: ContinuityIssue[] = [];
    const start = row.continuity?.start?.trim() ?? "";
    const end = row.continuity?.end?.trim() ?? "";
    if (!start) issues.push({ kind: "empty", text: "开始状态还没填" });
    if (!end) issues.push({ kind: "empty", text: "结束状态还没填" });
    const previousEnd = previous?.continuity?.end?.trim() ?? "";
    if (!previous || !start) return issues;
    if (!previousEnd) {
        issues.push({ kind: "empty", text: `上一行（第 ${previous.shotNumber} 镜）结束状态还没填，无法比对` });
        return issues;
    }
    if (normalize(start) === normalize(previousEnd)) return issues;
    const names = rowNames(previous, row);
    const before = stateByName(previousEnd, names);
    const after = stateByName(start, names);
    const shared = names.filter((name) => before.has(name) && after.has(name));
    if (shared.length) {
        for (const name of shared) {
            const a = before.get(name)!.join("，");
            const b = after.get(name)!.join("，");
            if (a !== b) issues.push({ kind: "conflict", text: `${name}：上一行结束「${a}」，本行开始「${b}」` });
        }
        return issues;
    }
    const previousClauses = new Set(clauses(previousEnd));
    if (!clauses(start).some((clause) => previousClauses.has(clause))) {
        issues.push({ kind: "conflict", text: `和上一行结束状态对不上：上一行「${previousEnd}」` });
    }
    return issues;
}

/** 分镜表镜号格里的小标记：刀数和衔接冲突数。 */
export function shotStructureSummary(row: StoryboardRow, previous: StoryboardRow | undefined) {
    const conflicts = [...continuityIssues(previous, row), ...subShotIssues(row.subShots, row.durationSeconds)].filter((issue) => issue.kind === "conflict").length;
    return { cuts: row.subShots?.length ?? 0, conflicts };
}
