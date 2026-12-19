import type { AdNetwork } from "@peal/shared/Ads";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import {
  adNetworkMeta,
  PealBadge,
  PealButton,
  PealCallout,
  PealCard,
  PealMarkSvg,
  socialPlatformMeta,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type { LinkedInLoginKind, OAuthProvidersStatus } from "../../api/PealBackendClient.ts";

export interface ClientConnectViewOptions<M> {
  readonly allowedAdNetworks?: readonly AdNetwork[];
  readonly allowedPlatforms?: readonly SocialPlatform[];
  readonly connectedAdNetworks?: readonly AdNetwork[];
  readonly connectedPlatforms: readonly SocialPlatform[];
  readonly error?: string | null;
  readonly loading?: boolean;
  readonly oauthProviders?: OAuthProvidersStatus | null;
  readonly onConnectAdNetwork?: (network: AdNetwork) => M;
  readonly onConnectPlatform: (platform: SocialPlatform, loginKind?: LinkedInLoginKind) => M;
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
          description: profileConfigured ? "Personal profile · OAuth" : "Not configured on server",
          key: "connect-linkedin-profile",
          loginKind: "linkedinProfile",
          platform: "linkedin",
          title: "LinkedIn Profile",
        },
        {
          configured: pagesConfigured,
          description: pagesConfigured ? "Organization page · OAuth" : "Not configured on server",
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
        description: configured ? "Not connected" : "Not configured on server",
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
  const adNetworks = options.allowedAdNetworks ?? [];
  const connectedAds = options.connectedAdNetworks ?? [];
  const isLoading = options.loading === true;
  const hasError = options.error !== undefined && options.error !== null;

  return h.main
    .class("min-h-screen bg-zinc-50 px-4 py-8 dark:bg-[#09090b] dark:text-zinc-50")
    .children(
      h.div.class("mx-auto max-w-2xl space-y-5").children(
        h.header
          .class(
            "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200/80 bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(0,0,0,0.02)] dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none",
          )
          .children(
            h.div
              .class("flex items-center gap-2.5")
              .children(
                PealMarkSvg(h, { idPrefix: "connect-header", size: 26 }),
                h.div.children(
                  h.h1
                    .class("text-sm font-medium tracking-[-0.01em] text-zinc-950 dark:text-zinc-50")
                    .children(`Connect accounts · ${options.workspaceName}`),
                  h.p.class("text-xs text-zinc-500 dark:text-zinc-400").children(options.token),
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
                    badgeLabel = "Not configured";
                  } else if (connected) {
                    badgeLabel = "Connected";
                    badgeTone = "success";
                  }

                  return PealCard(h, {
                    action: [
                      PealBadge(h, {
                        label: badgeLabel,
                        tone: badgeTone,
                      }),
                    ],
                    children: [
                      h.div.class("flex items-center justify-between gap-2").children(
                        h.span
                          .class("text-xs text-zinc-500 dark:text-zinc-400")
                          .children(connected ? "Connected" : option.description),
                        PealButton(h, {
                          children: [connected ? "Reconnect" : "Connect"],
                          disabled: !option.configured,
                          onPress: options.onConnectPlatform(option.platform, option.loginKind),
                          size: "sm",
                          variant: connected ? "secondary" : "primary",
                        }),
                      ),
                    ],
                    key: option.key,
                    title: option.title,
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
                      action: [
                        PealBadge(h, {
                          label: connected ? "Connected" : "Read-only",
                          tone: connected ? "success" : "neutral",
                        }),
                      ],
                      children: [
                        h.div.class("flex items-center justify-between gap-2").children(
                          h.span
                            .class("text-xs text-zinc-500 dark:text-zinc-400")
                            .children("Connects in read-only mode ($0 caps)"),
                          PealButton(h, {
                            children: [connected ? "Reconnect" : "Connect"],
                            onPress: onConnectAd(network),
                            size: "sm",
                            variant: connected ? "secondary" : "primary",
                          }),
                        ),
                      ],
                      key: `connect-ad-${network}`,
                      title: adNetworkMeta[network].label,
                    });
                  }),
                );
              })(),
          ),
      ),
    );
};
