import { Server, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";

const focusRing = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 focus-visible:ring-offset-surface";
export const offerPrimaryButton = `inline-flex min-h-11 items-center justify-center gap-2 rounded-sm bg-gold px-5 py-3 font-label text-sm font-semibold uppercase tracking-[0.1em] text-background transition-colors hover:bg-[#c3b07b] disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`;
export const offerSecondaryButton = `inline-flex min-h-11 items-center justify-center gap-2 rounded-sm border border-white/15 px-4 py-2 text-sm text-foreground-muted hover:border-gold/50 hover:text-foreground disabled:opacity-60 ${focusRing}`;
export const offerLabel = "font-label text-xs font-semibold uppercase tracking-[0.16em] text-gold";

/** The highlighted card at the top of a servers page that leads to a server of one's own; `children` are its buttons. */
export function ServerOfferCard({ label, title, hint, note, children }: { label?: string; title: string; hint: ReactNode; note?: string; children?: ReactNode }) {
    return <section aria-labelledby="available-server-heading" className="relative overflow-hidden rounded-sm border border-gold/40 bg-[radial-gradient(ellipse_at_top_right,rgba(170,151,96,0.18),transparent_65%)] p-5 sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-4 sm:gap-5">
                <div className="hidden size-14 shrink-0 items-center justify-center rounded-sm border border-gold/30 bg-gold/10 sm:flex"><Server aria-hidden="true" className="size-7 text-gold" strokeWidth={1.4} /></div>
                <div>{label && <p className={`${offerLabel} mb-2`}>{label}</p>}
                    <h2 id="available-server-heading" className="font-display text-3xl font-semibold sm:text-4xl">{title}</h2>
                    <p className="mt-2 max-w-xl text-sm leading-6 text-foreground-muted">{hint}</p>
                    {note && <p className="mt-4 flex items-center gap-2 text-xs text-gold"><ShieldCheck aria-hidden="true" className="size-4" />{note}</p>}
                </div>
            </div>
            {children}
        </div>
    </section>;
}
