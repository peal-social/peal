import type { Html } from "effect/ui/html";
import { Check } from "lucide";
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";

export type StepStatus = "completed" | "active" | "upcoming";

export interface StepItem {
  readonly id: string;
  readonly label: string;
  readonly description?: string | undefined;
}

export const Stepper = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly steps: ReadonlyArray<StepItem>;
    readonly activeIndex: number;
    readonly orientation?: "horizontal" | "vertical" | undefined;
    readonly label?: string | undefined;
    readonly onSelect?: ((index: number) => Msg) | undefined;
    readonly class?: string | undefined;
  },
) => {
  const orientation = options.orientation ?? "horizontal";
  const isVertical = orientation === "vertical";
  const interactive = options.onSelect !== undefined;
  const label = options.label ?? "Progress";

  const list = h.ol
    .class(
      cn("m-0 flex list-none p-0", isVertical ? "flex-col gap-0" : "flex-row items-start gap-2"),
    )
    .children(
      ...options.steps.map((step, index) => {
        const status: StepStatus =
          index < options.activeIndex
            ? "completed"
            : index === options.activeIndex
              ? "active"
              : "upcoming";
        const isLast = index === options.steps.length - 1;
        const indicator = h.span
          .attr("aria-hidden", "true")
          .class(
            cn(
              "inline-flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-medium tabular-nums " +
                "transition-[background-color,border-color,color] duration-[var(--peal-duration-fast)]",
              status === "completed" && "border-brand bg-brand text-brand-foreground",
              status === "active" && "border-brand bg-brand-soft text-brand-soft-foreground",
              status === "upcoming" && "border-control bg-canvas text-ink-tertiary",
            ),
          )
          .children(
            status === "completed"
              ? icon(h, Check, { class: "size-3", strokeWidth: 2.5 })
              : String(index + 1),
          );

        const body = h.div
          .class("flex min-w-0 flex-col gap-0.5 text-left")
          .children(
            h.span
              .class(
                cn(
                  "text-xs leading-snug font-medium",
                  status === "upcoming" ? "text-ink-tertiary" : "text-ink-primary",
                ),
              )
              .children(step.label),
            step.description === undefined
              ? undefined
              : h.span
                  .class("text-[11px] leading-snug text-ink-tertiary")
                  .children(step.description),
          );

        const content =
          options.onSelect === undefined
            ? h.div.class("flex items-start gap-2").children(indicator, body)
            : h.button
                .attrs({
                  type: "button",
                  "aria-current": status === "active" ? "step" : undefined,
                })
                .class(
                  "peal-motion-interactive flex cursor-pointer items-start gap-2 rounded-control " +
                    "p-0.5 text-left hover:opacity-90",
                )
                .on("click", options.onSelect(index))
                .children(indicator, body);

        return h.li
          .key(step.id)
          .attrs({
            "aria-current": !interactive && status === "active" ? "step" : undefined,
            "data-status": status,
          })
          .class(
            cn(
              "relative flex",
              isVertical ? "flex-col pb-4 last:pb-0" : "min-w-0 flex-1 items-center gap-2",
            ),
          )
          .children(
            content,
            isLast
              ? undefined
              : h.span
                  .attr("aria-hidden", "true")
                  .class(
                    cn(
                      "shrink-0 transition-[background-color] duration-[var(--peal-duration-fast)]",
                      status === "completed" ? "bg-brand/60" : "bg-hairline",
                      isVertical
                        ? interactive
                          ? "mt-1 ml-[12px] h-4 w-[0.5px]"
                          : "mt-1 ml-[10px] h-4 w-[0.5px]"
                        : interactive
                          ? "mt-3 h-[0.5px] min-w-4 flex-1 self-start"
                          : "mt-2.5 h-[0.5px] min-w-4 flex-1 self-start",
                    ),
                  ),
          );
      }),
    );

  return interactive
    ? h.nav.attr("aria-label", label).class(cn(options.class)).children(list)
    : h.div.attrs({ role: "region", "aria-label": label }).class(cn(options.class)).children(list);
};
