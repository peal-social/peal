import { PealButton, PealCallout } from "@peal/ui/app";
import type { Html } from "effect/ui/html";

interface AnalyticsConsentBannerOptions<M> {
  readonly onAccept: M;
  readonly onDecline: M;
  readonly showCookiePolicyLink: boolean;
}

/**
 * In-flow PostHog opt-in banner shown to signed-in users whose choice is still undecided.
 * Uses equal-prominence Decline / Accept controls and never blocks page interaction.
 */
export const AnalyticsConsentBanner = <M>(
  h: Html.H<M>,
  options: AnalyticsConsentBannerOptions<M>,
) =>
  h.section.attr("aria-label", "Analytics consent").children(
    PealCallout(h, {
      action: [
        options.showCookiePolicyLink &&
          h.a
            .attrs({
              "aria-describedby": "analytics-consent-cookie-new-tab",
              href: "https://peal.social/legal/cookie-policy",
              rel: "noopener noreferrer",
              target: "_blank",
            })
            .class(
              "inline-flex h-8 items-center rounded-full px-2.5 text-xs font-medium text-gray-600 underline-offset-4 hover:text-gray-950 hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring dark:text-obsidian-300 dark:hover:text-white",
            )
            .children("Cookie Policy"),
        options.showCookiePolicyLink &&
          h.span
            .attr("id", "analytics-consent-cookie-new-tab")
            .class("sr-only")
            .children(" (opens in new tab)"),
        PealButton(h, {
          children: ["Decline"],
          onPress: options.onDecline,
          size: "sm",
          variant: "secondary",
        }),
        PealButton(h, {
          children: ["Accept"],
          onPress: options.onAccept,
          size: "sm",
          variant: "secondary",
        }),
      ],
      body: "With your permission, Peal uses PostHog to record the pages you open, your clicks, errors and your screen, linked to your account. In screen recordings, all text and everything you type is masked, and images and videos are left out. We use this to fix problems and improve the app. Nothing is recorded unless you accept. You can change this in Account settings.",
      className: "flex-col items-stretch md:flex-row md:items-center",
      key: "analytics-consent-banner",
      role: "note",
      title: "Can Peal record how you use the app?",
      tone: "info",
    }),
  );
