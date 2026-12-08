"use client";

import { Download } from "lucide-react";
import { useVpsPorts } from "./ports";
import { buttonClass } from "./presentation";
import type { SourceState } from "./use-reads";

/** Saves the CSV a card builds from the rows it shows; disabled until every read behind those rows has loaded,
 * so an export never silently leaves out a failed or loading provider (EXP6). */
export function CsvExportButton({ filename, csv, sources }: { filename: string; csv: () => string; sources: readonly SourceState[] }) {
    const { saveFile } = useVpsPorts();
    const incomplete = sources.some((source) => source.error !== null || !source.hasData);
    return (
        <div className="mb-3 flex justify-end">
            <button type="button" className={buttonClass} disabled={incomplete} title={incomplete ? "Wait until every read on this card has loaded." : undefined}
                onClick={() => saveFile(new Blob([csv()], { type: "text/csv;charset=utf-8" }), filename)}>
                <Download aria-hidden="true" className="size-3.5" /> Export CSV
            </button>
        </div>
    );
}
