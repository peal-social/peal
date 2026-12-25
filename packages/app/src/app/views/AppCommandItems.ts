import type { PealCommandItem } from "@peal/ui/app";
import type { SamplePost, SampleWorkspace } from "../../state/WorkspaceData.ts";
import { planBadgeLabel } from "../AppHelpers.ts";
import type { AppModel } from "../handlers/shared.ts";
import { AppMessage } from "../handlers/shared.ts";
import { formatDateTimeInZone } from "../ScheduleTime.ts";

const MAX_COMMAND_PALETTE_POSTS = 25;

const postMatchesQueryCheap = (post: SamplePost, query: string): "direct" | "label" | "none" => {
  if (post.title.toLowerCase().includes(query) || post.status.toLowerCase().includes(query)) {
    return "direct";
  }

  for (const platform of post.platforms) {
    if (platform.toLowerCase().includes(query)) {
      return "direct";
    }
  }

  if (post.scheduledAtLabel.toLowerCase().includes(query)) {
    return "label";
  }

  if (query.includes(" ")) {
    const cheapHaystack =
      `${post.title} posts ${post.scheduledAtLabel} ${post.status} ${post.platforms.join(" ")}`.toLowerCase();
    if (cheapHaystack.includes(query)) {
      return "label";
    }
  }

  return "none";
};

const toPostCommandItem = (post: SamplePost, meta: string): PealCommandItem<AppMessage> => ({
  group: "Posts",
  id: `post-${post.id}`,
  keywords: `${post.status} ${post.platforms.join(" ")}`,
  label: post.title,
  meta,
  onSelect: AppMessage.OpenedPostInComposer({ postId: post.id }),
});

const buildPostCommandItems = (
  workspace: SampleWorkspace,
  rawQuery: string,
): readonly PealCommandItem<AppMessage>[] => {
  const query = rawQuery.trim().toLowerCase();
  const matchAllPosts = query.length === 0 || "posts".includes(query);
  const results: PealCommandItem<AppMessage>[] = [];

  for (const post of workspace.posts) {
    if (results.length >= MAX_COMMAND_PALETTE_POSTS) {
      break;
    }

    if (matchAllPosts) {
      const meta = formatDateTimeInZone(
        post.scheduledAt,
        workspace.timezone,
        post.scheduledAtLabel,
      );
      results.push(toPostCommandItem(post, meta));
      continue;
    }

    const match = postMatchesQueryCheap(post, query);
    if (match === "none") {
      continue;
    }

    const meta = formatDateTimeInZone(post.scheduledAt, workspace.timezone, post.scheduledAtLabel);
    if (match === "label") {
      const fullHaystack =
        `${post.title} posts ${meta} ${post.status} ${post.platforms.join(" ")}`.toLowerCase();
      if (!fullHaystack.includes(query)) {
        continue;
      }
    }

    results.push(toPostCommandItem(post, meta));
  }

  return results;
};

