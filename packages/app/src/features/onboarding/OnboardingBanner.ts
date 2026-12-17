import { PealBadge, PealButton, PealCodeBlock, PealCopyButton } from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import { buildMcpSnippets } from "../settings/DeveloperSettingsViews.ts";

export interface OnboardingBannerOptions<M> {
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

export const buildOnboardingMcpSnippet = (mcpEndpointUrl: string): string =>
  buildMcpSnippets(mcpEndpointUrl).claude;

/** Calm single-row interactive Demo / sample-week bar on Publish. */
export const OnboardingBanner = <M>(h: Html.H<M>, options: OnboardingBannerOptions<M>) => {
  const isDemo = options.demoMode === true;
  const displayEndpoint = options.mcpEndpointUrl.replace(/^https?:\/\//u, "");

  return h.div.class("space-y-2.5").children(
    h.div
      .class(
        "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200/80 bg-zinc-50/70 px-3.5 py-2 dark:border-zinc-800 dark:bg-zinc-900/70",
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
              .class("truncate text-zinc-600 dark:text-zinc-400")
              .children(
                h.span
                  .class("font-medium text-zinc-950 dark:text-zinc-50")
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
        .class("space-y-2 rounded-lg border border-zinc-200/80 bg-zinc-950 p-3.5 text-zinc-100")
        .children(
          h.div.class("flex items-center justify-between gap-2 text-[11px] text-zinc-400").children(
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
            embedded: true,
            lang: "json",
          }),
        ),
  );
};
