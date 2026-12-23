import type { AdNetwork } from "@peal/shared/Ads";
import type { SocialPlatform } from "@peal/shared/Platforms";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { adNetworkMeta, socialPlatformMeta } from "../tokens/format.ts";
import { adNetworkGlyphs, socialPlatformGlyphs } from "../tokens/platform-glyphs.ts";

const renderGlyph = <M>(h: Html.H<M>, path: string, className: string) =>
  h.svg
    .class(className)
    .attrs({ "aria-hidden": "true", fill: "currentColor", viewBox: "0 0 24 24" })
    .children(h.path.attrs({ d: path }));

/** Monochrome mark of a social network. Decorative: pair it with a visible or accessible name. */
export const PealPlatformIcon = <M>(
  h: Html.H<M>,
  platform: SocialPlatform,
  className = "h-3.5 w-3.5 shrink-0",
) => renderGlyph(h, socialPlatformGlyphs[platform], className);

export interface PealPlatformAvatarOptions {
  readonly className?: string;
  readonly platform: SocialPlatform;
}

/** Round 32px tile that leads a row about one account on a social network. */
export const PealPlatformAvatar = <M>(h: Html.H<M>, options: PealPlatformAvatarOptions) =>
  h.span
    .attr("aria-hidden", "true")
    .class(
      cx(
        "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-700 dark:bg-obsidian-700 dark:text-obsidian-100",
        options.className,
      ),
    )
    .children(PealPlatformIcon(h, options.platform));

const chipClass =
  "inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-gray-600 dark:text-obsidian-200";

/** Mark and name of a social network, for rows and tables. */
export const PealPlatformLabel = <M>(
  h: Html.H<M>,
  options: { readonly key?: string; readonly platform: SocialPlatform },
) => {
  const root = options.key === undefined ? h.span : h.span.key(options.key);

  return root
    .class(chipClass)
    .children(
      PealPlatformIcon(h, options.platform, "h-3 w-3 shrink-0"),
      socialPlatformMeta[options.platform].label,
    );
};

/** Mark and name of an ad network, for campaigns, accounts, and proposals. */
export const PealAdNetworkLabel = <M>(
  h: Html.H<M>,
  options: { readonly key?: string; readonly network: AdNetwork },
) => {
  const root = options.key === undefined ? h.span : h.span.key(options.key);

  return root
    .class(chipClass)
    .children(
      renderGlyph(h, adNetworkGlyphs[options.network], "h-3 w-3 shrink-0"),
      adNetworkMeta[options.network].label,
    );
};
