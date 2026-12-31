import type { AdNetwork } from "@peal/shared/Ads";
import type { SocialPlatform } from "@peal/shared/Platforms";
import type { Html } from "effect/ui/html";
import type { BrandLogoId } from "../icons/index.ts";
import { cx } from "../tokens/cx.ts";
import { adNetworkMeta, socialPlatformMeta } from "../tokens/format.ts";
import { pealBrandLogo } from "./PealBrandLogo.ts";

const adNetworkLogos: Readonly<Record<AdNetwork, BrandLogoId>> = {
  google: "google-ads",
  meta: "meta",
  tiktok: "tiktok",
  x: "x",
};

/** Monochrome mark of a social network. Decorative: pair it with a visible or accessible name. */
export const pealPlatformIcon = <M>(
  h: Html.H<M>,
  platform: SocialPlatform,
  className = "h-3.5 w-3.5 shrink-0",
) => pealBrandLogo(h, { className, logo: platform });

export interface PealPlatformAvatarOptions {
  readonly className?: string;
  readonly platform: SocialPlatform;
}

/** Framed 28px avatar tile that leads a row about one account on a social network. */
export const pealPlatformAvatar = <M>(h: Html.H<M>, options: PealPlatformAvatarOptions) =>
  h.span
    .attr("aria-hidden", "true")
    .class(
      cx(
        "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-ui-bg-base text-ui-fg-subtle shadow-borders-base",
        options.className,
      ),
    )
    .children(pealPlatformIcon(h, options.platform));

const chipClass =
  "inline-flex items-center gap-1.5 whitespace-nowrap txt-compact-small text-ui-fg-subtle";

/** Mark and name of a social network, for rows and tables. */
export const pealPlatformLabel = <M>(
  h: Html.H<M>,
  options: { readonly key?: string; readonly platform: SocialPlatform },
) => {
  const root = options.key === undefined ? h.span : h.span.key(options.key);

  return root
    .class(chipClass)
    .children(pealPlatformIcon(h, options.platform), socialPlatformMeta[options.platform].label);
};

/** Mark and name of an ad network, for campaigns, accounts, and proposals. */
export const pealAdNetworkLabel = <M>(
  h: Html.H<M>,
  options: { readonly key?: string; readonly network: AdNetwork },
) => {
  const root = options.key === undefined ? h.span : h.span.key(options.key);

  return root.class(chipClass).children(
    pealBrandLogo(h, {
      className: "h-3.5 w-3.5 shrink-0",
      logo: adNetworkLogos[options.network],
    }),
    adNetworkMeta[options.network].label,
  );
};
