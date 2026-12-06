"use client";

import { CircleHelp, LoaderCircle, Play, TriangleAlert } from "lucide-react";
import { requestControlPlaneAdminWithRefresh } from "@/app/lib/control-plane/stale-request";
import { continueBatchMaintenance } from "@/app/lib/control-plane/batch-maintenance";
import { getSupabaseBrowserClient } from "@/app/lib/supabase/client";
import {
    adminActionOptionValue,
    applyControlPlaneOperationDefaults,
    fieldRequirementLabel,
    operationTargetMatchesHash,
    presentControlPlaneOperationResult,
    type ControlPlaneOperationResultLink,
} from "@/app/lib/control-plane/presentation";
import { parseVpsHostSelection, PROVIDER_VPS_OPERATION } from "@/app/lib/control-plane/vps-providers";
import { ControlPlaneBackupPicker } from "./ControlPlaneBackupPicker";
import { SearchableCombobox } from "./SearchableCombobox";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

export type AdminActionOption = {
    label: string;
    value: string;
    updatedAt?: string;
};

export type AdminActionField = {
    name: string;
    label: string;
    kind?: "text" | "textarea" | "number" | "checkbox" | "select" | "searchable" | "server" | "job" | "password" | "account" | "backup";
    placeholder?: string;
    required?: boolean;
    minimum?: number;
    maximum?: number;
    defaultValue?: string | number | boolean;
    options?: AdminActionOption[];
    valueType?: "string" | "number" | "boolean" | "csv" | "nullable";
    help?: string;
    /** Label for an optional picker's empty choice. Defaults to "None". */
    emptyLabel?: string;
};

