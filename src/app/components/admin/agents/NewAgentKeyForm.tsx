"use client";

import { createAgentKey } from "@/app/admin/agents/actions";
import { actionButtonClass } from "@/app/components/admin/vps-manager/presentation";
import { useActionState } from "react";
import { AgentGrantForm } from "./AgentGrantForm";

/** Issues a key and shows it once; the key lives only in this component's state. */
export function NewAgentKeyForm() {
    const [state, action, pending] = useActionState(createAgentKey, {});

    return (
        <section aria-labelledby="new-agent-key" className="border border-white/10 bg-surface p-5">
            <h2 id="new-agent-key" className="font-display text-xl font-semibold text-foreground">New agent key</h2>
            <div className="mt-4">
                <AgentGrantForm action={action} error={state.error}>
                    <div><button type="submit" className={actionButtonClass} disabled={pending}>{pending ? "Creating…" : "Create key"}</button></div>
                </AgentGrantForm>
            </div>
            {state.created && (
                <div role="status" className="mt-4 border-l-2 border-gold/40 bg-gold/5 px-4 py-3 text-sm text-foreground">
                    <p>Copy the key for {state.created.name} now. It is not stored and will not be shown again.</p>
                    <code className="mt-2 block break-all font-mono">{state.created.key}</code>
                </div>
            )}
        </section>
    );
}
