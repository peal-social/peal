import { PealBadge, PealButton, PealCodeBlock, PealCopyButton } from "@peal/ui/app";
import type { Html } from "effect/ui/html";

interface OnboardingBannerOptions<M> {
  readonly demoMode?: boolean;
  readonly mcpCopied?: boolean;
  readonly mcpEndpointUrl: string;
  readonly mcpSnippetOpen: boolean;
  readonly onAddConnection: M;
  readonly onCopyMcpSnippet?: M;
  readonly onDismissSampleBanner: M;
  readonly onSignIn?: M;
  readonly onToggleMcpSnippet: M;
  readonly workspaceName: string;
}

export const buildOnboardingMcpSnippet = (mcpEndpointUrl: string): string => `{
  "mcpServers": {
    "peal": {
      "type": "http",
      "url": "${mcpEndpointUrl}"
    }
  }
}`;

/** Calm single-row interactive Demo / sample-week bar on Publish. */
export const OnboardingBanner = <M>(h: Html.H<M>, options: OnboardingBannerOptions<M>) => {
  const isDemo = options.demoMode === true;
  const displayEndpoint = options.mcpEndpointUrl.replace(/^https?:\/\//u, "");

  return h.div.class("space-y-2.5").children(
    h.div
      .class(
        "flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-gray-50/80 px-4 py-2.5 dark:border-obsidian-700 dark:bg-obsidian-800/80",
      )
      .children(
        h.div
          .class("flex min-w-0 flex-wrap items-center gap-2 text-[13px]")
          .children(
            h.span
              .attr("aria-hidden", "true")
              .class("h-1.5 w-1.5 shrink-0 rounded-full bg-[#415eee]"),
            isDemo && PealBadge(h, { label: "Demo mode", tone: "blue" }),
            h.p
              .class("truncate text-gray-500 dark:text-obsidian-400")
              .children(
                h.span
                  .class("font-medium text-gray-950 dark:text-white")
                  .children(isDemo ? "Interactive sandbox" : "Sample week"),
                isDemo
                  ? ` · ${options.workspaceName} (local only, zero backend writes)`
                  : ` · ${options.workspaceName}`,
              ),
          ),
        h.div.class("flex flex-wrap items-center gap-1.5").children(
          isDemo &&
            options.onSignIn !== undefined &&
            PealButton(h, {
              children: ["Sign in"],
              onPress: options.onSignIn,
              size: "sm",
              variant: "primary",
            }),
          PealButton(h, {
            children: ["Add connection"],
            onPress: options.onAddConnection,
            size: "sm",
            variant: "secondary",
          }),
          PealButton(h, {
            children: [options.mcpSnippetOpen ? "Hide MCP" : "Connect MCP"],
            onPress: options.onToggleMcpSnippet,
            size: "sm",
            variant: "secondary",
          }),
          !isDemo &&
            PealButton(h, {
              ariaLabel: "Dismiss sample week notice",
              children: ["Dismiss"],
              onPress: options.onDismissSampleBanner,
              size: "sm",
              variant: "ghost",
            }),
        ),
      ),
    options.mcpSnippetOpen &&
      h.div
        .class(
          "space-y-2 rounded-2xl border border-gray-200 bg-obsidian-950 p-4 text-gray-100 dark:border-obsidian-700",
        )
        .children(
          h.div
            .class("flex items-center justify-between gap-2 text-[11px] text-obsidian-400")
            .children(
              h.span.children(`MCP · OAuth 2.1 · ${displayEndpoint}`),
              options.onCopyMcpSnippet !== undefined &&
                PealCopyButton(h, {
                  ariaLabel: "Copy MCP JSON config",
                  copied: options.mcpCopied === true,
                  onCopy: options.onCopyMcpSnippet,
                }),
            ),
          PealCodeBlock(h, {
            code: buildOnboardingMcpSnippet(options.mcpEndpointUrl),
            lang: "json",
          }),
        ),
  );
};
