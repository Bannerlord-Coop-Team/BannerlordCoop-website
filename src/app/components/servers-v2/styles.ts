export const buttonClass = "inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-white/15 bg-white/[0.03] px-3 py-2 text-sm font-medium text-foreground transition hover:border-gold/50 hover:bg-gold/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-40";
export const primaryButtonClass = `${buttonClass} !border-gold/50 !bg-gold/15 !text-gold`;
/** An action that replaces or removes data. */
export const dangerButtonClass = `${buttonClass} !border-red-400/40 !text-red-200 hover:!border-red-300/60 hover:!bg-red-500/10`;
/** The filled button that saves pinned, unsaved changes. */
export const saveButtonClass = `${buttonClass} !border-gold !bg-gold !font-semibold !text-background hover:brightness-110`;
/** A borderless square button for row actions that only need an icon. */
export const iconButtonClass = "inline-flex size-10 shrink-0 items-center justify-center rounded-md text-foreground-muted transition hover:bg-white/5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-40";
/** One bordered strip of joined buttons, such as Start | Stop | Restart. */
export const segmentedGroupClass = "inline-flex min-h-10 overflow-hidden rounded-md border border-white/15 bg-white/[0.03] divide-x divide-white/15";
export const segmentedButtonClass = "inline-flex min-h-10 items-center justify-center gap-1 px-2 py-2 text-xs font-medium text-foreground transition hover:bg-gold/10 focus-visible:relative focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent aria-pressed:bg-gold/15 aria-pressed:text-gold aria-pressed:shadow-[inset_0_-2px_0_var(--color-gold)] sm:gap-2 sm:px-3 sm:text-sm";
/** A button in a card's row of actions, smaller on phones so the row fits. */
export const toolbarButtonClass = "inline-flex min-h-10 whitespace-nowrap items-center justify-center gap-1 rounded-md border border-white/15 bg-white/[0.03] px-2 py-2 text-xs font-medium text-foreground transition hover:border-gold/50 hover:bg-gold/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:cursor-not-allowed disabled:opacity-40 sm:gap-2 sm:px-3 sm:text-sm";
export const inputClass = "min-h-10 w-full rounded-md border border-white/15 bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-gold focus:ring-1 focus:ring-gold disabled:cursor-not-allowed disabled:opacity-50";
export const listClass = "divide-y divide-white/10 rounded-md border border-white/10";
/** The placeholder shown where a list has nothing to show. */
export const emptyClass = "rounded-md border border-dashed border-white/10 px-4 py-6 text-center text-sm text-foreground-muted";
/** An inline callout for something to act on. */
export const noticeClass = "rounded-md border border-gold/30 bg-gold/[0.06] px-3 py-2 text-sm text-foreground";
