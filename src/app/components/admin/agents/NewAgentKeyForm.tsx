"use client";

import { createAgentKey } from "@/app/admin/agents/actions";
import { actionButtonClass, fieldClass } from "@/app/components/admin/vps-manager/presentation";
import { MAX_AGENT_KEY_DAYS, MAX_AGENT_NAME_LENGTH, MAX_AGENT_SPEND_USD } from "@/app/lib/agents/agent-scopes";
import { useActionState, useState } from "react";

/** Issues a key and shows it once; the key lives only in this component's state. */
export function NewAgentKeyForm() {
    const [state, action, pending] = useActionState(createAgentKey, {});
    const [ordering, setOrdering] = useState(false);

    return (
        <section aria-labelledby="new-agent-key" className="border border-white/10 bg-surface p-5">
            <h2 id="new-agent-key" className="font-display text-xl font-semibold text-foreground">New agent key</h2>
            {/* React resets the form after each submit, so the controlled scope must follow it. */}
            <form action={action} onReset={() => setOrdering(false)} className="mt-4 grid gap-4 text-xs text-foreground-muted md:grid-cols-3">
                <label>Agent name
                    <input name="name" required maxLength={MAX_AGENT_NAME_LENGTH} autoComplete="off" className={fieldClass} />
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
                <div><button type="submit" className={actionButtonClass} disabled={pending}>{pending ? "Creating…" : "Create key"}</button></div>
            </form>
            {state.error && <p role="alert" className="mt-4 text-sm text-red-200">{state.error}</p>}
            {state.created && (
                <div role="status" className="mt-4 border-l-2 border-gold/40 bg-gold/5 px-4 py-3 text-sm text-foreground">
                    <p>Copy the key for {state.created.name} now. It is not stored and will not be shown again.</p>
                    <code className="mt-2 block break-all font-mono">{state.created.key}</code>
                </div>
            )}
        </section>
    );
}
