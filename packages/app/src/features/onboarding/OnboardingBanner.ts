import { PealButton } from "@peal/ui/app";
import type { Html } from "effect/ui/html";

export interface OnboardingBannerOptions<M> {
  readonly mcpSnippetOpen: boolean;
  readonly onAddConnection: M;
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

/** Calm single-row sample-week bar on Calendar. */
export const OnboardingBanner = <M>(h: Html.H<M>, options: OnboardingBannerOptions<M>) =>
  h.div.class("space-y-2.5").children(
    h.div
      .class(
        "flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200/80 bg-zinc-50/70 px-3.5 py-2 dark:border-zinc-800 dark:bg-zinc-900/70",
      )
      .children(
        h.div
          .class("flex min-w-0 items-center gap-2 text-[13px]")
          .children(
            h.span
              .attr("aria-hidden", "true")
              .class("h-1.5 w-1.5 shrink-0 rounded-full bg-[#415eee]"),
            h.p
              .class("truncate text-zinc-600 dark:text-zinc-400")
              .children(
                h.span.class("font-medium text-zinc-950 dark:text-zinc-50").children("Sample week"),
                ` · ${options.workspaceName}`,
              ),
          ),
        h.div.class("flex flex-wrap items-center gap-1.5").children(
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
        .class("rounded-lg border border-zinc-200/80 bg-zinc-950 p-3.5 text-zinc-100")
        .children(
          h.div
            .class("mb-2 flex items-center justify-between text-[11px] text-zinc-400")
            .children(
              h.span.children("MCP · OAuth 2.1"),
              h.span.class("font-mono").children("app.peal.social/api/mcp"),
            ),
          h.pre
            .class("overflow-x-auto font-mono text-xs leading-relaxed text-zinc-100")
            .children(mcpConfigSnippet),
        ),
  );
