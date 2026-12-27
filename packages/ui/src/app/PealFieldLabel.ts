import type { Html } from "effect/ui/html";

/** Label shared by every form field. A hidden one stays available to screen readers. */
export const pealFieldLabel = <M>(
  h: Html.H<M>,
  field: { readonly hideLabel?: boolean; readonly id: string; readonly label: string },
) =>
  h.label
    .attr("for", field.id)
    .class(field.hideLabel === true ? "sr-only" : "block text-sm text-gray-950 dark:text-white")
    .children(field.label);
