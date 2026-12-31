import { act, useRef, useState } from "react";
import { expect, it, vi } from "vitest";
import { CommandField } from "./CommandField";
import { render } from "./page.test-utils";

/** Renders the field with a draft of its own and works it like a person at a keyboard. */
async function openField() {
    const onSend = vi.fn();
    /** Keeps the draft, as the console does. */
    function Field() {
        const ref = useRef<HTMLInputElement>(null);
        const [draft, setDraft] = useState("");
        return <CommandField ref={ref} draft={draft} disabled={false} sending={false} onDraft={setDraft} onSend={onSend} />;
    }
    const { container, unmount } = await render(<Field />);
    document.body.append(container);
    const input = container.querySelector("input")!;
    await act(async () => input.focus());
    return {
        input, onSend,
        names: () => [...container.querySelectorAll("[role=option] code")].map((each) => each.textContent),
        type: (text: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text); input.dispatchEvent(new Event("input", { bubbles: true })); }),
        /** Presses a key; as in a browser, an Enter nobody handled submits the form. */
        press: async (key: string) => {
            let unhandled = true;
            await act(async () => { unhandled = input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
            if (unhandled && key === "Enter") await act(async () => input.form!.requestSubmit());
        },
        close: async () => { await unmount(); container.remove(); },
    };
}

it("suggests commands by any words of their name and fills in the chosen one, ready for its arguments", async () => {
    const field = await openField();
    await field.type("set gold");
    expect(field.names()[0]).toBe("coop.debug.hero.set_gold <hero_name> <gold>");

    await field.press("ArrowDown");
    await field.press("Enter");
    expect(field.input.value).toBe("coop.debug.hero.set_gold ");
    expect(field.onSend).not.toHaveBeenCalled();
    expect(field.names()).toEqual([]);
    await field.close();
});

it("sends exactly what was typed when no suggestion was chosen, and recalls it with Up", async () => {
    const field = await openField();
    await field.type("coop.debug.hero");
    expect(field.names().length).toBeGreaterThan(1);
    await field.press("Enter");
    expect(field.onSend).toHaveBeenCalledExactlyOnceWith("coop.debug.hero");

    await field.press("ArrowUp");
    expect(field.input.value).toBe("coop.debug.hero");
    expect(field.names()).toEqual([]);
    await field.close();
});
