import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

/**
 * The shade behind `pealModal` and `pealCommandPalette`. It stays on the page, so it can fade out
 * after they close: a dialog leaves at once, because its form is emptied in the same step. The
 * dialog's own backdrop is clear and takes the presses.
 */
export const pealScrim = <M>(h: Html.H<M>, options: { readonly open: boolean }) =>
  h.div
    .key("peal-scrim")
    .attrs({ "aria-hidden": "true", "data-slot": "scrim" })
    .class(
      cx(
        "pointer-events-none fixed inset-0 z-40 bg-ui-bg-overlay transition-opacity duration-200 motion-reduce:transition-none",
        options.open ? "opacity-100" : "opacity-0",
      ),
    );
