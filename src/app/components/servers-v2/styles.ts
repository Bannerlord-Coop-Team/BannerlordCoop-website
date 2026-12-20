/** The site's button lettering: condensed capitals. */
const labelClass = "font-label text-sm font-semibold uppercase tracking-[0.08em]";
const stateClass = "transition-colors disabled:cursor-not-allowed disabled:opacity-40";

export const buttonClass = `inline-flex min-h-10 items-center justify-center gap-2 rounded-sm border border-white/20 px-3 py-2 text-foreground sm:px-4 hover:border-gold/60 hover:bg-gold/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold ${labelClass} ${stateClass}`;
export const primaryButtonClass = `${buttonClass} !border-gold/50 !bg-gold/15 !text-gold`;
/** An action that replaces or removes data. */
export const dangerButtonClass = `${buttonClass} !border-red-400/40 !text-red-200 hover:!border-red-300/60 hover:!bg-red-500/10`;
/** The filled button for the one thing to do next. */
export const saveButtonClass = `${buttonClass} !border-gold !bg-gold !text-background hover:brightness-110`;
/** A borderless square button for row actions that only need an icon. */
export const iconButtonClass = `inline-flex size-10 shrink-0 items-center justify-center text-foreground-muted hover:bg-white/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-gold ${stateClass}`;
/** One bordered strip of joined buttons, such as Form | JSON. */
export const segmentedGroupClass = "inline-flex overflow-hidden rounded-sm border border-white/20 divide-x divide-white/20";
/** A button that fills its part of a panel's edge, so neighbours share one line instead of floating apart. */
export const cellClass = `inline-flex min-h-12 items-center justify-center gap-2 px-3 whitespace-nowrap text-foreground hover:bg-gold/10 focus-visible:relative focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold disabled:hover:bg-transparent aria-pressed:bg-gold/15 aria-pressed:text-gold sm:px-5 ${labelClass} ${stateClass}`;
/** A cell of the console's top edge; on phones its icon stands above its name, so long names fit. */
export const actionCellClass = `${cellClass} max-sm:min-h-14 max-sm:flex-1 max-sm:flex-col max-sm:gap-1 max-sm:px-1 max-sm:text-xs max-sm:tracking-normal`;
export const filledCellClass = "!bg-gold !text-background hover:brightness-110";
export const inputClass = "min-h-10 w-full rounded-sm border border-white/20 bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-gold focus:ring-1 focus:ring-gold disabled:cursor-not-allowed disabled:opacity-50";
export const listClass = "divide-y divide-white/10 border-y border-white/10";
/** What stands where a list has nothing to show. */
export const emptyClass = "border-y border-white/10 py-4 text-sm text-foreground-muted";
/** An inline callout for something to act on. */
export const noticeClass = "border border-gold/30 bg-gold/[0.06] px-3 py-2 text-sm text-foreground";
