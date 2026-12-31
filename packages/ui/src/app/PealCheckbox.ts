import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { pealIcon, pealIcons } from "./PealIcon.ts";

const boxClass = (checked: boolean): string =>
  cx(
    "inline-flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[3px] transition-fg",
    checked
      ? "bg-ui-bg-interactive text-ui-fg-on-color shadow-borders-interactive-with-shadow"
      : "bg-ui-bg-base text-transparent shadow-borders-base",
  );

/** The drawn box alone, inside a row that is itself the checkbox. */
export const pealCheckMark = <M>(h: Html.H<M>, options: { readonly checked: boolean }) =>
  h.span
    .attrs({ "aria-hidden": "true" })
    .class(boxClass(options.checked))
    .children(pealIcon(h, pealIcons.check, "h-3 w-3"));

interface PealCheckboxOptions<M> {
  readonly ariaLabel: string;
  readonly checked: boolean;
  readonly id: string;
  readonly onToggle?: M;
}

/** A checkbox beside its own label, which points to it with `for`. */
export const pealCheckbox = <M>(h: Html.H<M>, options: PealCheckboxOptions<M>) => {
  const box = h.button
    .attrs({
      "aria-checked": options.checked ? "true" : "false",
      "aria-label": options.ariaLabel,
      "data-slot": "checkbox",
      id: options.id,
      role: "checkbox",
      type: "button",
    })
    .class(
      cx(
        boxClass(options.checked),
        "mt-0.5 cursor-pointer focus-visible:shadow-borders-interactive-with-focus focus-visible:outline-none",
      ),
    );

  return (options.onToggle === undefined ? box : box.on("click", options.onToggle)).children(
    pealIcon(h, pealIcons.check, "h-3 w-3"),
  );
};
