import { fieldClass } from "@/app/components/admin/vps-manager/presentation";
import { MAX_AGENT_KEY_DAYS, MAX_AGENT_NAME_LENGTH, MAX_AGENT_SPEND_USD } from "@/app/lib/agents/agent-scopes";
import { useState, type ReactNode } from "react";

type AgentGrantFormProps = { action: (form: FormData) => void; defaultName?: string; error?: string; children: ReactNode };

/** The form for what an agent is allowed: its name, scopes, expiry and, when it orders, its spend limit. `children` holds the caller's buttons. */
export function AgentGrantForm({ action, defaultName, error, children }: AgentGrantFormProps) {
    const [ordering, setOrdering] = useState(false);

    return (
        <>
            {/* React resets the form after each submit, so the controlled scope must follow it. */}
            <form action={action} onReset={() => setOrdering(false)} className="grid gap-4 text-xs text-foreground-muted md:grid-cols-3">
                <label>Agent name
                    <input name="name" required maxLength={MAX_AGENT_NAME_LENGTH} defaultValue={defaultName} autoComplete="off" className={fieldClass} />
                </label>
                <label>Expires in days (1–{MAX_AGENT_KEY_DAYS})
                    <input name="expiresInDays" type="number" required min={1} max={MAX_AGENT_KEY_DAYS} defaultValue={30} className={fieldClass} />
                </label>
                {ordering && (
                    <label>Total spend limit in USD, first terms (1–{MAX_AGENT_SPEND_USD})
                        <input name="spendLimitUsd" type="number" required min={1} max={MAX_AGENT_SPEND_USD} step={1} className={fieldClass} />
                    </label>
                )}
                <fieldset className="grid gap-2 md:col-span-3">
                    <legend className="mb-1">Scopes</legend>
                    <label className="flex items-center gap-2"><input type="checkbox" name="scopes" value="vps.read" defaultChecked /> Read VPS providers, plans, inventory and orders (vps.read)</label>
                    <label className="flex items-center gap-2">
                        <input type="checkbox" name="scopes" value="vps.order" checked={ordering} onChange={(event) => setOrdering(event.target.checked)} />
                        Order VPSs, spending real money without asking again (vps.order)
                    </label>
                </fieldset>
                {children}
            </form>
            {error && <p role="alert" className="mt-4 text-sm text-red-200">{error}</p>}
        </>
    );
}
