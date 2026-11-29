import { Select } from "antd";

import { Switch } from "@/components/ui/base/switch";

import type { WorkflowField } from "./contract";
import { WORKFLOW_FIELD_SOURCE_OPTIONS } from "./field-bindings";

function previewValue(value: unknown) {
    if (typeof value === "string") return value.length > 80 ? `${value.slice(0, 80)}…` : value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    return "";
}

function sourceOptions(source: string | undefined) {
    const value = source ?? "";
    if (WORKFLOW_FIELD_SOURCE_OPTIONS.some((item) => item.value === value)) return WORKFLOW_FIELD_SOURCE_OPTIONS;
    return [...WORKFLOW_FIELD_SOURCE_OPTIONS, { value, label: value }];
}

export function ComfyUIFieldMappingEditor({ fields, disabled, onPatch }: {
    fields: WorkflowField[];
    disabled?: boolean;
    onPatch: (nodeId: string, fieldName: string, patch: Partial<Pick<WorkflowField, "source" | "enabled" | "required">>) => void;
}) {
    if (fields.length === 0) {
        return <p className="text-xs text-foreground/55">这个工作流没有可映射的输入。</p>;
    }
    return (
        <div className="space-y-2">
            <p className="text-xs text-foreground/55">这里只列出没有连到其他节点的输入。改完即保存，不会重新自动绑定。</p>
            {fields.map((field) => {
                const preview = previewValue(field.fieldValue);
                const label = `${field.classType || "节点"} ${field.fieldName}`;
                return (
                    <div key={`${field.nodeId}:${field.fieldName}`} className="settings-section space-y-2">
                        <div className="min-w-0">
                            <div className="truncate text-sm">{field.classType || "节点"} · {field.fieldName}</div>
                            <div className="truncate text-xs text-foreground/55">节点 {field.nodeId}{preview ? ` · ${preview}` : ""}</div>
                        </div>
                        <div className="flex flex-wrap items-center gap-3">
                            <div className="w-40">
                                <Select
                                    size="small"
                                    className="w-full"
                                    disabled={disabled}
                                    aria-label={`${label} 的来源`}
                                    value={field.source ?? ""}
                                    options={sourceOptions(field.source)}
                                    onChange={(value) => onPatch(field.nodeId, field.fieldName, { source: value })}
                                />
                            </div>
                            <span className="inline-flex items-center gap-2">
                                <Switch size="sm" checked={field.enabled !== false} disabled={disabled} aria-label={`${label} 启用`} onChange={(checked) => onPatch(field.nodeId, field.fieldName, { enabled: checked })} />
                                <span className="text-xs text-foreground/55">启用</span>
                            </span>
                            <span className="inline-flex items-center gap-2">
                                <Switch size="sm" checked={field.required === true} disabled={disabled} aria-label={`${label} 必填`} onChange={(checked) => onPatch(field.nodeId, field.fieldName, { required: checked })} />
                                <span className="text-xs text-foreground/55">必填</span>
                            </span>
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
