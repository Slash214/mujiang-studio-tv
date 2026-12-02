import { Checkbox, Input, Select } from "antd";

import { resolveResourceUrl } from "@/services/api/resources";
import type { CanvasNodeData, ScenePackDirection } from "@/types/canvas";
import { SCENE_PACK_DIRECTION_OPTIONS, guessScenePackDirection, scenePackAssignCandidates, scenePackOwnerLabel, type ScenePackPick } from "./assign";

const CUSTOM = "custom";
const directionLabel = (direction?: ScenePackDirection) => SCENE_PACK_DIRECTION_OPTIONS.find(option => option.value === direction)?.label;

/** 「归入已有图」页签：勾选画布上已有的图，并给每张指定角度名与方向。 */
export function ScenePackAssignPanel({ master, nodes, picks, onChange }: {
    master: CanvasNodeData; nodes: CanvasNodeData[];
    picks: ScenePackPick[];
    onChange: (picks: ScenePackPick[]) => void;
}) {
    const candidates = scenePackAssignCandidates(master, nodes);
    const update = (nodeId: string, patch: Partial<ScenePackPick>) => onChange(picks.map(pick => (pick.nodeId === nodeId ? { ...pick, ...patch } : pick)));
    const toggle = (node: CanvasNodeData, on: boolean) => {
        if (!on) return onChange(picks.filter(pick => pick.nodeId !== node.id));
        const direction = guessScenePackDirection(node.title);
        onChange([...picks, { nodeId: node.id, direction, label: directionLabel(direction) ?? node.title }]);
    };

    return (
        <div className="grid gap-3">
            <p className="m-0 text-[13px] leading-5 text-[var(--user-ink-muted)]">
                把画布上已经有的图归进这个场景包，分镜挑机位、自动分批和整理节点都会把它们认作这个场景的角度图。不会生成新图。
            </p>
            {candidates.length ? (
                <ul className="m-0 grid list-none gap-2 p-0" aria-label="可归入的画布图片">
                    {candidates.map(node => {
                        const pick = picks.find(item => item.nodeId === node.id);
                        const owner = scenePackOwnerLabel(node, master, nodes);
                        const inPack = !owner && node.metadata?.sceneMasterId === master.id;
                        const thumb = resolveResourceUrl(node.metadata?.storageKey, node.metadata?.content);
                        return (
                            <li key={node.id} className="grid gap-2 rounded-[var(--radius-md)] border border-[var(--user-border)] p-2">
                                <div className="flex min-w-0 items-center gap-2">
                                    <Checkbox checked={Boolean(pick)} onChange={event => toggle(node, event.target.checked)} aria-label={`归入：${node.title}`} />
                                    {thumb ? <img src={thumb} alt="" className="size-10 shrink-0 rounded-[var(--radius-sm)] object-cover" /> : null}
                                    <span className="min-w-0 flex-1 truncate text-[13px] leading-5" title={node.title}>{node.title}</span>
                                    {owner ? <span className="shrink-0 text-xs text-[var(--user-ink-muted)]">属于：{owner}</span> : null}
                                    {inPack ? <span className="shrink-0 text-xs text-[var(--user-ink-muted)]">已在本包 · {node.metadata?.scenePack?.label}</span> : null}
                                </div>
                                {pick ? (
                                    <div className="grid grid-cols-[140px_minmax(0,1fr)] gap-2 pl-6">
                                        <Select
                                            aria-label={`${node.title} 的方向`}
                                            value={pick.direction ?? CUSTOM}
                                            options={[...SCENE_PACK_DIRECTION_OPTIONS.map(option => ({ value: option.value, label: `${option.label} ${option.value}` })), { value: CUSTOM, label: "自定义名称" }]}
                                            onChange={(value: string) => {
                                                const direction = value === CUSTOM ? undefined : value as ScenePackDirection;
                                                update(node.id, { direction, label: directionLabel(direction) ?? (directionLabel(pick.direction) === pick.label ? node.title : pick.label) });
                                            }}
                                        />
                                        <Input aria-label={`${node.title} 的角度名`} value={pick.label} placeholder="角度名，例如 窗边" status={pick.label.trim() ? undefined : "error"}
                                            onChange={event => update(node.id, { label: event.target.value })} />
                                    </div>
                                ) : null}
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <p className="m-0 text-[13px] leading-5 text-[var(--user-ink-muted)]">画布上没有其他可归入的图片。</p>
            )}
        </div>
    );
}
