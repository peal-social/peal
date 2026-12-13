import type { Html } from "effect/ui/html";
import { Star } from "lucide";
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";

const ratingSizes = {
  sm: "size-3.5",
  md: "size-4",
  lg: "size-5",
} as const;

export type RatingSize = keyof typeof ratingSizes;

export const Rating = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly value: number;
    readonly max?: number | undefined;
    readonly size?: RatingSize | undefined;
    readonly readOnly?: boolean | undefined;
    readonly disabled?: boolean | undefined;
    readonly label?: string | undefined;
    readonly onChange?: ((value: number) => Msg) | undefined;
    readonly class?: string | undefined;
  },
) => {
  const max = Math.max(1, Math.round(options.max ?? 5));
  const value = Math.max(0, Math.min(max, options.value));
  const starSize = ratingSizes[options.size ?? "md"];
  const readOnly = options.readOnly === true || options.onChange === undefined;
  const indices = Array.from({ length: max }, (_, idx) => idx + 1);

  if (readOnly) {
    return h.div
      .attrs({
        role: "img",
        "aria-label": options.label ?? `${String(value)} out of ${String(max)}`,
      })
      .class(cn("inline-flex items-center gap-0.5", options.class))
      .children(
        ...indices.map((star) =>
          h.span
            .key(`star-${String(star)}`)
            .attr("aria-hidden", "true")
            .class(
              cn(
                "inline-flex",
                star <= value ? "text-warning [&_svg]:fill-current" : "text-ink-quaternary",
              ),
            )
            .children(icon(h, Star, { class: starSize })),
        ),
      );
  }

  return h.div
    .attrs({
      role: "radiogroup",
      "aria-label": options.label ?? "Rating",
      "aria-disabled": options.disabled === true ? "true" : undefined,
    })
    .class(
      cn(
        "inline-flex items-center gap-0.5",
        options.disabled === true && "opacity-50",
        options.class,
      ),
    )
    .children(
      ...indices.map((star) => {
        const checked = Math.round(value) === star;
        const filled = star <= value;
        const onChange = options.onChange;
        return h.button
          .key(`star-${String(star)}`)
          .attrs({
            type: "button",
            role: "radio",
            "aria-checked": checked ? "true" : "false",
            "aria-label": `${String(star)} of ${String(max)}`,
            disabled: options.disabled === true ? "" : undefined,
          })
          .class(
            cn(
              "peal-motion-interactive inline-flex cursor-pointer items-center justify-center rounded-kbd p-0.5 " +
                "hover:scale-110 disabled:cursor-not-allowed",
              filled
                ? "text-warning [&_svg]:fill-current"
                : "text-ink-quaternary hover:text-warning",
            ),
          )
          .on("click", () =>
            options.disabled === true || onChange === undefined ? undefined : onChange(star),
          )
          .on(
            "keydown",
            (event) => {
              if (options.disabled === true || onChange === undefined) return undefined;
              if (event.key === "ArrowRight" || event.key === "ArrowUp") {
                return onChange(Math.min(max, (value || 0) + 1));
              }
              if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
                return onChange(Math.max(1, (value || 1) - 1));
              }
              return undefined;
            },
            { preventDefault: true },
          )
          .children(icon(h, Star, { class: starSize }));
      }),
    );
};
