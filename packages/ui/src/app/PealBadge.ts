import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";

export type PealBadgeTone = "neutral" | "blue" | "lavender" | "yellow" | "success" | "danger";

const toneClasses: Readonly<Record<PealBadgeTone, string>> = {
  blue: "bg-ui-tag-blue-bg text-ui-tag-blue-text border-ui-tag-blue-border",
  danger: "bg-ui-tag-red-bg text-ui-tag-red-text border-ui-tag-red-border",
  lavender: "bg-ui-tag-purple-bg text-ui-tag-purple-text border-ui-tag-purple-border",
  neutral: "bg-ui-tag-neutral-bg text-ui-tag-neutral-text border-ui-tag-neutral-border",
  success: "bg-ui-tag-green-bg text-ui-tag-green-text border-ui-tag-green-border",
  yellow: "bg-ui-tag-orange-bg text-ui-tag-orange-text border-ui-tag-orange-border",
};

const dotToneClasses: Readonly<Record<PealBadgeTone, string>> = {
  blue: "bg-ui-tag-blue-icon",
  danger: "bg-ui-tag-red-icon",
  lavender: "bg-ui-tag-purple-icon",
  neutral: "bg-ui-tag-neutral-icon",
  success: "bg-ui-tag-green-icon",
  yellow: "bg-ui-tag-orange-icon",
};

export interface PealBadgeOptions {
  readonly className?: string;
  readonly dot?: boolean | undefined;
  readonly key?: string;
  readonly label: string;
  readonly tone?: PealBadgeTone;
}

/** Small state chip (`Badge` or dot-led `StatusBadge`). Leave it out when the state is normal. */
export const pealBadge = <M>(h: Html.H<M>, options: PealBadgeOptions) => {
  const tone = options.tone ?? "neutral";
  const isDot = options.dot === true;
  const span = h.span.class(
    cx(
      "box-border inline-flex h-5 w-fit items-center gap-x-1 rounded-md border txt-compact-xsmall-plus whitespace-nowrap tabular-nums",
      isDot
        ? "bg-ui-bg-subtle border-ui-border-base text-ui-fg-subtle pr-1.5 pl-1"
        : cx("px-1.5", toneClasses[tone]),
      options.className,
    ),
  );

  return (options.key !== undefined ? span.key(options.key) : span).children(
    isDot &&
      h.span
        .attr("aria-hidden", "true")
        .class(cx("size-2 shrink-0 rounded-xs", dotToneClasses[tone])),
    options.label,
  );
};
