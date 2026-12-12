import type { Html } from "effect/ui/html";
import { Avatar as KitAvatar } from "effect/ui/kit";
import { cn } from "#lib/cn";

const sizes = {
  xs: "size-[18px] text-[9px]",
  sm: "size-6 text-[10px]",
  md: "size-7 text-[11px]",
  lg: "size-9 text-xs",
} as const;

export type AvatarSize = keyof typeof sizes;

/** Extracts up to 2 uppercase initials from a display name or email. */
export const initialsOf = (name: string): string => {
  const cleaned = name.trim();
  if (cleaned === "") {
    return "?";
  }
  const parts = cleaned.split(/[\s@._-]+/u).filter((p) => p !== "");
  if (parts.length >= 2) {
    const first = parts[0]?.[0] ?? "";
    const second = parts[1]?.[0] ?? "";
    return (first + second).toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
};

/**
 * Circular avatar wrapping `effect/ui/kit` `Avatar` with deterministic initials
 * fallback. Pass a stable `key` when rendered inside a list.
 */
export const Avatar = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly name: string;
    readonly src?: string | undefined;
    readonly size?: AvatarSize | undefined;
    readonly class?: string | undefined;
  },
) =>
  KitAvatar(h, {
    key: options.key,
    props: options.src === undefined ? {} : { src: options.src },
    view: (avatar) =>
      avatar
        .root(
          h.span.class(
            cn(
              "relative inline-flex shrink-0 items-center justify-center overflow-hidden " +
                "rounded-full bg-surface-active font-medium text-ink-secondary select-none",
              sizes[options.size ?? "xs"],
              options.class,
            ),
          ),
        )
        .children(
          avatar.image(h.img.class("size-full object-cover").attr("alt", options.name)),
          avatar
            .fallback(
              h.span
                .attrs({ role: "img", "aria-label": options.name })
                .class("flex size-full items-center justify-center leading-none"),
            )
            ?.children(initialsOf(options.name)),
        ),
  });
