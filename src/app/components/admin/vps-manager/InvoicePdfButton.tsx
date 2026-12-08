"use client";

import { useMutation } from "@tanstack/react-query";
import { Download, LoaderCircle } from "lucide-react";
import { saveFile } from "@/app/lib/save-file";
import { buttonClass } from "./presentation";
import { useVpsReadDependencies } from "./use-reads";

/** Downloads one invoice's PDF through the manager with the admin's token and hands it to the browser; nothing is cached or stored (BIL2). */
export function InvoicePdfButton({ providerId, invoiceId, number }: { providerId: string; invoiceId: string; number: string }) {
    const { manager } = useVpsReadDependencies();
    const download = useMutation({
        mutationFn: async () => {
            // The download outlives the button on purpose; the client's read timeout is its only bound.
            const pdf = await manager.getInvoicePdf(providerId, invoiceId, new AbortController().signal);
            saveFile(pdf.blob, pdf.filename);
        },
    });

    return (
        <span className="inline-flex flex-col gap-1">
            <button type="button" className={buttonClass} aria-label={`Download invoice ${number} PDF`} onClick={() => download.mutate()} disabled={download.isPending}>
                {download.isPending ? <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" /> : <Download aria-hidden="true" className="size-3.5" />} PDF
            </button>
            {download.error && <span role="alert" className="text-xs text-red-200">{download.error.message}</span>}
        </span>
    );
}