/** Builds OmniSearch (`⌘K`) grouped items for navigation, settings, quick actions, workspaces, and posts. */
export const buildAppCommandItems = (
  model: AppModel,
  workspace: SampleWorkspace,
  isDark: boolean,
  expiringConnections: number,
): readonly PealCommandItem<AppMessage>[] => {
  if (!model.commandPaletteOpen) {
    return [];
  }

  const otherWorkspaces = model.snapshot.workspaces.filter((ws) => ws.id !== workspace.id);

  return [
    {
      group: "Navigation",
      id: "nav-overview",
      keywords: "home dashboard overview summary widgets",
      label: "Overview",
      onSelect: AppMessage.NavigatedToSection({ section: "overview" }),
    },
    {
      group: "Navigation",
      id: "nav-publish",
      keywords: "posts calendar schedule queue compose",
      label: "Publish",
      onSelect: AppMessage.NavigatedToSection({ section: "publish" }),
      shortcut: "G P",
    },
    {
      group: "Navigation",
      id: "nav-new-post",
      keywords: "compose write draft schedule",
      label: "New post",
      onSelect: AppMessage.OpenedNewPost(),
      shortcut: "C",
    },
    {
      group: "Navigation",
      id: "nav-media",
      keywords: "images video assets library",
      label: "Media",
      onSelect: AppMessage.NavigatedToSection({ section: "media" }),
      shortcut: "G M",
    },
    {
      group: "Navigation",
      id: "nav-analytics",
      keywords: "impressions csv metrics organic insights",
      label: "Analytics",
      onSelect: AppMessage.NavigatedToSection({ section: "analytics" }),
      shortcut: "G A",
    },
    {
      group: "Navigation",
      id: "nav-ads",
      keywords: "meta google approvals proposals boost campaigns",
      label: "Ads",
      onSelect: AppMessage.NavigatedToSection({ section: "ads" }),
      shortcut: "G D",
    },
    {
      group: "Navigation",
      id: "nav-settings",
      keywords: "workspace members billing webhooks api mcp security",
      label: "Settings",
      onSelect: AppMessage.NavigatedToSection({ section: "settings" }),
      shortcut: "G S",
    },
    {
      group: "Settings",
      id: "set-connections",
      keywords: "oauth accounts token reconnect",
      label: "Manage connections",
      meta:
        expiringConnections > 0
          ? `${String(expiringConnections)} expiring`
          : `${String(workspace.connections.length)} connected`,
      onSelect: AppMessage.NavigatedToSettings({ page: "connections" }),
    },
    {
      group: "Settings",
      id: "set-members",
      keywords: "team users roles invites owner editor approver",
      label: "Members and roles",
      onSelect: AppMessage.NavigatedToSettings({ page: "members" }),
    },
    {
      group: "Settings",
      id: "set-billing",
      keywords: "billing plans pricing stripe subscription x guardrail cap",
      label: "Billing and plans",
      onSelect: AppMessage.NavigatedToSettings({ page: "billing" }),
    },
    {
      group: "Settings",
      id: "set-security",
      keywords: "security saml sso scim audit log enterprise",
      label: "Security (SAML, SCIM & Audit)",
      onSelect: AppMessage.NavigatedToSettings({ page: "security" }),
    },
    {
      group: "Settings",
      id: "set-api-keys",
      keywords: "api keys tokens bearer cli sdk",
      label: "API Keys",
      onSelect: AppMessage.NavigatedToSettings({ page: "apiKeys" }),
    },
    {
      group: "Settings",
      id: "set-oauth-apps",
      keywords: "oauth 2.1 apps clients dcr",
      label: "OAuth 2.1 Apps",
      onSelect: AppMessage.NavigatedToSettings({ page: "oauthApps" }),
    },
    {
      group: "Settings",
      id: "set-mcp",
      keywords: "claude cursor codex remote mcp server",
      label: "Configure MCP server",
      onSelect: AppMessage.NavigatedToSettings({ page: "mcp" }),
    },
    {
      group: "Settings",
      id: "set-webhooks",
      keywords: "webhooks standard hmac signing endpoints",
      label: "Webhooks",
      onSelect: AppMessage.NavigatedToSettings({ page: "webhooks" }),
    },
    {
      group: "Settings",
      id: "set-logs",
      keywords: "developer logs api webhook delivery history",
      label: "Developer logs",
      onSelect: AppMessage.NavigatedToSettings({ page: "logs" }),
    },
    {
      group: "Settings",
      id: "set-appearance",
      keywords: "dark light system theme appearance",
      label: "Appearance and theme",
      onSelect: AppMessage.NavigatedToSettings({ page: "accountAppearance" }),
    },
    {
      group: "Actions",
      id: "act-review",
      keywords: "client approval share link",
      label: "Share review link",
      onSelect: AppMessage.OpenedReviewBatchPreview(),
    },
    {
      group: "Actions",
      id: "act-connect-link",
      keywords: "client oauth onboarding link",
      label: "Client connect link",
      onSelect: AppMessage.OpenedModal({ modal: "clientConnectLink" }),
    },
    {
      group: "Actions",
      id: "act-queue",
      keywords: "weekly queue slots schedule",
      label: "Configure queue slots",
      onSelect: AppMessage.ChangedPublishViewMode({ view: "queue" }),
    },
    {
      group: "Actions",
      id: "act-theme-toggle",
      keywords: "dark light mode appearance theme",
      label: isDark ? "Switch to light mode" : "Switch to dark mode",
      ...(model.theme === "system" ? { meta: "System" } : {}),
      onSelect: AppMessage.ToggledTheme(),
    },
    ...otherWorkspaces.map((ws): PealCommandItem<AppMessage> => ({
      group: "Workspaces",
      id: `ws-${ws.id}`,
      keywords: "switch workspace",
      label: `Switch to ${ws.name}`,
      meta: planBadgeLabel(ws),
      onSelect: AppMessage.SelectedWorkspace({ workspaceId: ws.id }),
    })),
    ...buildPostCommandItems(workspace, model.commandQuery),
  ];
};
