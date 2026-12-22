"use client";

import { answerConnection } from "@/app/admin/agents/connect/actions";
import { actionButtonClass } from "@/app/components/admin/vps-manager/presentation";
import { useActionState, useState } from "react";
import { AgentGrantFields } from "./AgentGrantFields";

/** Asks the administrator what a connecting agent may do; either answer returns the browser to the client. */
export function ConnectAgentForm({ clientName, query }: { clientName: string; query: string }) {
    const [state, action, pending] = useActionState(answerConnection, {});
    const [ordering, setOrdering] = useState(false);

    return (
        <>
            {/* React resets the form after each submit, so the controlled scope must follow it. */}
            <form action={action} onReset={() => setOrdering(false)} className="mt-6 grid gap-4 text-xs text-foreground-muted md:grid-cols-3">
                <input type="hidden" name="query" value={query} />
                <AgentGrantFields defaultName={clientName} ordering={ordering} onOrderingChange={setOrdering} />
                <div className="flex gap-3 md:col-span-3">
                    <button type="submit" name="decision" value="approve" className={actionButtonClass} disabled={pending}>Approve</button>
                    <button type="submit" name="decision" value="deny" className={actionButtonClass} disabled={pending} formNoValidate>Deny</button>
                </div>
            </form>
            {state.error && <p role="alert" className="mt-4 text-sm text-red-200">{state.error}</p>}
        </>
    );
}
