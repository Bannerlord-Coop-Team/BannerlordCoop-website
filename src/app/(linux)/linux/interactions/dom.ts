/** Closest ancestor matching a selector, or null when the event target is not an element. */
export function closestElement(target: EventTarget | null, selector: string): HTMLElement | null {
    const node = target as Element | null;
    return node?.closest?.(selector) as HTMLElement | null;
}
