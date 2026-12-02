// External node headers are rendered at screen size (min-h-6, minimum width 112px).
export function headingMetrics(scale: number) {
    const zoom = Math.max(0.05, scale);
    const titleHeight = 24 / zoom;
    const fontSize = Math.max(32, 12 / zoom);
    const headingBand = fontSize + 12;
    return { titleHeight, minTitleWidth: 112 / zoom, fontSize, headingBand };
}