/** One administrator operation form: collects its fields, submits the typed request and shows the outcome. */
export function ControlPlaneActionCard({
    operation,
    title,
    description,
    fields,
    destructive = false,
    help,
    destructiveReason,
    unavailableReason,
    submitLabel = "Run",
}: {
    operation: string;
    title: string;
    description: string;
    fields: AdminActionField[];
    destructive?: boolean;
    help?: string;
    destructiveReason?: string;
    // Page-supplied reason the action cannot run now; the card stays mounted but its submit is disabled.
    unavailableReason?: string;
    // The submit button's label while the action can run.
    submitLabel?: string;
}) {
    const router = useRouter();
    const { cardRef, isTargeted } = useOperationTarget(operation);
    const [pending, setPending] = useState(false);
    const batchResume = useRef<{ intent: string; requestId: string; cursor?: string } | null>(null);
    const [result, setResult] = useState<{
        ok: boolean;
        message: string;
        links: ControlPlaneOperationResultLink[];
    } | null>(null);
    const serverField = fields.find((field) => field.kind === "server");
    const defaultServerId = serverField ? defaultValueKey(serverField) : "";
    const [serverChoice, setServerChoice] = useState<{ defaultId: string; id: string }>();
    const serverId = serverChoice?.defaultId === defaultServerId ? serverChoice.id : defaultServerId;
    const [readyBackupServer, setReadyBackupServer] = useState<string | null>(null);
    const [formRevision, setFormRevision] = useState(0);
    const selectedServer = serverField?.options?.find((option) => option.value === serverId);
    const missingBackup = fields.some((field) => field.kind === "backup") && (!selectedServer || readyBackupServer !== serverId);
    const unavailableField = fields.find((field) => (
        field.required === true
        && ["select", "searchable", "server", "job"].includes(field.kind ?? "")
        && (field.options?.length ?? 0) === 0
    ));
    const blockedReason = unavailableReason
        ?? (unavailableField ? `No eligible ${unavailableField.label.toLowerCase()} is currently available.` : null);
    const buttonLabel = submitButtonLabel(pending, blockedReason, submitLabel);

    async function submit(formData: FormData) {
        if (pending) return;
        if (destructive && !window.confirm(`Run “${title}”? The control plane will enforce its current-state and confirmation gates.`)) {
            return;
        }
        setPending(true);
        setResult(null);
        try {
            const input = buildInput(fields, formData);
            applyControlPlaneOperationDefaults(operation, input);
            normalizeOperationInput(operation, input);
            const requestId = crypto.randomUUID();
            const { data: { session } } = await getSupabaseBrowserClient().auth.getSession();
            if (!session?.access_token) throw new Error("Authentication is required.");
            const options = {
                accessToken: session.access_token,
                requestId,
                operation,
                ...(fields.length === 0 ? {} : { input }),
            };
            const send = (request: typeof options) => requestControlPlaneAdminWithRefresh(request, () => router.refresh());
            let response: unknown;
            if (operation === "batch-maintenance") {
                const intent = JSON.stringify(input);
                const batch = batchResume.current?.intent === intent ? batchResume.current : { intent, requestId };
                batchResume.current = batch;
                response = await continueBatchMaintenance(batch, input, page => send({ ...options, ...page }));
                batchResume.current = null;
            } else {
                response = await send(options);
            }
            setResult({ ok: true, ...presentControlPlaneOperationResult(operation, response) });
            // Every card refreshes the current view in place, so the result stays visible beside the updated state.
            router.refresh();
        } catch (error) {
            setResult({
                ok: false,
                message: error instanceof Error ? error.message : "The operation failed.",
                links: [],
            });
        } finally {
            setPending(false);
        }
    }

    return (
        <article
            ref={cardRef}
            id={operation}
            tabIndex={-1}
            className={`flex h-full scroll-mt-6 flex-col border border-white/10 bg-surface p-5 outline-none ${isTargeted ? "control-plane-card-targeted" : ""}`}
        >
            <div className="flex items-start justify-between gap-4">
                <div>
                    <div className="flex items-center gap-2">
                        <h3 className="font-display text-xl font-semibold text-foreground">{title}</h3>
                        {help && <HelpIcon label={`${title}: ${help}`} help={help} />}
                    </div>
                    <p className="mt-1 text-xs leading-5 text-foreground-muted">{description}</p>
                </div>
                {destructive && (
                    <span className="group relative inline-flex" tabIndex={0}>
                        <TriangleAlert
                            aria-label={`Caution: ${destructiveReason ?? "This operation materially changes managed-hosting state."}`}
                            className="size-4 shrink-0 cursor-help text-red-300"
                        />
                        <Tooltip>{destructiveReason ?? "This operation materially changes managed-hosting state."}</Tooltip>
                    </span>
                )}
            </div>
            <form onSubmit={(event) => {
                // React form actions reset uncontrolled fields even on a handled rejection.
                // Keep the original selections and reason throughout refresh/recovery.
                event.preventDefault();
                if (!pending) void submit(new FormData(event.currentTarget));
            }} onReset={() => {
                setServerChoice(undefined);
                setReadyBackupServer(null);
                setFormRevision((value) => value + 1);
            }} className="mt-4 flex flex-1 flex-col">
                <div className="grid gap-3">
                    {fields.map((field) => field.kind === "backup"
                        ? <ControlPlaneBackupPicker key={`${serverId}:${formRevision}`} serverId={selectedServer?.value ?? null}
                            onReady={(ready) => setReadyBackupServer(ready ? serverId : null)} />
                        : <ActionField key={`${field.name}:${formRevision}:${defaultValueKey(field)}`} field={field}
                            selection={field === serverField ? { id: serverId, change: (id) => {
                                setServerChoice({ defaultId: defaultServerId, id });
                                setReadyBackupServer(null);
                            } } : undefined} />)}
                </div>
                {blockedReason !== null && <p className="mt-3 text-xs leading-5 text-amber-300">{blockedReason}</p>}
                <div className="mt-auto pt-4">
                    <button
                        type="submit"
                        disabled={pending || blockedReason !== null || missingBackup}
                        className="inline-flex min-h-10 w-full items-center justify-center gap-2 border border-crimson bg-crimson px-4 font-label text-[0.68rem] font-semibold uppercase tracking-[0.12em] text-white transition-colors hover:bg-crimson-hover disabled:cursor-wait disabled:opacity-60"
                    >
                        {pending ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : <Play aria-hidden="true" className="size-3.5" />}
                        {buttonLabel}
                    </button>
                </div>
            </form>
            {result && (
                <div
                    role={result.ok ? "status" : "alert"}
                    className={`mt-4 max-h-80 overflow-auto break-words border-l-2 px-3 py-2 text-xs leading-5 ${result.ok ? "border-emerald-500 bg-emerald-500/10 text-emerald-200" : "border-crimson bg-crimson/10 text-red-200"}`}
                >
                    <p className="whitespace-pre-wrap font-mono">{result.message}</p>
                    {result.links.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-2">
                            {result.links.map((link) => (
                                <Link
                                    key={`${link.label}:${link.href}`}
                                    href={link.href}
                                    className="border border-emerald-300/35 px-3 py-1.5 font-label text-[0.58rem] font-semibold uppercase tracking-[0.1em] text-emerald-100 transition-colors hover:bg-emerald-300/10"
                                >
                                    {link.label}
                                </Link>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </article>
    );
}
/** The submit button's text: working while pending, unavailable while blocked, else the action's own label. */
function submitButtonLabel(pending: boolean, blockedReason: string | null, submitLabel: string) {
    if (pending) return "Working";
    if (blockedReason !== null) return "Unavailable";
    return submitLabel;
}

/** Scrolls to, focuses and briefly highlights an operation card whenever the URL hash names its operation. */
function useOperationTarget(operation: string) {
    const cardRef = useRef<HTMLElement>(null);
    const [isTargeted, setIsTargeted] = useState(false);
    useEffect(() => {
        let animationFrame: number | null = null;
        let highlightTimer: number | null = null;

        function revealTarget() {
            if (!operationTargetMatchesHash(window.location.hash, operation)) return;
            if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
            if (highlightTimer !== null) window.clearTimeout(highlightTimer);
            setIsTargeted(false);
            animationFrame = window.requestAnimationFrame(() => {
                const card = cardRef.current;
                if (!card) return;
                const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
                card.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
                card.focus({ preventScroll: true });
                setIsTargeted(true);
                highlightTimer = window.setTimeout(() => setIsTargeted(false), 2_600);
            });
        }

        revealTarget();
        window.addEventListener("hashchange", revealTarget);
        return () => {
            window.removeEventListener("hashchange", revealTarget);
            if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
            if (highlightTimer !== null) window.clearTimeout(highlightTimer);
        };
    }, [operation]);

    return { cardRef, isTargeted };
}

/** Renders one administrator-editable form control for a field definition. */
function ActionField({ field, selection }: {
    field: AdminActionField;
    selection?: { id: string; change: (id: string) => void };
}) {
    const id = useId();
    const [localChoice, setLocalChoice] = useState(() => defaultValueKey(field));
    const choice = selection?.id ?? localChoice;
    if (field.kind === "checkbox") {
        return (
            <label className="flex items-center gap-3 text-xs text-foreground-muted">
                <input
                    type="checkbox"
                    name={field.name}
                    defaultChecked={field.defaultValue === true}
                    className="size-4 accent-crimson"
                />
                <span>{field.label}</span><FieldRequirement required={field.required === true} />
                {field.help && <HelpIcon label={`${field.label}: ${field.help}`} help={field.help} />}
            </label>
        );
    }
    const label = <span className="inline-flex items-center gap-1.5 font-label text-[0.6rem] font-semibold uppercase tracking-[0.13em] text-foreground-muted">{field.label}<FieldRequirement required={field.required === true} />{field.help && <HelpIcon label={`${field.label}: ${field.help}`} help={field.help} />}</span>;
    const inputClass = "mt-1.5 min-h-10 w-full border border-white/15 bg-background px-3 text-foreground outline-none placeholder:text-foreground-dim focus:border-gold";
    const className = `${inputClass} text-xs`;
    if (field.kind === "textarea") {
        return <label>{label}<textarea name={field.name} required={field.required} placeholder={field.placeholder} defaultValue={String(field.defaultValue ?? "")} rows={3} className={`${className} py-2`} /></label>;
    }
    if (field.kind === "select") {
        return (
            <label>
                {label}
                <select name={field.name} required={field.required} defaultValue={String(field.defaultValue ?? "")} className={className}>
                    {field.required ? <option value="" disabled>{field.options?.length ? "Select…" : "No options available"}</option> : <option value="">{field.emptyLabel ?? "None"}</option>}
                    {field.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
            </label>
        );
    }
    const generationGuarded = field.kind === "server" || field.kind === "job";
    const allowCustomValue = field.kind === "account";
    if (generationGuarded || allowCustomValue || field.kind === "searchable") {
        const selected = field.options?.find((option) => option.value === choice);
        return (
            <div className="min-w-0">
                <label htmlFor={id} id={`${id}-label`}>{label}</label>
                <SearchableCombobox
                    id={id}
                    name={field.name}
                    options={field.options ?? []}
                    value={allowCustomValue ? choice : selected?.value ?? ""}
                    formValue={generationGuarded && selected ? adminActionOptionValue(field.kind, selected) : undefined}
                    onChange={selection?.change ?? setLocalChoice}
                    required={field.required}
                    allowCustomValue={allowCustomValue}
                    placeholder={allowCustomValue ? field.placeholder ?? "Search by email or enter an account ID" : field.options?.length ? "Search…" : "No options available"}
                    emptyLabel={field.required ? undefined : field.emptyLabel ?? "None"}
                    noMatches="No matching options."
                    className={`${inputClass} text-base sm:text-xs`}
                />
            </div>
        );
    }
    return (
        <label>
            {label}
            <input
                name={field.name}
                type={field.kind === "number" ? "number" : field.kind === "password" ? "password" : "text"}
                required={field.required}
                min={field.minimum}
                max={field.maximum}
                placeholder={field.placeholder}
                defaultValue={typeof field.defaultValue === "boolean" ? undefined : field.defaultValue}
                className={className}
                autoComplete={field.kind === "password" ? "new-password" : undefined}
            />
        </label>
    );
}
/** Identifies a field's default so its control remounts when the default changes; server and job fields key on the
 *  target id alone, because a refreshed generation of the same target must not discard the administrator's choice. */
function defaultValueKey(field: AdminActionField): string {
    const value = String(field.defaultValue ?? "");
    if (field.kind === "server" || field.kind === "job") return selectedTargetId(value) ?? "";
    return value;
}

function selectedTargetId(value: string): string | null {
    if (!value) return null;
    return (JSON.parse(value) as { id: string }).id;
}

/** Marks a form label as required or optional. */
export function FieldRequirement({ required }: { required: boolean }) {
    return <span className={`border px-1.5 py-0.5 text-[0.5rem] tracking-[0.08em] ${required ? "border-gold/30 text-gold" : "border-white/10 text-foreground-dim"}`}>{fieldRequirementLabel(required)}</span>;
}

function buildInput(fields: AdminActionField[], formData: FormData) {
    const input: Record<string, unknown> = {};
    for (const field of fields) {
        if (field.kind === "server" || field.kind === "job") {
            const raw = String(formData.get(field.name) ?? "");
            if (!raw) continue;
            const selected = JSON.parse(raw) as { id: string; updatedAt?: string };
            setPath(input, field.name, selected.id);
            if (selected.updatedAt) setPath(input, "expectedUpdatedAt", selected.updatedAt);
            continue;
        }
        if (field.kind === "account") {
            const raw = String(formData.get(field.name) ?? "").trim();
            if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(raw)) throw new Error(`${field.label} must be a website account ID.`);
            setPath(input, field.name, raw);
            continue;
        }
        const raw = formData.get(field.name);
        if (field.kind === "checkbox" || field.valueType === "boolean") {
            setPath(input, field.name, raw === "on");
            continue;
        }
        const text = String(raw ?? "").trim();
        if (!text && !field.required) {
            if (field.valueType === "nullable") setPath(input, field.name, null);
            continue;
        }
        if (field.valueType === "number" || field.kind === "number") setPath(input, field.name, Number(text));
        else if (field.valueType === "csv") setPath(input, field.name, text ? text.split(",").map((value) => value.trim()).filter(Boolean) : []);
        else if (field.valueType === "nullable") setPath(input, field.name, text || null);
        else setPath(input, field.name, text);
    }
    return input;
}

/** Shows a focusable help icon whose tooltip explains a card or field. */
export function HelpIcon({ label, help }: { label: string; help: string }) {
    return <span className="group relative inline-flex" tabIndex={0}><CircleHelp aria-label={label} className="size-3.5 shrink-0 cursor-help text-gold/70" /><Tooltip>{help}</Tooltip></span>;
}

/** Floating tooltip text revealed when its icon group is hovered or focused. */
function Tooltip({ children }: { children: React.ReactNode }) {
    return <span role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 hidden w-64 -translate-x-1/2 border border-white/15 bg-background px-3 py-2 font-sans text-[0.7rem] font-normal normal-case leading-5 tracking-normal text-foreground shadow-xl group-hover:block group-focus:block">{children}</span>;
}

function setPath(target: Record<string, unknown>, path: string, value: unknown) {
    const parts = path.split(".");
    let current = target;
    for (const part of parts.slice(0, -1)) {
        const existing = current[part];
        if (typeof existing !== "object" || existing === null || Array.isArray(existing)) current[part] = {};
        current = current[part] as Record<string, unknown>;
    }
    current[parts.at(-1)!] = value;
}

/** Reshapes collected form values into the exact wire input each operation expects. */
function normalizeOperationInput(operation: string, input: Record<string, unknown>) {
    if (operation === PROVIDER_VPS_OPERATION) {
        const { provider, serviceName } = parseVpsHostSelection(input.host);
        delete input.host;
        Object.assign(input, { provider, serviceName, mode: "enroll" });
    }
    if (operation === "reset-password") {
        const choice = input.choice as Record<string, unknown> | undefined;
        if (choice?.kind === "generated") delete choice.password;
    }
}
