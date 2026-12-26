"use client";

import { answerConnection } from "@/app/admin/agents/connect/actions";
import { actionButtonClass } from "@/app/components/admin/vps-manager/presentation";
import { useActionState } from "react";
import { AgentGrantForm } from "./AgentGrantForm";

/** Asks the administrator what a connecting agent may do; either answer returns the browser to the client. */
export function ConnectAgentForm({ clientName, query }: { clientName: string; query: string }) {
    const [state, action, pending] = useActionState(answerConnection, {});

    return (
        <div className="mt-6">
            <AgentGrantForm action={action} defaultName={clientName} error={state.error}>
                <input type="hidden" name="query" value={query} />
                <div className="flex gap-3 md:col-span-3">
                    <button type="submit" name="decision" value="approve" className={actionButtonClass} disabled={pending}>Approve</button>
                    <button type="submit" name="decision" value="deny" className={actionButtonClass} disabled={pending} formNoValidate>Deny</button>
                </div>
            </AgentGrantForm>
        </div>
    );
}
