import { Button, Popover } from "antd";
import { Settings2 } from "lucide-react";
import { editId, imageSizes, isLocalImageId, localImageSize, mossId } from "./image-workflows";
import { workflowIdFromPluginModel } from "./contract";

type Box = { kind: "character" | "object" | "text"; x: number; y: number; width: number; height: number; description: string; text?: string };
type Props = {
    model?: string;
    size?: string;
    options?: Record<string, unknown>;
    onSize?: (size: string) => void;
    onOptions: (options: Record<string, unknown>) => void;
};

export function LocalImageControls({ model, size, options = {}, onSize, onOptions }: Props) {
    const id = workflowIdFromPluginModel(model);
    if (!id || !isLocalImageId(id)) return null;
    const current = localImageSize(id, size);
    const [width, height] = current.split("x").map(Number);
    const boxes = Array.isArray(options.boxes) ? (options.boxes as Box[]) : [];
    const setBoxes = (next: Box[]) => onOptions({ ...options, boxes: next });
    const update = (i: number, patch: Partial<Box>) => setBoxes(boxes.map((b, j) => (j === i ? { ...b, ...patch } : b)));
    const label = "本机生图设置";
    const panel = (
        <div className="grid max-h-[65vh] max-w-sm gap-3 overflow-auto p-1" data-canvas-keyboard-scope>
            {onSize && (
                <label>
                    输出尺寸{" "}
                    <select value={current} onChange={(e) => onSize(e.target.value)}>
                        {imageSizes(id).map((value) => (
                            <option key={value}>{value}</option>
                        ))}
                    </select>
                </label>
            )}
            {id === editId && (
                <label>
                    <input type="checkbox" checked={options.anchor_layout === true} onChange={(e) => onOptions({ ...options, anchor_layout: e.target.checked })} /> 接入 VAE，锚定参考图布局
                </label>
            )}
            {id === mossId && (
                <>
                    <div>区域坐标以输出图左上角为原点，单位为像素。</div>
                    {boxes.map((box, i) => (
                        <fieldset className="grid gap-2 rounded border p-2" key={i}>
                            <legend>区域 {i + 1}</legend>
                            <label>
                                类别{" "}
                                <select value={box.kind} onChange={(e) => update(i, { kind: e.target.value as Box["kind"] })}>
                                    <option value="character">角色</option>
                                    <option value="object">物体</option>
                                    <option value="text">文字</option>
                                </select>
                            </label>
                            <div className="grid grid-cols-2 gap-1">
                                {(["x", "y", "width", "height"] as const).map((key, n) => (
                                    <label key={key}>
                                        {["左", "上", "宽", "高"][n]}{" "}
                                        <input
                                            className="w-16"
                                            aria-label={`区域 ${i + 1} ${key}`}
                                            type="number"
                                            min={n < 2 ? 0 : 1}
                                            step={1}
                                            max={key === "x" || key === "width" ? width : height}
                                            value={box[key]}
                                            onChange={(e) => update(i, { [key]: Number(e.target.value) })}
                                        />
                                    </label>
                                ))}
                            </div>
                            <label>
                                描述 <input value={box.description} onChange={(e) => update(i, { description: e.target.value })} />
                            </label>
                            {box.kind === "text" && (
                                <label>
                                    文字内容 <input value={box.text ?? ""} onChange={(e) => update(i, { text: e.target.value })} />
                                </label>
                            )}
                            <button type="button" onClick={() => setBoxes(boxes.filter((_, j) => j !== i))}>
                                移除区域
                            </button>
                        </fieldset>
                    ))}
                    <Button size="small" onClick={() => setBoxes([...boxes, { kind: "object", x: 0, y: 0, width: Math.round(width / 2), height: Math.round(height / 2), description: "" }])}>
                        添加 BBox 区域
                    </Button>
                </>
            )}
        </div>
    );
    return (
        <Popover trigger="click" placement="bottomLeft" content={panel}>
            <Button type="text" size="small" icon={<Settings2 className="size-3.5" />} aria-label={label}>
                {label}
            </Button>
        </Popover>
    );
}
