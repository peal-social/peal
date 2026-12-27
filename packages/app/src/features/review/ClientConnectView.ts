import type { AdNetwork } from "@peal/shared/Ads";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import {
  adNetworkMeta,
  pealBrandLogo,
  pealButton,
  pealMarkSvg,
  pealPlatformAvatar,
  pealSettingsGroup,
  pealSettingsGroupItem,
  pealStandaloneCard,
  socialPlatformMeta,
  pealEmptyState,
  pealIcons,
} from "@peal/ui/app";
import * as Array from "effect/Array";
import type { Html } from "effect/ui/html";
import type { LinkedInLoginKind, OAuthProvidersStatus } from "../../api/PealBackendClient.ts";
import { isTikTokAdsConfigured } from "../../api/PealBackendClient.ts";
import { deadLinkCopy } from "./DeadLinkCopy.ts";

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
          description: profileConfigured ? "Personal profile" : "Unavailable right now",
          key: "connect-linkedin-profile",
          loginKind: "linkedinProfile",
          platform: "linkedin",
          title: "LinkedIn Profile",
        },
        {
          configured: pagesConfigured,
          description: pagesConfigured ? "A page you manage" : "Unavailable right now",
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
export const clientConnectView = <M>(h: Html.H<M>, options: ClientConnectViewOptions<M>) => {
  const platforms = options.allowedPlatforms ?? allSocialPlatforms;
  const platformOptions = buildPlatformOptions(platforms, options.oauthProviders).filter(
    (option) => option.configured,
  );
  const adNetworks = (options.allowedAdNetworks ?? []).filter(
    (network) => network !== "tiktok" || isTikTokAdsConfigured(options.oauthProviders),
  );
  const connectedAds = options.connectedAdNetworks ?? [];
  const isLoading = options.loading === true;

  const { onConnectAdNetwork } = options;

  if (!isLoading && options.error !== undefined && options.error !== null) {
    return pealStandaloneCard(h, {
      description: deadLinkCopy(options.error),
      markIdPrefix: "connect-error-mark",
      title: "This connect link doesn't work",
    });
  }

  if (isLoading) {
    return h.main
      .class(
        "flex min-h-dvh items-center justify-center bg-white text-gray-500 dark:bg-obsidian-950 dark:text-obsidian-400",
      )
      .children(h.h1.attr("role", "status").class("text-sm").children("Loading…"));
  }

  return h.main
    .class("min-h-dvh bg-white px-4 py-10 dark:bg-obsidian-950 dark:text-white")
    .children(
      h.div.class("mx-auto max-w-2xl space-y-8").children(
        h.header
          .class("flex items-center gap-3")
          .children(
            pealMarkSvg(h, { idPrefix: "connect-header", size: 28 }),
            h.h1
              .class("text-xl font-medium text-gray-950 dark:text-white")
              .children(`Connect accounts to ${options.workspaceName}`),
          ),
        h.div.class("space-y-8").children(
          h.p
            .class("text-sm text-gray-500 dark:text-obsidian-400")
            .children("You sign in on each network. Nobody here sees your passwords."),
          Array.isReadonlyArrayEmpty(platformOptions) &&
            Array.isReadonlyArrayEmpty(adNetworks) &&
            pealEmptyState(h, {
              description: "Ask the person who sent this link.",
              icon: pealIcons.link2,
              title: "Nothing to connect right now",
            }),
          Array.isReadonlyArrayNonEmpty(platformOptions) &&
            pealSettingsGroup(h, {
              children: platformOptions.map((option) => {
                const connected =
                  option.configured && options.connectedPlatforms.includes(option.platform);
                let buttonLabel = "Connect";
                if (connected) {
                  buttonLabel = "Reconnect";
                } else if (option.platform === "tiktok") {
                  buttonLabel = "Continue with TikTok";
                }

                return pealSettingsGroupItem(h, {
                  children: [
                    pealButton(h, {
                      ariaLabel: `${buttonLabel}: ${option.title}`,
                      children: [buttonLabel],
                      disabled: !option.configured,
                      onPress: options.onConnectPlatform(option.platform, option.loginKind),
                      size: "sm",
                      variant: "secondary",
                    }),
                  ],
                  description: connected ? "Connected" : option.description,
                  key: option.key,
                  layout: "inline",
                  leading: [pealPlatformAvatar(h, { platform: option.platform })],
                  title: option.title,
                });
              }),
              key: "connect-social-group",
            }),
          Array.isReadonlyArrayNonEmpty(adNetworks) &&
            onConnectAdNetwork !== undefined &&
            pealSettingsGroup(h, {
              children: adNetworks.map((network) => {
                const connected = connectedAds.includes(network);

                return pealSettingsGroupItem(h, {
                  children: [
                    pealButton(h, {
                      ariaLabel: `${connected ? "Reconnect" : "Connect"}: ${adNetworkMeta[network].label}`,
                      children: [connected ? "Reconnect" : "Connect"],
                      onPress: onConnectAdNetwork(network),
                      size: "sm",
                      variant: "secondary",
                    }),
                  ],
                  description: connected ? "Connected" : "Read-only until an owner allows changes",
                  key: `connect-ad-${network}`,
                  layout: "inline",
                  leading: [
                    h.span
                      .attr("aria-hidden", "true")
                      .class(
                        "inline-flex h-8 w-8 items-center justify-center rounded-full bg-gray-100 text-gray-700 dark:bg-obsidian-700 dark:text-obsidian-100",
                      )
                      .children(
                        pealBrandLogo(h, {
                          className: "h-3.5 w-3.5",
                          logo: adNetworkLogoId[network],
                        }),
                      ),
                  ],
                  title: adNetworkMeta[network].label,
                });
              }),
              key: "connect-ads-group",
              title: "Ad accounts",
            }),
          h.footer.class("space-y-1 text-xs text-gray-500 dark:text-obsidian-400").children(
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
