import type { PealCommandItem } from "@peal/ui/app";
import type { SampleWorkspace } from "../../state/WorkspaceData.ts";
import { planBadgeLabel } from "../AppHelpers.ts";
import type { AppModel } from "../handlers/shared.ts";
import { AppMessage, isLiveMutating } from "../handlers/shared.ts";
import { formatDateTimeInZone } from "../ScheduleTime.ts";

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

  const otherWorkspaces = model.snapshot.workspaces.filter(
    (candidate) => candidate.id !== workspace.id,
  );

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
      id: "set-general",
      keywords: "workspace general name slug logo timezone region delete",
      label: "Workspace General",
      onSelect: AppMessage.NavigatedToSettings({ page: "general" }),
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
      label: "Security",
      meta: "SSO, directory sync, audit log",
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
      label: "OAuth apps",
      onSelect: AppMessage.NavigatedToSettings({ page: "oauthApps" }),
    },
    {
      group: "Settings",
      id: "set-mcp",
      keywords: "claude cursor codex remote mcp server",
      label: "MCP",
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
      id: "set-account-general",
      keywords: "account profile name email avatar default workspace privacy",
      label: "Account General",
      onSelect: AppMessage.NavigatedToSettings({ page: "accountGeneral" }),
    },
    {
      group: "Settings",
      id: "set-account-security",
      keywords: "account security mfa 2fa totp sessions oauth recovery codes",
      label: "Account Security",
      onSelect: AppMessage.NavigatedToSettings({ page: "accountSecurity" }),
    },
    {
      group: "Settings",
      id: "set-appearance",
      keywords: "dark light system theme appearance",
      label: "Appearance and theme",
      onSelect: AppMessage.NavigatedToSettings({ page: "accountAppearance" }),
    },
    ...(isLiveMutating(model)
      ? []
      : [
          {
            group: "Settings",
            id: "set-account-notifications",
            keywords: "account notifications email digest alerts",
            label: "Account Notifications",
            onSelect: AppMessage.NavigatedToSettings({ page: "accountNotifications" }),
          },
        ]),
    {
      group: "Actions",
      id: "act-create-workspace",
      keywords: "new workspace add create",
      label: "Create workspace",
      onSelect: AppMessage.OpenedModal({ modal: "createWorkspace" }),
    },
    {
      group: "Actions",
      id: "act-invite-member",
      keywords: "invite teammate user seat member",
      label: "Invite member",
      onSelect: AppMessage.OpenedModal({ modal: "inviteMember" }),
    },
    {
      group: "Actions",
      id: "act-add-connection",
      keywords: "connect account social oauth add channel",
      label: "Add connection",
      onSelect: AppMessage.OpenedModal({ modal: "addConnection" }),
    },
    {
      group: "Actions",
      id: "act-create-api-key",
      keywords: "new api key token bearer create",
      label: "Create API key",
      onSelect: AppMessage.OpenedModal({ modal: "createApiKey" }),
    },
    {
      group: "Actions",
      id: "act-create-webhook",
      keywords: "new webhook endpoint event create",
      label: "Create webhook",
      onSelect: AppMessage.OpenedModal({ modal: "createWebhook" }),
    },
    {
      group: "Actions",
      id: "act-upload-media",
      keywords: "upload image video asset media",
      label: "Upload media",
      onSelect: AppMessage.OpenedModal({ modal: "uploadMedia" }),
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
      label: "Client link",
      onSelect: AppMessage.OpenedModal({ modal: "clientConnectLink" }),
    },
    {
      group: "Actions",
      id: "act-queue",
      keywords: "weekly queue slots schedule",
      label: "Queue slots",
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
    ...otherWorkspaces.map((workspace): PealCommandItem<AppMessage> => {
      const plan = planBadgeLabel(workspace);

      return {
        group: "Workspaces",
        id: `ws-${workspace.id}`,
        keywords: "switch workspace",
        label: `Switch to ${workspace.name}`,
        ...(plan !== undefined ? { meta: plan } : {}),
        onSelect: AppMessage.SelectedWorkspace({ workspaceId: workspace.id }),
      };
    }),
    ...workspace.posts.map((post): PealCommandItem<AppMessage> => ({
      group: "Posts",
      id: `post-${post.id}`,
      keywords: `${post.status} ${post.platforms.join(" ")}`,
      label: post.title,
      meta: formatDateTimeInZone(post.scheduledAt, workspace.timezone, post.scheduledAtLabel),
      onSelect: AppMessage.OpenedPostInComposer({ postId: post.id }),
    })),
  ];
};
