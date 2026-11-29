// 与 plugins/mujiang-comfyui/presets.json 同一套档位：24fps，帧数 124..362，步长 17。
// 展示秒数 = 帧数/24，保留两位小数。提交时向上归入合法档，两端夹在第一档和最后一档。
const H3_FPS = 24;
const H3_FRAME_STEP = 17;
const H3_FRAME_BIAS = 5;
const H3_DURATION_K_MIN = 7;
const H3_DURATION_K_MAX = 21;

function formatH3Seconds(frames: number): string {
    const hundredths = Math.round((frames * 100) / H3_FPS);
    const whole = Math.floor(hundredths / 100);
    const fraction = hundredths % 100;
    return `${whole}.${String(fraction).padStart(2, "0")}`;
}

export const H3_DURATION_SECONDS: readonly string[] = Array.from(
    { length: H3_DURATION_K_MAX - H3_DURATION_K_MIN + 1 },
    (_, index) => formatH3Seconds(H3_FRAME_STEP * (H3_DURATION_K_MIN + index) + H3_FRAME_BIAS),
);

/** 成片标准尺寸，与 presets.json resolutions 一致。界面只显示这组宽高，不显示 H3 中间尺寸。 */
export const H3_OUTPUT_SIZES = [
    { id: "720p", width: 1280, height: 720 },
    { id: "1080p", width: 1920, height: 1080 },
] as const;

/** 写入节点 vquality 的分辨率 id。 */
export const H3_RESOLUTIONS = H3_OUTPUT_SIZES.map((item) => item.id);

export function h3ResolutionLabel(id: string) {
    const size = H3_OUTPUT_SIZES.find((item) => item.id === id);
    return size ? `${size.width}×${size.height}` : id;
}

/** 向上归入 H3 档位。小于第一档取第一档，大于最后一档取最后一档。 */
export function ceilH3Duration(seconds: number): string {
    const target = Number(seconds);
    if (!Number.isFinite(target) || target <= 0) return H3_DURATION_SECONDS[0] ?? "";
    for (const tier of H3_DURATION_SECONDS) {
        if (Number(tier) >= target) return tier;
    }
    return H3_DURATION_SECONDS[H3_DURATION_SECONDS.length - 1] ?? "";
}
