"use client";

import { useMutation } from "@tanstack/react-query";
import { Download, LoaderCircle } from "lucide-react";
import { saveFile } from "@/app/lib/vps-manager/save-file";
import { buttonClass } from "./presentation";
import { useVpsReadDependencies } from "./use-reads";

// Buttons that hand the admin a file from memory: an invoice PDF read through the manager (BIL2) or a card's CSV (EXP6).

/** Downloads one invoice's PDF through the manager with the admin's token; nothing is cached or stored (BIL2). */
export function InvoicePdfButton({ providerId, invoiceId, number }: { providerId: string; invoiceId: string; number: string }) {
    const { manager } = useVpsReadDependencies();
    const download = useMutation({
        mutationFn: async () => {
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

/** Saves the CSV a card builds from the rows it shows (EXP6). */
export function CsvExportButton({ filename, csv }: { filename: string; csv: () => string }) {
    return (
        <div className="mb-3 flex justify-end">
            <button type="button" className={buttonClass} onClick={() => saveFile(new Blob([csv()], { type: "text/csv;charset=utf-8" }), filename)}>
                <Download aria-hidden="true" className="size-3.5" /> Export CSV
            </button>
        </div>
    );
}
