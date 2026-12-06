"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";

type Option = { label: string; value: string };

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** An editable listbox whose search text is separate from the value sent by the form. */
export function SearchableCombobox({
    id,
    name,
    options,
    value,
    onChange,
    formValue = value,
    placeholder = "Search…",
    emptyLabel,
    noMatches,
    required,
    disabled,
    allowCustomValue,
    autoHighlight,
    className,
}: {
    id: string;
    name?: string;
    options: readonly Option[];
    value: string;
    onChange: (value: string) => void;
    formValue?: string;
    placeholder?: string;
    emptyLabel?: string;
    noMatches?: string;
    required?: boolean;
    disabled?: boolean;
    allowCustomValue?: boolean;
    autoHighlight?: boolean;
    className: string;
}) {
    const listId = useId();
    const activeOption = useRef<HTMLButtonElement>(null);
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [activeValue, setActiveValue] = useState<string | null>(null);
    const sorted = useMemo(() => [...options].sort((left, right) => collator.compare(left.label, right.label)), [options]);
    const selected = sorted.find((option) => option.value === value);
    const needle = (allowCustomValue ? value : query).trim().toLowerCase();
    const matchingOptions = needle ? sorted.filter(({ label, value }) => (
        label.toLowerCase().includes(needle) || value.toLowerCase().includes(needle)
    )) : sorted;
    const matches = !needle && emptyLabel !== undefined
        ? [{ label: emptyLabel, value: "" }, ...matchingOptions]
        : matchingOptions;
    const showOptions = open && !disabled && matches.length > 0;
    const activeIndex = activeValue === null && autoHighlight ? 0 : matches.findIndex(({ value }) => value === activeValue);
    const activeId = showOptions && matches[activeIndex] ? `${listId}-${activeIndex}` : undefined;

    useEffect(() => {
        activeOption.current?.scrollIntoView?.({ block: "nearest" });
    }, [activeId]);

    function close() {
        setOpen(false);
        setQuery("");
        setActiveValue(null);
    }

    function choose(option: Option) {
        if (option.value !== value) onChange(option.value);
        close();
    }

    function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            const anchor = open ? activeIndex : -1;
            const next = event.key === "ArrowDown"
                ? Math.min(anchor + 1, matches.length - 1)
                : anchor < 0 ? matches.length - 1 : Math.max(anchor - 1, 0);
            setActiveValue(matches[next]?.value ?? null);
        } else if (event.key === "Enter" && open) {
            if (activeId) choose(matches[activeIndex]);
            if (activeId || !allowCustomValue) event.preventDefault();
        } else if (event.key === "Escape" && open) {
            event.preventDefault();
            event.stopPropagation();
            close();
        }
    }

    return (
        <div className="relative min-w-0">
            <input
                ref={(input) => {
                    input?.setCustomValidity(required && !allowCustomValue && !selected ? "Choose an option from the list." : "");
                }}
                id={id}
                type="search"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={showOptions}
                aria-controls={showOptions ? listId : undefined}
                aria-activedescendant={activeId}
                value={allowCustomValue ? value : open ? query : selected?.label ?? ""}
                placeholder={open && selected && !allowCustomValue ? selected.label : !open && emptyLabel ? emptyLabel : placeholder}
                autoComplete="off"
                spellCheck={false}
                aria-required={required}
                required={allowCustomValue && required}
                disabled={disabled}
                onFocus={() => setOpen(true)}
                onClick={() => setOpen(true)}
                onBlur={close}
                onChange={(event) => {
                    const text = event.target.value;
                    if (!allowCustomValue) setQuery(text);
                    if (allowCustomValue || value) onChange(allowCustomValue ? text : "");
                    setOpen(true);
                    setActiveValue(null);
                }}
                onKeyDown={handleKeyDown}
                className={className}
            />
            {name && <input type="hidden" name={name} value={formValue} disabled={disabled} />}
            {showOptions && (
                <ul id={listId} role="listbox" aria-labelledby={`${id}-label`}
                    className="z-30 mt-1 max-h-[min(15rem,30dvh)] w-full overflow-auto overscroll-contain border border-white/15 bg-surface shadow-lg sm:absolute">
                    {matches.map((option, index) => (
                        <li key={option.value} role="presentation">
                            <button type="button" id={`${listId}-${index}`} role="option" aria-selected={option.value === value}
                                ref={index === activeIndex ? activeOption : undefined} tabIndex={-1}
                                onMouseDown={(event) => event.preventDefault()} onClick={() => choose(option)}
                                className={`min-h-11 w-full cursor-pointer wrap-anywhere px-3 py-2 text-left text-sm sm:min-h-9 sm:text-xs ${index === activeIndex ? "bg-gold/15 text-gold" : "text-foreground hover:bg-white/5"}`}>
                                {option.label}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
            {open && !disabled && matches.length === 0 && noMatches && (
                <p role="status" className="z-30 mt-1 w-full border border-white/15 bg-surface px-3 py-2 text-xs text-foreground-muted shadow-lg sm:absolute">{noMatches}</p>
            )}
        </div>
    );
}
