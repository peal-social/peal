import type { Html } from "effect/ui/html";
import type { Platform } from "peal-domain-social-accounts/Platform";
import { clientIcon, pealPixelMark, platformIcon } from "peal-ui/icons";
import { cn } from "#lib/cn";
import { BadgeDot } from "#ui/badge";

/** Renders the authentic true-color SVG logo for a Peal social platform from `peal-ui/icons`. */
export const PlatformLogo = <Msg>(
  h: Html.H<Msg>,
  platform: Platform,
  options: { readonly class?: string | undefined } = {},
) => platformIcon(h, platform, cn("size-3.5", options.class));

/** Renders a channel's authentic platform SVG logo, falling back to a color dot if unknown. */
export const ChannelMark = <Msg>(
  h: Html.H<Msg>,
  channel: { readonly platform: Platform | null; readonly color: string },
  options: { readonly class?: string | undefined } = {},
) =>
  channel.platform !== null
    ? PlatformLogo(h, channel.platform, { class: cn("size-3", options.class) })
    : BadgeDot(h, channel.color);

/** Renders the authentic true-color SVG logo for an AI agent or developer integration from `peal-ui/icons`. */
export const IntegrationLogo = <Msg>(
  h: Html.H<Msg>,
  id: string,
  options: { readonly class?: string | undefined } = {},
) => clientIcon(h, id, cn("size-3.5", options.class));

/**
 * Peal's 18×18 tiny-square pixelated SVG emblem from `peal-ui/icons`,
 * derived mathematically from Peal's official 6-triangle mark with staggered row entrance.
 */
export const PealPixelMark = <Msg>(
  h: Html.H<Msg>,
  options: { readonly class?: string | undefined } = {},
) =>
  pealPixelMark(h, {
    class: cn("size-12", options.class),
    rowClassName: "peal-greeting-row",
  });
