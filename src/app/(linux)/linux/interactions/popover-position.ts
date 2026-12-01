export type PopoverBox = {
    rect: { left: number; top: number; bottom: number };
    width: number;
    height: number;
    viewportWidth: number;
    viewportHeight: number;
};

/** Places a popover beside its trigger, keeping it inside the viewport. */
export function popoverPosition({ rect, width, height, viewportWidth, viewportHeight }: PopoverBox): { left: number; top: number; maxHeight?: number } {
    const margin = 12;
    const offset = 8;
    const left = Math.min(Math.max(margin, rect.left), Math.max(margin, viewportWidth - width - margin));
    const below = rect.bottom + offset;
    const above = rect.top - height - offset;
    let top = below;
    let maxHeight: number | undefined;
    if (below + height > viewportHeight - margin) {
        if (above >= margin) top = above;
        else {
            const roomBelow = viewportHeight - margin - below;
            const roomAbove = rect.top - margin * 2;
            top = roomAbove > roomBelow ? Math.max(margin, above) : below;
            if (top + height > viewportHeight - margin) top = Math.max(margin, viewportHeight - margin - height);
            if (top < margin) top = margin;
        }
    }
    if (height > viewportHeight - margin * 2) {
        maxHeight = Math.max(48, viewportHeight - margin * 2);
        if (top + Math.min(height, maxHeight) > viewportHeight - margin) {
            top = Math.max(margin, viewportHeight - margin - Math.min(height, maxHeight));
        }
        if (top < margin) top = margin;
    }
    return maxHeight ? { left, top, maxHeight } : { left, top };
}
