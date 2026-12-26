import type { AdNetwork } from "@peal/shared/Ads";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import {
  adNetworkMeta,
  PealBadge,
  PealBrandLogo,
  PealButton,
  PealCallout,
  PealCard,
  PealMarkSvg,
  PealPlatformAvatar,
  socialPlatformMeta,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type { LinkedInLoginKind, OAuthProvidersStatus } from "../../api/PealBackendClient.ts";
import { isTikTokAdsConfigured } from "../../api/PealBackendClient.ts";

interface ClientConnectViewOptions<M> {
  readonly allowedAdNetworks?: readonly AdNetwork[];
  readonly allowedPlatforms?: readonly SocialPlatform[];
  readonly connectedAdNetworks?: readonly AdNetwork[];
  readonly connectedPlatforms: readonly SocialPlatform[];
  readonly error?: string | null;
  readonly loading?: boolean;
  readonly oauthProviders?: OAuthProvidersStatus | null;
  readonly onConnectAdNetwork?: (network: AdNetwork) => M;
  readonly onConnectPlatform: (platform: SocialPlatform, loginKind?: LinkedInLoginKind) => M;
  readonly showCloudLegalLinks?: boolean;
  readonly token: string;
  readonly workspaceName: string;
}

interface ClientConnectPlatformOption {
  readonly configured: boolean;
  readonly description: string;
  readonly key: string;
  readonly loginKind?: LinkedInLoginKind;
  readonly platform: SocialPlatform;
  readonly title: string;
}

const adNetworkLogoId = {
  google: "google-ads",
  meta: "meta",
  tiktok: "tiktok",
  x: "x",
} as const;

const buildPlatformOptions = (
  platforms: readonly SocialPlatform[],
  oauthProviders: OAuthProvidersStatus | null | undefined,
): readonly ClientConnectPlatformOption[] => {
  const providers = oauthProviders?.social;
  const result: ClientConnectPlatformOption[] = [];

  for (const platform of platforms) {
    if (platform === "linkedin") {
      const linkedinInfo = providers?.linkedin;
      const profileConfigured =
        linkedinInfo !== undefined
          ? (linkedinInfo.profileConfigured ?? linkedinInfo.configured)
          : true;
      const pagesConfigured =
        linkedinInfo !== undefined
          ? (linkedinInfo.pagesConfigured ?? linkedinInfo.configured)
          : true;

      result.push(
        {
          configured: profileConfigured,
          description: profileConfigured ? "Personal profile · OAuth" : "Unavailable right now",
          key: "connect-linkedin-profile",
          loginKind: "linkedinProfile",
          platform: "linkedin",
          title: "LinkedIn Profile",
        },
        {
          configured: pagesConfigured,
          description: pagesConfigured ? "Organization page · OAuth" : "Unavailable right now",
          key: "connect-linkedin-page",
          loginKind: "linkedinPage",
          platform: "linkedin",
          title: "LinkedIn Company Page",
        },
      );
    } else {
      const providerInfo = providers?.[platform];
      const configured = providerInfo !== undefined ? providerInfo.configured : true;
      result.push({
        configured,
        description: configured ? "Not connected" : "Unavailable right now",
        key: `connect-${platform}`,
        platform,
        title: socialPlatformMeta[platform].label,
      });
    }
  }

  return result;
};

/** Zero-password `/connect/:token` client OAuth view for social accounts & ad networks. */
export const ClientConnectView = <M>(h: Html.H<M>, options: ClientConnectViewOptions<M>) => {
  const platforms = options.allowedPlatforms ?? allSocialPlatforms;
  const platformOptions = buildPlatformOptions(platforms, options.oauthProviders);
  const adNetworks = (options.allowedAdNetworks ?? []).filter(
    (network) => network !== "tiktok" || isTikTokAdsConfigured(options.oauthProviders),
  );
  const connectedAds = options.connectedAdNetworks ?? [];
  const isLoading = options.loading === true;
  const hasError = options.error !== undefined && options.error !== null;

  return h.main
    .class("min-h-dvh bg-gray-100 px-4 py-8 dark:bg-obsidian-950 dark:text-white")
    .children(
      h.div.class("mx-auto max-w-2xl space-y-5").children(
        h.header
          .class(
            "flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white px-5 py-4 shadow-xs dark:border-obsidian-700 dark:bg-obsidian-900 dark:shadow-none",
          )
          .children(
            h.div
              .class("flex items-center gap-2.5")
              .children(
                PealMarkSvg(h, { idPrefix: "connect-header", size: 26 }),
                h.div.children(
                  h.h1
                    .class("text-sm font-medium tracking-[-0.01em] text-gray-950 dark:text-white")
                    .children(`Connect accounts · ${options.workspaceName}`),
                  h.p
                    .class("text-xs text-gray-500 dark:text-obsidian-400")
                    .children("Choose the accounts this workspace may post to."),
                ),
              ),
            PealBadge(h, {
              label: "OAuth 2.0",
              tone: "neutral",
            }),
          ),
        isLoading &&
          PealCard(h, {
            children: [
              h.p
                .class("text-xs text-muted-foreground")
                .children("Validating client connect link…"),
            ],
            title: "Loading connect link",
          }),
        !isLoading &&
          hasError &&
          PealCallout(h, {
            body: options.error,
            title: "Connect link unavailable",
            tone: "danger",
          }),
        !isLoading &&
          !hasError &&
          h.div.class("space-y-5").children(
            PealCallout(h, {
              body: "Authorize via official OAuth. No passwords shared. Revoke anytime.",
              title: "Client connect link",
              tone: "info",
            }),
            platformOptions.length > 0 &&
              h.div.class("grid grid-cols-1 gap-3 sm:grid-cols-2").children(
                platformOptions.map((option) => {
                  const connected =
                    option.configured && options.connectedPlatforms.includes(option.platform);
                  let badgeLabel = "Ready";
                  let badgeTone: "success" | "neutral" = "neutral";
                  if (!option.configured) {
                    badgeLabel = "Unavailable";
                  } else if (connected) {
                    badgeLabel = "Connected";
                    badgeTone = "success";
                  }

                  let connectButtonLabel = "Connect";
                  if (connected) {
                    connectButtonLabel = "Reconnect";
                  } else if (option.platform === "tiktok") {
                    connectButtonLabel = "Continue with TikTok";
                  }

                  return PealCard(h, {
                    children: [
                      h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                        h.div
                          .class("flex min-w-0 items-center gap-2.5")
                          .children(
                            PealPlatformAvatar(h, { platform: option.platform }),
                            h.h2
                              .class(
                                "truncate text-[15px] font-medium text-gray-950 dark:text-white",
                              )
                              .children(option.title),
                          ),
                        PealBadge(h, {
                          label: badgeLabel,
                          tone: badgeTone,
                        }),
                      ),
                      h.div
                        .class("mt-4 flex flex-wrap items-center justify-between gap-2")
                        .children(
                          h.span
                            .class("min-w-0 text-xs text-gray-500 dark:text-obsidian-400")
                            .children(connected ? "Connected" : option.description),
                          PealButton(h, {
                            children: [connectButtonLabel],
                            disabled: !option.configured,
                            onPress: options.onConnectPlatform(option.platform, option.loginKind),
                            size: "sm",
                            variant: connected ? "secondary" : "primary",
                          }),
                        ),
                    ],
                    key: option.key,
                  });
                }),
              ),
            adNetworks.length > 0 &&
              options.onConnectAdNetwork !== undefined &&
              (() => {
                const onConnectAd = options.onConnectAdNetwork;

                return h.div.class("grid grid-cols-1 gap-3 sm:grid-cols-2").children(
                  adNetworks.map((network) => {
                    const connected = connectedAds.includes(network);

                    return PealCard(h, {
                      children: [
                        h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                          h.div.class("flex min-w-0 items-center gap-2.5").children(
                            h.span
                              .attr("aria-hidden", "true")
                              .class(
                                "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-100 text-gray-700 dark:bg-obsidian-700 dark:text-obsidian-100",
                              )
                              .children(
                                PealBrandLogo(h, {
                                  className: "h-3.5 w-3.5",
                                  logo: adNetworkLogoId[network],
                                }),
                              ),
                            h.h2
                              .class(
                                "truncate text-[15px] font-medium text-gray-950 dark:text-white",
                              )
                              .children(adNetworkMeta[network].label),
                          ),
                          PealBadge(h, {
                            label: connected ? "Connected" : "Read-only",
                            tone: connected ? "success" : "neutral",
                          }),
                        ),
                        h.div
                          .class("mt-4 flex flex-wrap items-center justify-between gap-2")
                          .children(
                            h.span
                              .class("min-w-0 text-xs text-gray-500 dark:text-obsidian-400")
                              .children(
                                "Connects in read-only mode (0 spend caps in account currency)",
                              ),
                            PealButton(h, {
                              children: [connected ? "Reconnect" : "Connect"],
                              onPress: onConnectAd(network),
                              size: "sm",
                              variant: connected ? "secondary" : "primary",
                            }),
                          ),
                      ],
                      key: `connect-ad-${network}`,
                    });
                  }),
                );
              })(),
            h.footer
              .class(
                "space-y-1.5 rounded-xl border border-gray-200/80 bg-white/80 px-4 py-3 text-[11px] leading-relaxed text-gray-500 dark:border-obsidian-800 dark:bg-obsidian-900/70 dark:text-obsidian-400",
              )
              .children(
                options.showCloudLegalLinks === true &&
                  h.p.children(
                    "By connecting an account you agree to Peal's ",
                    h.a
                      .attrs({
                        href: "https://peal.social/legal/terms-of-service",
                        rel: "noopener noreferrer",
                        target: "_blank",
                      })
                      .class("underline hover:text-gray-900 dark:hover:text-white")
                      .children("Terms of Service"),
                    ", ",
                    h.a
                      .attrs({
                        href: "https://peal.social/legal/privacy-policy",
                        rel: "noopener noreferrer",
                        target: "_blank",
                      })
                      .class("underline hover:text-gray-900 dark:hover:text-white")
                      .children("Privacy Policy"),
                    ", and ",
                    h.a
                      .attrs({
                        href: "https://peal.social/legal/data-deletion",
                        rel: "noopener noreferrer",
                        target: "_blank",
                      })
                      .class("underline hover:text-gray-900 dark:hover:text-white")
                      .children("User Data Deletion"),
                    " instructions.",
                  ),
                h.p.children(
                  options.showCloudLegalLinks === true
                    ? "YouTube and Google Ads connections are also governed by the "
                    : "YouTube and Google Ads connections are governed by the ",
                  h.a
                    .attrs({
                      href: "https://www.youtube.com/t/terms",
                      rel: "noopener noreferrer",
                      target: "_blank",
                    })
                    .class("underline hover:text-gray-900 dark:hover:text-white")
                    .children("YouTube Terms of Service"),
                  " and ",
                  h.a
                    .attrs({
                      href: "https://policies.google.com/privacy",
                      rel: "noopener noreferrer",
                      target: "_blank",
                    })
                    .class("underline hover:text-gray-900 dark:hover:text-white")
                    .children("Google Privacy Policy"),
                  ". Revoke Google access anytime in ",
                  h.a
                    .attrs({
                      href: "https://myaccount.google.com/permissions",
                      rel: "noopener noreferrer",
                      target: "_blank",
                    })
                    .class("underline hover:text-gray-900 dark:hover:text-white")
                    .children("Google Security Settings"),
                  ".",
                ),
              ),
          ),
      ),
    );
};
