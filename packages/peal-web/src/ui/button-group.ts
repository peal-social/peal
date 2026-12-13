import type { Html } from "effect/ui/html";
import { cn } from "#lib/cn";

export type ButtonGroupOrientation = "horizontal" | "vertical";

export const ButtonGroup = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly orientation?: ButtonGroupOrientation | undefined;
    readonly label?: string | undefined;
    readonly class?: string | undefined;
  } = {},
) => {
  const orientation = options.orientation ?? "horizontal";
  return h.div
    .attrs({
      role: "group",
      "aria-label": options.label,
      "data-orientation": orientation,
    })
    .class(
      cn(
        "inline-flex w-fit items-stretch",
        orientation === "horizontal"
          ? "[&>*:not(:first-child)]:rounded-l-none [&>*:not(:first-child)]:border-l-0 [&>*:not(:last-child)]:rounded-r-none"
          : "flex-col [&>*:not(:first-child)]:rounded-t-none [&>*:not(:first-child)]:border-t-0 [&>*:not(:last-child)]:rounded-b-none",
        options.class,
      ),
    );
};

export const ButtonGroupSeparator = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly orientation?: ButtonGroupOrientation | undefined;
    readonly class?: string | undefined;
  } = {},
) => {
  const orientation = options.orientation ?? "vertical";
  return h.div
    .attrs({ role: "separator", "aria-orientation": orientation })
    .class(
      cn(
        "shrink-0 bg-hairline",
        orientation === "vertical" ? "my-1 w-[0.5px] self-stretch" : "mx-1 h-[0.5px] self-stretch",
        options.class,
      ),
    );
};
