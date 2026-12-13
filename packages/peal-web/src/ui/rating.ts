import type { Html } from "effect/ui/html";
import { RadioGroup as KitRadioGroup } from "effect/ui/kit";
import { Star } from "lucide";
import { cn } from "#lib/cn";
import { icon } from "#lib/icons";

const ratingSizes = {
  sm: "size-3.5",
  md: "size-4",
  lg: "size-5",
} as const;

export type RatingSize = keyof typeof ratingSizes;

/**
 * Accessible star rating primitive.
 * - Read-only mode renders a compact `role="img"` display.
 * - Interactive mode wraps `effect/ui/kit` `RadioGroup` for full WAI-ARIA
 *   roving `tabindex`, DOM focus transfer on arrow keys, RTL reversal, and
 *   optional form `name` submission.
 */
export const Rating = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key?: string | undefined;
    readonly value: number;
    readonly max?: number | undefined;
    readonly size?: RatingSize | undefined;
    readonly readOnly?: boolean | undefined;
    readonly disabled?: boolean | undefined;
    readonly name?: string | undefined;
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
                star <= value ? "text-warning [&_svg]:fill-current" : "text-control",
              ),
            )
            .children(icon(h, Star, { class: starSize })),
        ),
      );
  }

  const onChange = options.onChange;
  const selectedValue = Math.round(value) > 0 ? String(Math.round(value)) : null;

  return KitRadioGroup(h, {
    key: options.key ?? "rating",
    props: {
      value: selectedValue,
      items: indices.map((star) => ({ value: String(star) })),
      disabled: options.disabled,
      name: options.name,
    },
    onEmit: {
      Picked: ({ value: picked }) => onChange?.(Number(picked)),
    },
    view: (group) =>
      group
        .root(
          h.div
            .attr("aria-label", options.label ?? "Rating")
            .class(
              cn("inline-flex items-center gap-0.5 data-[disabled]:opacity-50", options.class),
            ),
        )
        .children(
          ...indices.map((star) => {
            const filled = star <= value;
            return group
              .radio({
                value: String(star),
                element: h.button
                  .key(`star-${String(star)}`)
                  .attr("aria-label", `${String(star)} of ${String(max)}`)
                  .class(
                    cn(
                      "peal-motion-interactive inline-flex cursor-pointer items-center justify-center rounded-kbd p-0.5 " +
                        "hover:scale-110 data-[disabled]:cursor-not-allowed",
                      filled
                        ? "text-warning [&_svg]:fill-current"
                        : "text-control hover:text-warning",
                    ),
                  ),
              })
              .children(icon(h, Star, { class: starSize }));
          }),
        ),
  });
};
