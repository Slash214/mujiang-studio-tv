import { suggestsEndAnchor } from "@/mujiang/storyboard/t8-row-prompt";
import cameraPills from "../../../../plugins/mujiang-comfyui/camera-pills/catalog.json";
import { t8ActionWarning } from "../../../../plugins/mujiang-comfyui/lib/t8-prompt.mjs";
import { T8RowPreview } from "@/mujiang/storyboard/t8-row-preview";
import type { T8ProjectStyle } from "@/mujiang/storyboard/t8-row-prompt";
import { LocalImageControls } from "@/mujiang/comfyui/local-image-controls";
import { isLocalImageId } from "@/mujiang/comfyui/image-workflows";
import { workflowIdFromPluginModel } from "@/mujiang/comfyui/contract";
import { ContinuityReplayButton } from "@/mujiang/storyboard/continuity-replay-button";
import type { ShotRevision } from "@/mujiang/storyboard/continuity-replay";
import { ContinuityButton } from "@/mujiang/storyboard/continuity-button";
import { shotStructureSummary } from "@/mujiang/storyboard/row-continuity";
import { ShotStructurePanel } from "@/mujiang/storyboard/shot-structure-panel";
import { App, Button, Input, InputNumber, Modal, Segmented, Select, Table } from "antd";
import type { ColumnsType } from "antd/es/table";
import { ChevronDown, ChevronUp, Copy, Film, Image as ImageIcon, Link2, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { StoryboardAssetsCell } from "@/components/canvas/storyboard-assets-cell";
import { CheckboxGroup } from "@/components/ui/base/checkbox";
import { ModelPicker } from "@/components/model-picker";
import { useEffectiveConfig } from "@/stores/use-config-store";
import { createStoryboardRow } from "@/lib/canvas/canvas-project-domain";
import { applyAssetsToStoryboardRows, collectSelectedBindableAssetNodes } from "@/lib/canvas/canvas-storyboard-assets";
import { resolveStoryboardVisibleColumns } from "@/lib/canvas/canvas-storyboard-columns";
import type { CanvasConnection, CanvasNodeData, StoryboardColumn, StoryboardRow, StoryboardVideoInputMode } from "@/types/canvas";

const EMPTY_STORYBOARD_ROWS: StoryboardRow[] = [];

const columnOptions: Array<{ label: string; value: StoryboardColumn }> = [
    { label: "序号", value: "shotNumber" },
    { label: "时长", value: "durationSeconds" },
    { label: "画面描述", value: "plotDescription" },
    { label: "台词/旁白", value: "dialogue" },
    { label: "镜头意图", value: "narrativeIntent" },
    { label: "观众视点", value: "viewerPOV" },
    { label: "表演调度", value: "performanceBlocking" },
    { label: "景别", value: "shotSize" },
    { label: "情绪", value: "emotion" },
    { label: "光影氛围", value: "lightingAndAtmosphere" },
    { label: "音效", value: "audioEffects" },
    { label: "镜头设计", value: "camera" },
    { label: "运镜", value: "motion" },
    { label: "时间节拍", value: "timeBeats" },
    { label: "图片提示词", value: "imageGenerationPrompt" },
    { label: "视频提示词", value: "videoMotionPrompt" },
    { label: "关联资产", value: "assets" },
    { label: "连续性出口", value: "continuityOut" },
    { label: "负面要求（仅核对）", value: "negativePrompt" },
];

export function resolveStoryboardGenerationRowIds(filteredRows: StoryboardRow[], selectedIds: string[]): string[] {
    if (selectedIds.length > 0) return selectedIds;
    return filteredRows.map((row) => row.id);
}

export function storyboardEditorImageButtonLabel(
    videoInputMode: StoryboardVideoInputMode,
    selectedCount: number,
    filteredCount: number,
): string {
    const noun = videoInputMode === "keyframe" ? "首帧" : "分镜图";
    if (selectedCount > 0) return `生成${noun} (${selectedCount})`;
    if (filteredCount > 0) return `生成全部${noun} (${filteredCount})`;
    return `生成${noun}`;
}

export function storyboardEditorVideoButtonLabel(
    videoInputMode: StoryboardVideoInputMode,
    selectedCount: number,
    filteredCount: number,
): string {
    if (videoInputMode === "keyframe") {
        if (selectedCount > 0) return `确认首帧并生成 (${selectedCount})`;
        if (filteredCount > 0) return `确认首帧并生成全部 (${filteredCount})`;
        return "确认首帧并生成";
    }
    if (selectedCount > 0) return `生成视频 (${selectedCount})`;
    if (filteredCount > 0) return `生成全部视频 (${filteredCount})`;
    return "生成视频";
}

export function CanvasScriptEditor({
    node,
    nodes,
    selectedCanvasNodeIds,
    connections = [],
    projectDefaults,
    readOnly = false,
    open,
    onClose,
    onUpdateRows,
    onVisibleColumnsChange,
    onGenerateImages,
    onGenerateVideos,
    onGenerateContinuity, onRegenerateContinuity, onPrepareAnchor,onReviewAnchor,
    onVideoInputModeChange,
}: {
    node: CanvasNodeData | null;
    nodes: CanvasNodeData[];
    selectedCanvasNodeIds?: Iterable<string>;
    connections?: CanvasConnection[];
    projectDefaults?: T8ProjectStyle & {defaultImageModel?:string};
    readOnly?: boolean;
    open: boolean;
    onClose: () => void;
    onUpdateRows: (rows: StoryboardRow[]) => void;
    onVisibleColumnsChange: (columns: StoryboardColumn[]) => void;
    onGenerateImages: (rowIds: string[]) => void;
    onGenerateVideos: (rowIds: string[]) => void;
    onPrepareAnchor?:(rowId:string,firstInSequence?:boolean)=>Promise<void>;
    onReviewAnchor?:(rowId:string,firstInSequence?:boolean)=>Promise<string[]>;
    onRegenerateContinuity?: (edit:ShotRevision) => void;
    onGenerateContinuity?: (rowIds:string[], frames:number[], cuts:string[]) => Promise<void> | void;
    onVideoInputModeChange: (mode: StoryboardVideoInputMode) => void;
}) {
    const { message, modal } = App.useApp();
    const [query, setQuery] = useState("");
    const [expandedCuts,setExpandedCuts] = useState<string[]>([]);
    const [previewId,setPreviewId] = useState<string>();
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const rows = node?.metadata?.storyboard?.rows || EMPTY_STORYBOARD_ROWS;
    const visibleColumns = resolveStoryboardVisibleColumns(node?.metadata?.storyboard?.visibleColumns, rows, node?.metadata?.storyboardVisibleColumnsCustomized);
    const videoInputMode = node?.metadata?.storyboardVideoInputMode || "direct";
    const nodeById = useMemo(() => new Map(nodes.map((item) => [item.id, item])), [nodes]);
    const selectedBindableNodes = useMemo(
        () => collectSelectedBindableAssetNodes(nodes, selectedCanvasNodeIds),
        [nodes, selectedCanvasNodeIds],
    );
    const filteredRows = useMemo(() => {
        const keyword = query.trim().toLowerCase();
        return keyword
            ? rows.filter((row) =>
                  [row.plotDescription, row.dialogue, row.camera, row.motion, row.timeBeats, row.imageGenerationPrompt, row.videoMotionPrompt, row.negativePrompt, ...(row.assetBindings || []).map((binding) => nodeById.get(binding.nodeId)?.title || "")].some((value) =>
                      String(value || "")
                          .toLowerCase()
                          .includes(keyword),
                  ),
              )
            : rows;
    }, [nodeById, query, rows]);
    useEffect(() => {
        setSelectedIds((current) => {
            const next = current.filter((id) => rows.some((row) => row.id === id));
            return next.length === current.length && next.every((id, index) => id === current[index]) ? current : next;
        });
    }, [rows]);
    const sequence = selectedIds.length >= 2 ? rows.filter(item => selectedIds.includes(item.id)) : rows;
    const targetRowIds = useMemo(
        () => resolveStoryboardGenerationRowIds(filteredRows, selectedIds),
        [filteredRows, selectedIds],
    );
    const previousRow = (rowId: string) => rows[rows.findIndex((row) => row.id === rowId) - 1];
    const updateRow = (rowId: string, patch: Partial<StoryboardRow>) => onUpdateRows(rows.map((row) => (row.id === rowId ? { ...row, ...patch } : row)));
    const moveRow = (rowId: string, direction: -1 | 1) => {
        const index = rows.findIndex((row) => row.id === rowId);
        const nextIndex = index + direction;
        if (index < 0 || nextIndex < 0 || nextIndex >= rows.length) return;
        const next = [...rows];
        [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
        onUpdateRows(next.map((row, rowIndex) => ({ ...row, shotNumber: rowIndex + 1 })));
    };
    const duplicateRow = (row: StoryboardRow) => {
        const index = rows.findIndex((item) => item.id === row.id);
        const next = [...rows];
        next.splice(index + 1, 0, { ...row, id: `shot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, imageNodeId: undefined, videoNodeId: undefined, status: "idle" });
        onUpdateRows(next.map((item, rowIndex) => ({ ...item, shotNumber: rowIndex + 1 })));
    };
    const removeRow = (rowId: string) => onUpdateRows(rows.filter((row) => row.id !== rowId).map((row, index) => ({ ...row, shotNumber: index + 1 })));
    const bindSelectedAssetsToTargetRows = () => {
        if (!selectedBindableNodes.length || !targetRowIds.length) return;
        const result = applyAssetsToStoryboardRows(rows, targetRowIds, selectedBindableNodes);
        onUpdateRows(result.rows);
        if (result.updatedShotNumbers.length === 1) {
            message?.success?.(`已将 ${selectedBindableNodes.length} 个素材关联到第 ${result.updatedShotNumbers[0]} 镜`);
        } else if (result.updatedShotNumbers.length > 1) {
            message?.success?.(`已将 ${selectedBindableNodes.length} 个素材关联到 ${result.updatedShotNumbers.length} 个镜头`);
        }
    };

    const modelConfig = useEffectiveConfig();
    const columns: ColumnsType<StoryboardRow> = columnOptions
        .filter((option) => visibleColumns.includes(option.value))
        .map((option) => ({
            title: option.label,
            dataIndex: option.value,
            key: option.value,
            width: option.value === "shotNumber" ? 72 : option.value === "durationSeconds" ? 100 : option.value === "assets" ? 240 : option.value === "plotDescription" || option.value === "dialogue" || option.value === "timeBeats" || option.value.endsWith("Prompt") ? 260 : 170,
            fixed: option.value === "shotNumber" ? ("left" as const) : undefined,
            render: (_: unknown, row: StoryboardRow) =>
                option.value === "shotNumber" ? (
                    <span className="font-semibold tabular-nums">{row.shotNumber}{row.continuityRange && <small className="block font-normal">{(row.continuityRange.startFrame / 24).toFixed(3)}–{(row.continuityRange.endFrame / 24).toFixed(3)} 秒</small>}<ShotStructureBadge row={row} previous={previousRow(row.id)} /></span>
                ) : option.value === "durationSeconds" ? (
                    <InputNumber className="w-full" min={1} max={60} disabled={readOnly} value={row.durationSeconds} suffix="s" onChange={(value) => updateRow(row.id, { durationSeconds: Number(value) || 1 })} />
                ) : option.value === "assets" ? (
                    <StoryboardAssetsCell
                        bindings={row.assetBindings || []}
                        nodes={nodes}
                        selectedCanvasNodeIds={selectedCanvasNodeIds}
                        onChange={readOnly ? undefined : (assetBindings) => updateRow(row.id, { assetBindings })}
                    />
                ) : option.value === "shotSize" ? (
                    <Select
                        className="w-full"
                        disabled={readOnly}
                        value={row.shotSize || undefined}
                        placeholder="选择景别"
                        options={["特写", "近景", "中景", "全景", "远景"].map((value) => ({ value, label: value }))}
                        onChange={(shotSize) => updateRow(row.id, { shotSize })}
                    />
                ) : (
                    <Input.TextArea
                        autoSize={{ minRows: 1, maxRows: 4 }}
                        readOnly={readOnly}
                        value={String(row[option.value] || "")}
                        placeholder={`填写${option.label}`}
                        onChange={(event) => updateRow(row.id, { [option.value]: event.target.value } as Partial<StoryboardRow>)}
                    />
                ),
        }));
    columns.push({title:"运镜",key:"cameraPill",width:160,render:(_,row)=>
        <Select aria-label={`镜头 ${row.shotNumber} 运镜`} value={row.cameraPill || ""} disabled={readOnly}
            options={[{value:"",label:"不指定"},...cameraPills.map(p=>({value:p.id,label:p.label}))]}
            onChange={cameraPill=>updateRow(row.id,{cameraPill})}/>});
    columns.push({title:"连续段结尾锚点图",key:"endAnchor",width:195,render:(_,row)=><div>
        <Select aria-label={`镜头 ${row.shotNumber} 结尾锚点图`} allowClear showSearch optionFilterProp="label" disabled={readOnly}
            placeholder="选择画布图片" value={row.endAnchorNodeId}
            options={nodes.filter(n=>n.type==="image" && (n.metadata?.content || n.metadata?.storageKey)).map(n=>({value:n.id,label:n.title}))}
            onChange={endAnchorNodeId=>updateRow(row.id,{endAnchorNodeId})}/>
        {onPrepareAnchor && <Button size="small" disabled={readOnly} onClick={()=>void onPrepareAnchor(row.id,sequence[0]?.id===row.id).catch(e=>message.error(e.message))}>准备锚点图</Button>}
        {row.endAnchorNodeId && onReviewAnchor && <Button size="small" onClick={()=>void onReviewAnchor(row.id,sequence[0]?.id===row.id).then(warnings=>{modal.info({title:"锚点连续性核对",content:warnings.join(" ") || "起点和锚点的机位、服装、场景核对通过"});}).catch(e=>message.error(e.message))}>核对锚点</Button>}
        {!row.endAnchorNodeId && suggestsEndAnchor(row) && <small>建议加结尾锚点图</small>}
    </div>});
    columns.push({title:"镜头衔接",key:"transition",width:132,render:(_,row)=>
        <Select aria-label={`镜头 ${row.shotNumber} 衔接`} value={row.transition || "continuous"} disabled={readOnly}
            options={[{value:"continuous",label:"连续跟拍"},{value:"time_jump",label:"时间跳跃"},{value:"location_change",label:"无关地点"}]}
            onChange={transition=>updateRow(row.id,{transition})}/>});
    columns.push({
        title:"T8 提示词",key:"t8Prompt",width:170,
        render:(_,row) => {
            const warning = t8ActionWarning(row);
            return <div className="grid gap-1">
                <Button size="small" aria-expanded={previewId===row.id} onClick={()=>setPreviewId(previewId===row.id ? undefined : row.id)}>
                    {previewId===row.id ? "收起预览" : "查看编译提示词"}
                </Button>
                {warning && <span className="rounded bg-amber-100 px-1.5 py-1 text-xs text-amber-900">{warning}</span>}
            </div>;
        },
    });
    if (!readOnly) columns.push({
        title: "生图模型 / 画幅", key: "imageModel", width: 200,
        render: (_, row) => {
            const model = row.imageModel || projectDefaults?.defaultImageModel || (row.imageNodeId && nodeById.get(row.imageNodeId)?.metadata?.model) || modelConfig.imageModel;
            const id = workflowIdFromPluginModel(model);
            return <div className="grid gap-1">
                <ModelPicker capability="image" config={modelConfig} value={row.imageModel}
                    placeholder="跟随项目生图模型" onChange={imageModel => updateRow(row.id, {imageModel})} />
                <Select aria-label={`镜头 ${row.shotNumber} 画幅`} value={row.imageAspectRatio ?? ""} options={[
                    {value:"",label:"跟随项目画幅"},{value:"16:9",label:"16:9 横屏"},{value:"9:16",label:"9:16 竖屏"},
                ]} onChange={value => updateRow(row.id, {imageOutputSize: undefined, imageAspectRatio: value === "16:9" || value === "9:16" ? value : undefined})} />
                {isLocalImageId(id) && <LocalImageControls model={model} size={row.imageOutputSize || row.imageAspectRatio || projectDefaults?.aspectRatio} onSize={imageOutputSize => updateRow(row.id, {imageOutputSize})}
                    options={row.localImageOptions} onOptions={localImageOptions => updateRow(row.id, {localImageOptions})} />}
            </div>;
        },
    }, {
        title: "视频模型", key: "videoModel", width: 180,
        render: (_, row) => <ModelPicker capability="video" config={modelConfig} value={row.videoModel}
            placeholder="跟随镜头默认模型" onChange={(videoModel) => updateRow(row.id, { videoModel })} />,
    });
    columns.push({
        title: "操作",
        key: "actions",
        dataIndex: "shotNumber",
        width: 150,
        fixed: "right" as const,
        render: (_: unknown, row: StoryboardRow) => (
            <div className="flex gap-1">
                <SmallButton title="上移" disabled={readOnly} onClick={() => moveRow(row.id, -1)}>
                    <ChevronUp className="size-3.5" />
                </SmallButton>
                <SmallButton title="下移" disabled={readOnly} onClick={() => moveRow(row.id, 1)}>
                    <ChevronDown className="size-3.5" />
                </SmallButton>
                <SmallButton title="复制" disabled={readOnly} onClick={() => duplicateRow(row)}>
                    <Copy className="size-3.5" />
                </SmallButton>
                <SmallButton title="删除" disabled={readOnly} onClick={() => removeRow(row.id)}>
                    <Trash2 className="size-3.5" />
                </SmallButton>
            </div>
        ),
    });

    return (
        <Modal title={node?.title || "分镜脚本"} open={open} onCancel={onClose} footer={null} width="min(1480px, calc(100vw - 40px))" centered destroyOnHidden>
            <div className="mb-3 flex flex-wrap items-center gap-2">
                <Input.Search className="w-72" allowClear placeholder="筛选画面、台词或提示词" value={query} onChange={(event) => setQuery(event.target.value)} />
                <CheckboxGroup className="script-column-picker" options={columnOptions} value={visibleColumns} onChange={(values) => onVisibleColumnsChange(values)} />
                <span className="min-w-0 flex-1" />
                {!readOnly && selectedBindableNodes.length > 0 && targetRowIds.length > 0 ? (
                    <Button icon={<Link2 className="size-4" />} onClick={bindSelectedAssetsToTargetRows}>
                        关联已选素材 ({selectedBindableNodes.length})
                    </Button>
                ) : null}
                <Button icon={<Plus className="size-4" />} disabled={readOnly} onClick={() => onUpdateRows([...rows, createStoryboardRow(rows.length + 1)])}>
                    新增镜头
                </Button>
                <Button icon={<ImageIcon className="size-4" />} disabled={readOnly || !targetRowIds.length} onClick={() => onGenerateImages(targetRowIds)}>
                    {storyboardEditorImageButtonLabel(videoInputMode, selectedIds.length, filteredRows.length)}
                </Button>
                <Segmented<StoryboardVideoInputMode>
                    disabled={readOnly}
                    value={videoInputMode}
                    options={[
                        { value: "direct", label: "直接生成" },
                        { value: "keyframe", label: "先做首帧" },
                    ]}
                    onChange={onVideoInputModeChange}
                />
                {node && onRegenerateContinuity && <ContinuityReplayButton connections={connections} nodes={nodes} scriptId={node.id} rowId={selectedIds.length === 1 ? selectedIds[0] : undefined} disabled={Boolean(readOnly)} onSubmit={onRegenerateContinuity}/>}
                {onGenerateContinuity && <ContinuityButton rows={rows} nodes={nodes} selected={selectedIds} disabled={Boolean(readOnly)} onGenerate={onGenerateContinuity} />}
                <Button type="primary" icon={<Film className="size-4" />} disabled={readOnly || !targetRowIds.length} onClick={() => onGenerateVideos(targetRowIds)}>
                    {storyboardEditorVideoButtonLabel(videoInputMode, selectedIds.length, filteredRows.length)}
                </Button>
            </div>
            <Table<StoryboardRow>
                rowKey="id"
                size="small"
                bordered
                sticky
                pagination={false}
                scroll={{ x: Math.max(900, columns.length * 180), y: "calc(78vh - 170px)" }}
                dataSource={filteredRows}
                columns={columns}
                rowSelection={readOnly ? undefined : { selectedRowKeys: selectedIds, onChange: (keys) => setSelectedIds(keys.map(String)) }}
                expandable={{
                    columnTitle: "分刀",
                    expandedRowKeys:[...new Set([...expandedCuts,...(previewId ? [previewId] : [])])],
                    onExpand:(open,row)=>{
                        if(!open && previewId===row.id) setPreviewId(undefined);
                        setExpandedCuts(ids=>open ? [...ids,row.id] : ids.filter(id=>id!==row.id));
                    },
                    expandedRowRender:row=><>
                        {expandedCuts.includes(row.id) && <ShotStructurePanel row={row} previous={previousRow(row.id)} nodes={nodes} readOnly={readOnly} onChange={patch=>updateRow(row.id,patch)} />}
                        {node && previewId===row.id && <T8RowPreview onReviewAnchor={onReviewAnchor} row={row} nodes={nodes} script={node} connections={connections}
                        project={projectDefaults} readOnly={readOnly}
                        sequence={sequence}
                        onEdit={value=>updateRow(row.id,{t8PromptOverride:value})}/>}
                    </>,
                }}
            />
        </Modal>
    );
}

function ShotStructureBadge({ row, previous }: { row: StoryboardRow; previous?: StoryboardRow }) {
    const { cuts, conflicts } = shotStructureSummary(row, previous);
    if (!cuts && !conflicts) return null;
    return (
        <small className="block font-normal text-[var(--user-ink-muted)]" title="展开本行查看子镜头与衔接状态">
            {cuts ? `${cuts} 刀` : ""}
            {conflicts ? <span style={{ color: "var(--status-warning)" }}>{cuts ? " · " : ""}衔接 {conflicts}</span> : null}
        </small>
    );
}

function SmallButton({ title, children, onClick, disabled }: { title: string; children: ReactNode; onClick: () => void; disabled?: boolean }) {
    return (
        <button
            type="button"
            disabled={disabled}
            className="grid size-7 shrink-0 place-items-center rounded opacity-65 transition enabled:hover:bg-black/5 enabled:hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-25 dark:enabled:hover:bg-white/10"
            title={title}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => {
                event.stopPropagation();
                onClick();
            }}
        >
            {children}
        </button>
    );
}
