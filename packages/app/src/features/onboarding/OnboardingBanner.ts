import { PealBadge, PealButton, PealCallout, PealCard } from "@peal/ui/app";
import type { Html } from "effect/ui/html";

export interface OnboardingBannerOptions<M> {
  readonly mcpSnippetOpen: boolean;
  readonly onConnectChannel: M;
  readonly onDismissSampleBanner: M;
  readonly onToggleMcpSnippet: M;
  readonly workspaceName: string;
}

const mcpConfigSnippet = `{
  "mcpServers": {
    "peal": {
      "type": "http",
      "url": "https://app.peal.social/api/mcp"
    }
  }
}`;

/**
 * Sample-week onboarding banner with the two primary Day-1 CTAs:
 * connecting a real social channel or connecting Claude / Cursor MCP in 1 click.
 */
export const OnboardingBanner = <M>(h: Html.H<M>, options: OnboardingBannerOptions<M>) =>
  h.div.class("space-y-3").children(
    PealCard(h, {
      action: [
        PealBadge(h, { label: "Sample week active", tone: "lavender" }),
        PealButton(h, {
          children: ["Dismiss"],
          onPress: options.onDismissSampleBanner,
          size: "sm",
          variant: "ghost",
        }),
      ],
      children: [
        h.div.class("flex flex-wrap items-center justify-between gap-3").children(
          h.p
            .class("max-w-2xl text-sm text-neutral-700 leading-relaxed")
            .children(
              `Explore ${options.workspaceName} with editable posts across all 8 networks, zero-recompression media, and human-approved Ads Change Sheets. When ready, connect your real channels or wire your AI agent via Remote MCP (included on Free).`,
            ),
          h.div.class("flex flex-wrap items-center gap-2").children(
            PealButton(h, {
              children: ["Connect a social channel"],
              onPress: options.onConnectChannel,
              size: "sm",
              variant: "primary",
            }),
            PealButton(h, {
              children: [
                options.mcpSnippetOpen ? "Hide Claude / Cursor MCP" : "Connect Claude / Cursor MCP",
              ],
              onPress: options.onToggleMcpSnippet,
              size: "sm",
              variant: "lavender",
            }),
          ),
        ),
      ],
      description: "Pre-filled sample week · Edit any post or start live in under 60 seconds",
      title: "Welcome to Peal V2",
    }),
    options.mcpSnippetOpen &&
      PealCallout(h, {
        body: "Paste into Claude Desktop or Cursor MCP config. OAuth 2.1 discovery is automatic; 24 curated tools (18 social + 6 read/propose ads) are included on every plan with zero feature meters.",
        title: "Remote MCP endpoint (Streamable HTTP · RFC 9728 OAuth 2.1)",
        tone: "lavender",
      }),
    options.mcpSnippetOpen &&
      h.pre
        .class(
          "overflow-x-auto rounded-xl border border-[#dcd2ff] bg-neutral-950 p-4 font-mono text-xs leading-relaxed text-neutral-100",
        )
        .children(mcpConfigSnippet),
  );
