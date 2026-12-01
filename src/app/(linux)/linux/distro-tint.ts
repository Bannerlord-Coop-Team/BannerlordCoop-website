/** Subnav bar background, matching `.linux-subnav` in linux-guide.css. */
export const SUBNAV_BACKGROUND_RGB: [number, number, number] = [32, 30, 26];

/** Light end of the readable-name mix, matching the site's warm highlight. */
export const NAME_TINT_TARGET_RGB: [number, number, number] = [255, 246, 228];

/** WCAG AA contrast ratio for normal text. */
export const WCAG_AA_TEXT_CONTRAST = 4.5;

const TINT_MIX_STEPS = 20;

function channel(value: number): number {
    const scaled = value / 255;
    return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(rgb: [number, number, number]): number {
    return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

/** Contrast ratio of two sRGB colours under WCAG relative luminance. */
export function contrast(foreground: [number, number, number], background: [number, number, number]): number {
    const a = relativeLuminance(foreground);
    const b = relativeLuminance(background);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Lightens a distro colour until the name meets AA contrast on the subnav. */
export function readableNameTint(color: string): string {
    const [r, g, b] = color.split(",").map((part) => Number(part.trim()));
    const [tr, tg, tb] = NAME_TINT_TARGET_RGB;
    for (let step = 0; step <= TINT_MIX_STEPS; step += 1) {
        const mix = step / TINT_MIX_STEPS;
        const next: [number, number, number] = [
            Math.round(r + (tr - r) * mix),
            Math.round(g + (tg - g) * mix),
            Math.round(b + (tb - b) * mix),
        ];
        if (contrast(next, SUBNAV_BACKGROUND_RGB) >= WCAG_AA_TEXT_CONTRAST) return `rgb(${next[0]}, ${next[1]}, ${next[2]})`;
    }
    return `rgb(${tr}, ${tg}, ${tb})`;
}
