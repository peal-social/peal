/**
 * Shared Peal surface, overlay, field, and motion class tokens used across
 * `#ui/*` primitives to keep visual rhythm and transitions single-sourced.
 */

export const overlayPositionerClass =
  "z-50 m-0 overflow-visible border-0 bg-transparent p-0 outline-none";

export const overlayPopupClass =
  "origin-[var(--transform-origin)] rounded-canvas border-[0.5px] border-overlay " +
  "bg-surface-overlay text-[13px] text-ink-primary shadow-popover outline-none " +
  "transition-[opacity,translate,scale] duration-[var(--peal-duration-normal)] ease-[var(--peal-ease-out)] " +
  "data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 " +
  "data-[side=bottom]:data-[starting-style]:-translate-y-1 data-[side=top]:data-[starting-style]:translate-y-1 " +
  "data-[side=right]:data-[starting-style]:-translate-x-1 data-[side=left]:data-[starting-style]:translate-x-1 " +
  "data-[ending-style]:scale-[0.97] data-[ending-style]:opacity-0 data-[ending-style]:duration-[var(--peal-duration-fast)] " +
  "data-[instant]:transition-none";

export const dialogBackdropClass =
  "fixed inset-0 z-50 bg-black/35 dark:bg-black/55 " +
  "transition-opacity duration-[var(--peal-duration-normal)] ease-[var(--peal-ease-out)] " +
  "data-[starting-style]:opacity-0 data-[ending-style]:opacity-0 data-[ending-style]:duration-[var(--peal-duration-fast)]";

export const dialogViewportClass =
  "fixed inset-0 z-50 flex justify-center overflow-y-auto p-3 outline-none";

export const dialogPopupClass =
  "relative flex flex-col rounded-canvas border-[0.5px] border-overlay " +
  "bg-surface-overlay text-[13px] text-ink-primary outline-none " +
  "transition-[opacity,translate,scale] duration-[var(--peal-duration-normal)] ease-[var(--peal-ease-out)] " +
  "data-[starting-style]:translate-y-1 data-[starting-style]:scale-[0.97] data-[starting-style]:opacity-0 " +
  "data-[ending-style]:translate-y-1 data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 " +
  "data-[ending-style]:duration-[var(--peal-duration-fast)]";

export const fieldControlClass =
  "w-full min-w-0 rounded-control border-[0.5px] border-border-input bg-surface-input px-2.5 " +
  "text-[13px] text-ink-primary placeholder:text-ink-tertiary shadow-canvas " +
  "transition-[border-color,background-color] duration-[var(--peal-duration-fast)] " +
  "hover:border-overlay " +
  "focus-visible:border-brand focus-visible:outline-[1.5px] focus-visible:outline-solid " +
  "focus-visible:outline-offset-0 focus-visible:outline-[var(--peal-focus-ring)] " +
  "data-[invalid]:border-danger aria-[invalid=true]:border-danger " +
  "disabled:cursor-not-allowed disabled:opacity-50 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50";

export const optionItemClass =
  "flex h-7 shrink-0 cursor-default items-center justify-between gap-2 rounded-control px-2 " +
  "text-xs text-ink-secondary outline-none select-none " +
  "data-[highlighted]:bg-surface-overlay-control data-[highlighted]:text-ink-primary " +
  "data-[selected]:font-medium data-[selected]:text-ink-primary " +
  "data-[disabled]:pointer-events-none data-[disabled]:opacity-45";

export const cardSurfaceClass =
  "rounded-canvas border-[0.5px] border-hairline bg-canvas text-[13px] text-ink-primary shadow-canvas";

export const collapsiblePanelClass =
  "h-[var(--collapsible-panel-height)] overflow-hidden " +
  "transition-[height,opacity] duration-[var(--peal-duration-layout)] ease-[var(--peal-ease-layout)] " +
  "data-[starting-style]:h-0 data-[starting-style]:opacity-0 " +
  "data-[ending-style]:h-0 data-[ending-style]:opacity-0";

export interface DefinedHtmlAttrs {
  [key: string]: string;
}

/**
 * Strips `undefined` attribute entries before `.attrs(...)` so pre-existing
 * attributes on caller-supplied `element` builders (such as `aria-invalid` or
 * `name` from `FieldControl`/`FieldMember`) are never deleted.
 */
export const definedAttrs = (
  entries: Readonly<Record<string, string | undefined>>,
): DefinedHtmlAttrs => {
  const out: DefinedHtmlAttrs = {};
  for (const [key, value] of Object.entries(entries)) {
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
};
