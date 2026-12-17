import type { Html } from "effect/ui/html";

/** Non-focusable click-outside backdrop shared across anchored popovers and menus. */
export const renderDismissBackdrop = <M>(h: Html.H<M>, onClose: M, zClass = "z-30") =>
  h.div
    .attrs({ "aria-hidden": "true" })
    .class(`fixed inset-0 ${zClass} bg-transparent`)
    .on("click", onClose);

/** Wrapper `<div>` that listens for Escape while a popover/menu is open. */
export const popoverWrapper = <M>(
  h: Html.H<M>,
  className: string,
  open: boolean,
  onEscape: () => M | undefined,
) => {
  const root = h.div.class(className);

  if (!open) {
    return root;
  }

  return root.on("keydown", ({ key }) => (key === "Escape" ? onEscape() : undefined), {
    preventDefault: true,
  });
};
