import type { SocialPlatform } from "@peal/shared/Platforms";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import {
  PealBadge,
  PealButton,
  PealCallout,
  PealCard,
  PealMarkSvg,
  socialPlatformMeta,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";

export interface ClientConnectViewOptions<M> {
  readonly connectedPlatforms: readonly SocialPlatform[];
  readonly onBackToWorkspace: M;
  readonly onConnectPlatform: (platform: SocialPlatform) => M;
  readonly token: string;
  readonly workspaceName: string;
}

/**
 * Zero-password `/connect/:token` client OAuth onboarding view.
 * Agency clients authorize their social channels directly without sharing credentials.
 */
export const ClientConnectView = <M>(h: Html.H<M>, options: ClientConnectViewOptions<M>) =>
  h.div.class("min-h-screen bg-[#fafafa] px-4 py-6").children(
    h.div.class("mx-auto max-w-2xl space-y-5").children(
      h.header
        .class(
          "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3.5 shadow-2xs",
        )
        .children(
          h.div
            .class("flex items-center gap-2.5")
            .children(
              PealMarkSvg(h, { idPrefix: "connect-header", size: 28 }),
              h.div.children(
                h.h1
                  .class("text-base font-semibold text-neutral-950")
                  .children(`Connect channels to ${options.workspaceName}`),
                h.p
                  .class("text-xs text-neutral-500")
                  .children(`Scoped client OAuth link · ${options.token}`),
              ),
            ),
          PealButton(h, {
            children: ["Back to workspace"],
            onPress: options.onBackToWorkspace,
            size: "sm",
            variant: "ghost",
          }),
        ),
      PealCallout(h, {
        body: "Connect any channel via official OAuth 2.0. Your agency never sees your password, and you can revoke access anytime.",
        title: "Zero-password client handoff",
        tone: "info",
      }),
      h.div.class("grid grid-cols-1 gap-3 sm:grid-cols-2").children(
        allSocialPlatforms.map((platform) => {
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
                  .class("text-xs text-neutral-600")
                  .children(connected ? "Authorized via OAuth" : "Click to connect via OAuth"),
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
    ),
  );
