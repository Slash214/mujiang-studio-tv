import { AutoComplete, Button, Input, InputNumber, Select } from "antd";
import { ChevronDown, ChevronUp, Plus, Trash2, TriangleAlert } from "lucide-react";
import { useMemo, type ReactNode } from "react";

import type { CanvasNodeData, StoryboardRow, StoryboardSubShot } from "@/types/canvas";
import { continuityIssues } from "./row-continuity";
import { angleImageOptionGroups, appendSubShot, moveSubShot, removeSubShot, SUB_SHOT_SIZES, subShotIssues, updateSubShot } from "./sub-shots";

const sizeOptions = SUB_SHOT_SIZES.map((value) => ({ value }));

/** 分镜行展开区：子镜头（每刀的开始秒数、景别、机位、动作、角度图）与衔接状态。 */
export function ShotStructurePanel({ row, previous, nodes, readOnly, onChange }: {
    row: StoryboardRow;
    previous?: StoryboardRow;
    nodes: CanvasNodeData[];
    readOnly: boolean;
    onChange: (patch: Partial<StoryboardRow>) => void;
}) {
    const subShots = row.subShots ?? [];
    const angleGroups = useMemo(() => angleImageOptionGroups(nodes), [nodes]);
    const knownIds = useMemo(() => new Set(angleGroups.flatMap((group) => group.options.map((option) => option.value))), [angleGroups]);
    const setSubShots = (next: StoryboardSubShot[]) => onChange({ subShots: next.length ? next : undefined });
    const issues = [
        ...subShotIssues(subShots, row.durationSeconds),
        ...continuityIssues(previous, row),
    ];
    const continuity = row.continuity ?? { start: "", end: "" };

    return (
        <div className="grid gap-3 py-1" data-canvas-no-zoom>
            <section className="grid gap-2">
                <div className="flex items-center gap-2">
                    <h4 className="m-0 text-[13px] font-medium leading-5">子镜头</h4>
                    <span className="text-xs text-[var(--user-ink-muted)]">一行里切几刀就加几个；每刀可以选一张场景包里的角度图</span>
                    <span className="flex-1" />
                    <Button size="small" icon={<Plus className="size-3.5" />} disabled={readOnly} onClick={() => setSubShots(appendSubShot(subShots, row.durationSeconds))}>
                        加一刀
                    </Button>
                </div>
                {subShots.length > 0 && (
                    <div className="grid gap-1.5">
                        <div className="grid grid-cols-[28px_88px_112px_minmax(140px,1fr)_minmax(180px,2fr)_minmax(160px,1fr)_92px] gap-1.5 text-xs font-medium text-[var(--user-ink-muted)]">
                            <span>#</span><span>开始秒数</span><span>景别</span><span>机位</span><span>动作</span><span>角度图</span><span />
                        </div>
                        {subShots.map((item, index) => (
                            <div key={item.id} className="grid grid-cols-[28px_88px_112px_minmax(140px,1fr)_minmax(180px,2fr)_minmax(160px,1fr)_92px] items-start gap-1.5">
                                <span className="pt-1 text-xs tabular-nums text-[var(--user-ink-muted)]">{index + 1}</span>
                                <InputNumber size="small" className="w-full" min={0} max={row.durationSeconds} step={0.1} precision={2} suffix="s"
                                    aria-label={`第 ${index + 1} 刀开始秒数`} disabled={readOnly || (index === 0 && item.startSec === 0)} value={item.startSec}
                                    onChange={(value) => setSubShots(updateSubShot(subShots, item.id, { startSec: Number(value) || 0 }))} />
                                <AutoComplete size="small" options={sizeOptions} disabled={readOnly} value={item.shotSize} placeholder="景别"
                                    aria-label={`第 ${index + 1} 刀景别`} onChange={(shotSize) => setSubShots(updateSubShot(subShots, item.id, { shotSize }))} />
                                <Input size="small" readOnly={readOnly} value={item.camera} placeholder="从门内朝门口，平视"
                                    aria-label={`第 ${index + 1} 刀机位`} onChange={(event) => setSubShots(updateSubShot(subShots, item.id, { camera: event.target.value }))} />
                                <Input.TextArea size="small" autoSize={{ minRows: 1, maxRows: 3 }} readOnly={readOnly} value={item.action} placeholder="一句话写这一刀的动作"
                                    aria-label={`第 ${index + 1} 刀动作`} onChange={(event) => setSubShots(updateSubShot(subShots, item.id, { action: event.target.value }))} />
                                <Select size="small" allowClear showSearch optionFilterProp="label" disabled={readOnly} placeholder="选角度图"
                                    aria-label={`第 ${index + 1} 刀角度图`} options={angleGroups} popupMatchSelectWidth={false}
                                    value={item.angleRefNodeId}
                                    labelRender={({ value, label }) => (knownIds.has(String(value)) ? label : "图片已删除")}
                                    onChange={(angleRefNodeId?: string) => setSubShots(updateSubShot(subShots, item.id, { angleRefNodeId }))} />
                                <div className="flex gap-0.5">
                                    <IconButton title="上移" disabled={readOnly || index === 0} onClick={() => setSubShots(moveSubShot(subShots, item.id, -1))}><ChevronUp className="size-3.5" /></IconButton>
                                    <IconButton title="下移" disabled={readOnly || index === subShots.length - 1} onClick={() => setSubShots(moveSubShot(subShots, item.id, 1))}><ChevronDown className="size-3.5" /></IconButton>
                                    <IconButton title="删除这一刀" disabled={readOnly} onClick={() => setSubShots(removeSubShot(subShots, item.id))}><Trash2 className="size-3.5" /></IconButton>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </section>
            <section className="grid gap-2">
                <div className="flex items-center gap-2">
                    <h4 className="m-0 text-[13px] font-medium leading-5">衔接状态</h4>
                    <span className="text-xs text-[var(--user-ink-muted)]">谁在哪、在做什么、手里拿着什么；本行开始要接上一行结束</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                    <label className="grid gap-1 text-xs font-medium">
                        开始状态
                        <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} readOnly={readOnly} value={continuity.start}
                            placeholder="阿烬在铁砧前握锤，老铁站在炉边看"
                            onChange={(event) => onChange({ continuity: { ...continuity, start: event.target.value } })} />
                    </label>
                    <label className="grid gap-1 text-xs font-medium">
                        结束状态
                        <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} readOnly={readOnly} value={continuity.end}
                            placeholder="阿烬冲出门，老铁站在门口"
                            onChange={(event) => onChange({ continuity: { ...continuity, end: event.target.value } })} />
                    </label>
                </div>
            </section>
            {issues.length > 0 && (
                <ul className="m-0 grid list-none gap-1 p-0" aria-label="本行提示">
                    {issues.map((issue) => (
                        <li key={issue.text} className="flex items-start gap-1.5 text-xs leading-[18px]"
                            style={{ color: issue.kind === "conflict" ? "var(--status-warning)" : "var(--user-ink-muted)" }}>
                            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                            <span className="[overflow-wrap:anywhere]">{issue.text}</span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

function IconButton({ title, disabled, onClick, children }: { title: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
    return (
        <button type="button" title={title} aria-label={title} disabled={disabled} onClick={onClick}
            className="grid size-7 place-items-center rounded opacity-70 enabled:hover:bg-black/5 enabled:hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-25 dark:enabled:hover:bg-white/10">
            {children}
        </button>
    );
}
