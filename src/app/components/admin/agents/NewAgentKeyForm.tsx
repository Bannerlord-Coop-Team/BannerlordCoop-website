"use client";

import { createAgentKey } from "@/app/admin/agents/actions";
import { actionButtonClass } from "@/app/components/admin/vps-manager/presentation";
import { useActionState, useState } from "react";
import { AgentGrantFields } from "./AgentGrantFields";

/** Issues a key and shows it once; the key lives only in this component's state. */
export function NewAgentKeyForm() {
    const [state, action, pending] = useActionState(createAgentKey, {});
    const [ordering, setOrdering] = useState(false);

    return (
        <section aria-labelledby="new-agent-key" className="border border-white/10 bg-surface p-5">
            <h2 id="new-agent-key" className="font-display text-xl font-semibold text-foreground">New agent key</h2>
            {/* React resets the form after each submit, so the controlled scope must follow it. */}
            <form action={action} onReset={() => setOrdering(false)} className="mt-4 grid gap-4 text-xs text-foreground-muted md:grid-cols-3">
                <AgentGrantFields ordering={ordering} onOrderingChange={setOrdering} />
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
