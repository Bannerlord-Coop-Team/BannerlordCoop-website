import { expect, it } from "vitest";
import { popoverPosition } from "./popover-position";

it.each([
    [{ rect: { left: 100, top: 40, bottom: 60 }, width: 200, height: 80, viewportWidth: 800, viewportHeight: 600 }, { left: 100, top: 68 }],
    [{ rect: { left: 10, top: 500, bottom: 540 }, width: 200, height: 120, viewportWidth: 400, viewportHeight: 600 }, { left: 12, top: 372 }],
    [{ rect: { left: 350, top: 20, bottom: 40 }, width: 200, height: 300, viewportWidth: 400, viewportHeight: 200 }, { left: 188, top: 12, maxHeight: 176 }],
])("popoverPosition keeps the popover inside the viewport (%j)", (input, expected) => {
    expect(popoverPosition(input)).toEqual(expected);
});
