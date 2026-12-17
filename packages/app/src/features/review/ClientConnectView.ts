import type { AdNetwork } from "@peal/shared/Ads";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import {
  adNetworkMeta,
  PealBadge,
  PealButton,
  PealCallout,
  PealCard,
  socialPlatformMeta,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import { PublicVisitorShell } from "../shared/FeatureHelpers.ts";

export interface ClientConnectViewOptions<M> {
  readonly allowedAdNetworks?: readonly AdNetwork[];
  readonly allowedPlatforms?: readonly SocialPlatform[];
  readonly connectedAdNetworks?: readonly AdNetwork[];
  readonly connectedPlatforms: readonly SocialPlatform[];
  readonly error?: string | null;
  readonly loading?: boolean;
  readonly onConnectAdNetwork?: (network: AdNetwork) => M;
  readonly onConnectPlatform: (platform: SocialPlatform) => M;
  readonly token: string;
  readonly workspaceName: string;
}

/** Zero-password `/connect/:token` client OAuth view for social accounts & ad networks. */
export const ClientConnectView = <M>(h: Html.H<M>, options: ClientConnectViewOptions<M>) => {
  const platforms = options.allowedPlatforms ?? allSocialPlatforms;
  const adNetworks = options.allowedAdNetworks ?? [];
  const connectedAds = options.connectedAdNetworks ?? [];

  return PublicVisitorShell(h, {
    badge: [PealBadge(h, { label: "OAuth 2.0", tone: "neutral" })],
    children: [
      PealCallout(h, {
        body: "Authorize via official OAuth. No passwords shared. Revoke anytime.",
        title: "Client connect link",
        tone: "info",
      }),
      platforms.length > 0 &&
        h.div.class("grid grid-cols-1 gap-3 sm:grid-cols-2").children(
          platforms.map((platform) => {
            const connected = options.connectedPlatforms.includes(platform);

            return PealCard(h, {
              action: [
                PealBadge(h, {
                  label: connected ? "Connected" : "Ready",
                  tone: connected ? "success" : "neutral",
                }),
              ],
              children: [
                h.div.class("flex items-center justify-between gap-2").children(
                  h.span
                    .class("text-xs text-zinc-500 dark:text-zinc-400")
                    .children(connected ? "Connected" : "Not connected"),
                  PealButton(h, {
                    children: [connected ? "Reconnect" : "Connect"],
                    onPress: options.onConnectPlatform(platform),
                    size: "sm",
                    variant: connected ? "secondary" : "primary",
                  }),
                ),
              ],
              key: `connect-${platform}`,
              title: socialPlatformMeta[platform].label,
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
    ],
    ...(options.error !== undefined ? { error: options.error } : {}),
    errorTitle: "Connect link unavailable",
    idPrefix: "connect-header",
    ...(options.loading !== undefined ? { loading: options.loading } : {}),
    loadingMessage: "Validating client connect link…",
    loadingTitle: "Loading connect link",
    subtitle: options.token,
    title: `Connect accounts · ${options.workspaceName}`,
  });
};
