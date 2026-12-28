import type { Html } from "effect/ui/html";
import { appUrl } from "../../api/PealBackendClient.ts";
import {
  accountAppearanceSettingsView,
  accountGeneralSettingsView,
  accountNotificationsSettingsView,
  accountSecuritySettingsView,
} from "../../features/settings/AccountSettingsViews.ts";
import {
  buildMcpSnippets,
  developerApiKeysSettingsView,
  developerLogsSettingsView,
  developerMcpSettingsView,
  developerOAuthAppsSettingsView,
  developerWebhooksSettingsView,
} from "../../features/settings/DeveloperSettingsViews.ts";
import {
  workspaceBillingSettingsView,
  workspaceConnectionsSettingsView,
  workspaceGeneralSettingsView,
  workspaceMembersSettingsView,
  workspaceSecuritySettingsView,
} from "../../features/settings/WorkspaceSettingsViews.ts";
import { AppRoute } from "../../routes.ts";
import type { SampleWorkspace } from "../../state/WorkspaceData.ts";
import type { SectionStatus } from "../../state/WorkspaceSections.ts";
import { restrictedSectionStatus, sectionStatus } from "../../state/WorkspaceSections.ts";
import { effectiveAnalyticsConsentOf } from "../handlers/privacy.ts";
import type { AppModel } from "../handlers/shared.ts";
import { AppMessage, isLiveMutating } from "../handlers/shared.ts";
import { isLoadFailureShown } from "../WorkspaceToasts.ts";
import { sectionNotice } from "./SectionNotice.ts";

interface SettingsRenderContext {
  readonly model: AppModel;
  readonly runtimeHostPrefix: string;
  readonly runtimeMcpUrl: string;
  readonly workspace: SampleWorkspace;
}

/** Connected apps for the open page, or nothing in the demo. A null list is still loading. */
const connectedAppsOf = (model: AppModel, workspaceId: string) => {
  if (!isLiveMutating(model)) {
    return undefined;
  }
  const loaded = model.oauthGrants?.workspaceId === workspaceId ? model.oauthGrants : null;

  return {
    error: loaded?.error ?? null,
    grants: loaded?.grants ?? null,
    onRevoke: (grantId: string) => AppMessage.RevokedOAuthGrant({ grantId }),
  };
};

/** Renders all 14 Workspace, Developer, and Account settings views cleanly separated from App.ts. */
export const renderSettingsRoute = (h: Html.H<AppMessage>, context: SettingsRenderContext) => {
  const { model, runtimeHostPrefix, runtimeMcpUrl, workspace } = context;
  const { account } = model.snapshot;
  const resolvedAccountId =
    account.id !== undefined && account.id.length > 0 ? account.id : "user_demo";
  const accountConnectedApps = connectedAppsOf(model, "");
  const workspaceConnectedApps = connectedAppsOf(model, workspace.id);
  const loadFailureShown = isLoadFailureShown(model, workspace);
  const noticeFor = (subject: string, status: SectionStatus, forbidden?: string) =>
    sectionNotice(h, {
      ...(forbidden !== undefined ? { forbidden } : {}),
      loadFailureShown,
      status,
      subject,
    });

  return AppRoute.match(model.route, {
    AccountSettings: () =>
      accountGeneralSettingsView(h, {
        account,
        accountDeleted: model.accountDeleted,
        analyticsConsent: model.isDemoMode ? "unavailable" : effectiveAnalyticsConsentOf(model),
        avatarDraft: model.acctAvatarDraft,
        copiedFieldId: model.copiedFieldId,
        defaultWorkspaceDraft: model.acctDefaultWorkspaceDraft,
        isDemoMode: model.isDemoMode || workspace.sampleDataActive,
        isLiveMode: isLiveMutating(model),
        nameDraft: model.acctNameDraft,
        onChangeAvatarDraft: (initials) => AppMessage.ChangedAccountAvatarDraft({ initials }),
        onChangeDefaultWorkspaceDraft: (slug) =>
          AppMessage.ChangedAccountDefaultWorkspaceDraft({ slug }),
        onChangeNameDraft: (name) => AppMessage.ChangedAccountNameDraft({ name }),
        onChooseAnalyticsConsent: (choice) => AppMessage.ChoseAnalyticsConsent({ choice }),
        onCopyUserId: AppMessage.CopiedValue({
          fieldId: "acct-user-id",
          label: "User ID",
          value: resolvedAccountId,
        }),
        onOpenDeleteAccountModal: AppMessage.OpenedModal({ modal: "deleteAccount" }),
        onSaveAccountDefaultWorkspace: AppMessage.SavedAccountDefaultWorkspace(),
        onSaveAccountIdentity: AppMessage.SavedAccountIdentity(),
        workspaces: model.snapshot.workspaces,
      }),
    AccountSettingsAppearance: () =>
      accountAppearanceSettingsView(h, {
        onChangeTheme: (theme) => AppMessage.ChangedTheme({ theme }),
        theme: model.theme,
      }),
    AccountSettingsNotifications: () =>
      accountNotificationsSettingsView(h, {
        isLiveMode: isLiveMutating(model),
        notifications: account.notifications,
        onToggleNotification: (key, enabled) =>
          AppMessage.ToggledAccountNotification({ enabled, key }),
      }),
    AccountSettingsSecurity: () =>
      accountSecuritySettingsView(h, {
        account,
        ...(accountConnectedApps !== undefined
          ? {
              connectedApps: {
                ...accountConnectedApps,
                workspaceName: (workspaceId: string) =>
                  model.snapshot.workspaces.find((workspace) => workspace.id === workspaceId)
                    ?.name ?? workspaceId,
              },
            }
          : {}),
        githubEnabled: model.githubAuthEnabled,
        googleEnabled: model.googleAuthEnabled,
        isLiveMode: isLiveMutating(model),
        ...(isLiveMutating(model)
          ? {
              mfaPasswordDraft: model.acctMfaPasswordDraft,
              onChangeMfaPasswordDraft: (value: string) =>
                AppMessage.ChangedAccountMfaPasswordDraft({ value }),
            }
          : {}),
        onRegenerateRecoveryCodes: AppMessage.RegeneratedRecoveryCodes(),
        onRevokeAllOtherSessions: AppMessage.RevokedAllOtherSessions(),
        onRevokeSession: (sessionId) => AppMessage.RevokedSession({ sessionId }),
        onToggleMfa: (enabled) => AppMessage.ToggledAccountMfa({ enabled }),
        onToggleOAuthProvider: (provider) => AppMessage.ToggledAccountOAuthProvider({ provider }),
      }),
    Ads: () => null,
    Analytics: () => null,
    ChooseAccount: () => null,
    Connect: () => null,
    Demo: () => null,
    Index: () => null,
    Invite: () => null,
    Login: () => null,
    Media: () => null,
    NotFound: () => null,
    OAuthConsent: () => null,
    OnboardingWelcome: () => null,
    Publish: () => null,
    PublishNew: () => null,
    PublishPost: () => null,
    Review: () => null,
    SettingsApiKeys: () =>
      developerApiKeysSettingsView(h, {
        notice: noticeFor("API keys", sectionStatus(workspace, "keys")),
        onCloseMenus: AppMessage.ClosedOverlays(),
        onOpenCreateApiKeyModal: AppMessage.OpenedModal({ modal: "createApiKey" }),
        onRevokeApiKey: (keyId) => AppMessage.RevokedApiKey({ keyId }),
        onToggleRowMenu: (rowId) => AppMessage.ToggledRowMenu({ rowId }),
        openRowMenuId: model.openRowMenuId,
        workspace,
      }),
    SettingsBilling: () =>
      noticeFor("your plan", sectionStatus(workspace, "entitlements")) ??
      workspaceBillingSettingsView(h, {
        byoXClientIdDraft: model.byoXClientIdDraft,
        byoXClientSecretDraft: model.byoXClientSecretDraft,
        byoXConnectionsOnOtherClient: workspace.byoXConnectionsOnOtherClient ?? 0,
        onChangeByoXClientId: (value) => AppMessage.ChangedByoXClientId({ value }),
        onChangeByoXClientSecret: (value) => AppMessage.ChangedByoXClientSecret({ value }),
        onChangePlanTier: (tier) => AppMessage.ChangedPlanTier({ tier }),
        onChangeXBillingMode: (mode) => AppMessage.ChangedXBillingMode({ mode }),
        onOpenBillingPortal: AppMessage.OpenedBillingPortal(),
        onOpenCancelPlanModal: AppMessage.OpenedModal({ modal: "cancelPlan" }),
        onOpenConnectionsSettings: AppMessage.NavigatedToSettings({ page: "connections" }),
        onOpenWithdrawModal: AppMessage.OpenedModal({ modal: "withdrawContract" }),
        onRemoveByoXApp: AppMessage.RemovedByoXApp(),
        onRemovePaymentMethod: AppMessage.RemovedPaymentMethod(),
        onSaveByoXApp: AppMessage.SavedByoXApp(),
        serverBillingEnabled: model.serverBillingEnabled,
        workspace,
      }),
    SettingsConnections: () =>
      workspaceConnectionsSettingsView(h, {
        copiedFieldId: model.copiedFieldId,
        healthFilter: model.connectionsHealthFilter,
        notice: noticeFor("connections", sectionStatus(workspace, "connections")),
        onChangeHealthFilter: (filter) => AppMessage.ChangedConnectionsHealthFilter({ filter }),
        onChangePlatformFilter: (filter) => AppMessage.ChangedConnectionsPlatformFilter({ filter }),
        onChangeSearch: (query) => AppMessage.ChangedConnectionsSearch({ query }),
        onClearFilters: AppMessage.ClearedConnectionsFilters(),
        onCloseMenus: AppMessage.ClosedOverlays(),
        onCopyConnectLink: (linkId, url) =>
          AppMessage.CopiedValue({
            fieldId: `connect-link-${linkId}`,
            label: "Client connect link",
            value: url,
          }),
        onDisconnectConnection: (connectionId) =>
          AppMessage.DisconnectedConnection({ connectionId }),
        onOpenAddConnectionModal: AppMessage.OpenedModal({ modal: "addConnection" }),
        onReconnectConnection: (connectionId) => AppMessage.ReconnectedConnection({ connectionId }),
        onResumeConnections: (connectionIds) => AppMessage.ResumedConnections({ connectionIds }),
        onSeePlans: AppMessage.NavigatedToSettings({ page: "billing" }),
        onRevokeConnectLink: (connectLinkId) => AppMessage.RevokedConnectLink({ connectLinkId }),
        onToggleRowMenu: (rowId) => AppMessage.ToggledRowMenu({ rowId }),
        onToggleXAnalyticsOptIn: (connectionId, enabled) =>
          AppMessage.ToggledXAnalyticsOptIn({ connectionId, enabled }),
        openRowMenuId: model.openRowMenuId,
        platformFilter: model.connectionsPlatformFilter,
        searchQuery: model.connectionsSearch,
        serverBillingEnabled: model.serverBillingEnabled,
        workspace,
      }),
    SettingsGeneral: () =>
      workspaceGeneralSettingsView(h, {
        copiedFieldId: model.copiedFieldId,
        erasureCompleted: model.erasureCompleted,
        hostPrefix: runtimeHostPrefix,
        isLiveMode: isLiveMutating(model),
        logoColorDraft: model.wsLogoColorDraft,
        nameDraft: model.wsNameDraft,
        onChangeLogoColorDraft: (color) => AppMessage.ChangedWorkspaceLogoColorDraft({ color }),
        onChangeNameDraft: (name) => AppMessage.ChangedWorkspaceNameDraft({ name }),
        onChangeSlugDraft: (slug) => AppMessage.ChangedWorkspaceSlugDraft({ slug }),
        onChangeTimezoneDraft: (timezone) => AppMessage.ChangedWorkspaceTimezoneDraft({ timezone }),
        onCopyWorkspaceId: AppMessage.CopiedValue({
          fieldId: "ws-id",
          label: "Workspace ID",
          value: workspace.id,
        }),
        onOpenDeleteWorkspaceModal: AppMessage.OpenedModal({ modal: "deleteWorkspace" }),
        onSaveWorkspaceIdentity: AppMessage.SavedWorkspaceIdentity(),
        onSaveWorkspaceTimezone: AppMessage.SavedWorkspaceTimezone(),
        slugDraft: model.wsSlugDraft,
        timezoneDraft: model.wsTimezoneDraft,
        workspace,
      }),
    SettingsLogs: () =>
      developerLogsSettingsView(h, {
        copiedFieldId: model.copiedFieldId,
        expandedLogId: model.expandedDevLogId,
        kindFilter: model.devLogKindFilter,
        notice: noticeFor(
          "logs",
          restrictedSectionStatus(workspace, {
            capability: "workspace:write",
            section: "enterprise",
            userId: account.id,
          }),
          "Only owners and editors can see logs",
        ),
        onChangeKindFilter: (filter) => AppMessage.ChangedDevLogKindFilter({ filter }),
        onChangeSearch: (query) => AppMessage.ChangedDevLogSearch({ query }),
        onChangeStatusFilter: (filter) => AppMessage.ChangedDevLogStatusFilter({ filter }),
        onClearFilters: AppMessage.ClearedDevLogFilters(),
        onCloseMenus: AppMessage.ClosedOverlays(),
        onCopyLogPayload: ({ fieldId, label, payload }) =>
          AppMessage.CopiedValue({ fieldId, label, value: payload }),
        onToggleExpandLog: (logId) => AppMessage.ToggledExpandedDevLog({ logId }),
        searchQuery: model.devLogSearch,
        statusFilter: model.devLogStatusFilter,
        workspace,
      }),
    SettingsMcp: () => {
      const mcpSnippetMap = buildMcpSnippets(runtimeMcpUrl);

      return developerMcpSettingsView(h, {
        activeClient: model.mcpClientTab,
        copiedFieldId: model.copiedFieldId,
        mcpUrl: runtimeMcpUrl,
        onCopyEndpoint: AppMessage.CopiedValue({
          fieldId: "mcp-endpoint",
          label: "MCP endpoint",
          value: runtimeMcpUrl,
        }),
        onCopySnippet: AppMessage.CopiedValue({
          fieldId: "mcp-snippet",
          label: "MCP config",
          value: mcpSnippetMap[model.mcpClientTab],
        }),
        onSelectClient: (client) => AppMessage.ChangedMcpClientTab({ client }),
      });
    },
    SettingsMembers: () =>
      workspaceMembersSettingsView(h, {
        copiedFieldId: model.copiedFieldId,
        notice: noticeFor("members", sectionStatus(workspace, "members")),
        onChangeSearch: (query) => AppMessage.ChangedMembersSearch({ query }),
        onClearFilters: AppMessage.ClearedMembersFilters(),
        onCloseMenus: AppMessage.ClosedOverlays(),
        onCopyInviteLink: (invitationId, email) =>
          AppMessage.CopiedValue({
            fieldId: `invite-${invitationId}`,
            label: "Invite link",
            value: appUrl(
              `/invite/${encodeURIComponent(invitationId)}?email=${encodeURIComponent(email)}&workspace=${encodeURIComponent(workspace.id)}&name=${encodeURIComponent(workspace.name)}`,
            ),
          }),
        onOpenInviteModal: AppMessage.OpenedModal({ modal: "inviteMember" }),
        onRemoveMember: (memberId) => AppMessage.RemovedMember({ memberId }),
        onRevokeInvitation: (invitationId) => AppMessage.RevokedInvitation({ invitationId }),
        onToggleRowMenu: (rowId) => AppMessage.ToggledRowMenu({ rowId }),
        onUpdateMemberRole: (memberId, role) => AppMessage.UpdatedMemberRole({ memberId, role }),
        openRowMenuId: model.openRowMenuId,
        searchQuery: model.membersSearch,
        workspace,
      }),
    SettingsOAuthApps: () =>
      developerOAuthAppsSettingsView(h, {
        ...(workspaceConnectedApps !== undefined ? { connectedApps: workspaceConnectedApps } : {}),
        copiedFieldId: model.copiedFieldId,
        notice: noticeFor(
          "OAuth apps",
          restrictedSectionStatus(workspace, {
            capability: "workspace:write",
            section: "enterprise",
            userId: account.id,
          }),
          "Only owners and editors can see OAuth apps",
        ),
        onCloseMenus: AppMessage.ClosedOverlays(),
        onCopyClientId: (appId, clientId) =>
          AppMessage.CopiedValue({
            fieldId: `oauth-${appId}`,
            label: "Client ID",
            value: clientId,
          }),
        onDeleteOAuthApp: (appId) => AppMessage.DeletedOAuthApp({ appId }),
        onOpenRegisterOAuthModal: AppMessage.OpenedModal({ modal: "registerOAuthApp" }),
        onRevokeOAuthApp: (appId) => AppMessage.RevokedOAuthApp({ appId }),
        onToggleRowMenu: (rowId) => AppMessage.ToggledRowMenu({ rowId }),
        openRowMenuId: model.openRowMenuId,
        workspace,
      }),
    SettingsSecurity: () =>
      noticeFor(
        "security settings",
        restrictedSectionStatus(workspace, {
          capability: "workspace:manage",
          section: "enterprise",
          userId: account.id,
        }),
        "Only owners can see security settings",
      ) ??
      workspaceSecuritySettingsView(h, {
        auditCategory: model.auditCategory,
        auditSearch: model.auditSearch,
        copiedFieldId: model.copiedFieldId,
        onChangeAuditCategory: (category) => AppMessage.ChangedAuditCategory({ category }),
        onChangeAuditSearch: (query) => AppMessage.ChangedAuditSearch({ query }),
        onChangeSamlCertificateDraft: (value) => AppMessage.ChangedSamlCertificateDraft({ value }),
        onChangeSamlDomainDraft: (value) => AppMessage.ChangedSamlDomainDraft({ value }),
        onChangeSamlEntryPointDraft: (value) => AppMessage.ChangedSamlEntryPointDraft({ value }),
        onChangeSamlIssuerDraft: (value) => AppMessage.ChangedSamlIssuerDraft({ value }),
        onChangeSamlMetadataUrlDraft: (url) => AppMessage.ChangedSamlMetadataUrlDraft({ url }),
        onClearAuditFilters: AppMessage.ClearedAuditFilters(),
        onCopySecurityValue: ({ fieldId, label, value }) =>
          AppMessage.CopiedValue({ fieldId, label, value }),
        onRotateScimToken: AppMessage.RotatedScimToken(),
        onSaveSamlConfig: AppMessage.SavedSamlConfig(),
        onToggleSamlEnabled: (enabled) => AppMessage.ToggledSamlEnabled({ enabled }),
        onToggleScimEnabled: (enabled) => AppMessage.ToggledScimEnabled({ enabled }),
        onVerifySamlDomain: AppMessage.VerifiedSamlDomain(),
        samlCertificateDraft: model.samlCertificateDraft,
        samlDomainDraft: model.samlDomainDraft,
        samlEntryPointDraft: model.samlEntryPointDraft,
        samlIssuerDraft: model.samlIssuerDraft,
        samlMetadataUrlDraft: model.samlMetadataUrlDraft,
        samlVerifyingDomain: model.samlVerifyingDomain,
        workspace,
      }),
    SettingsWebhooks: () =>
      developerWebhooksSettingsView(h, {
        isLiveMode: isLiveMutating(model),
        notice: noticeFor(
          "webhooks",
          restrictedSectionStatus(workspace, {
            capability: "webhooks:manage",
            section: "webhooks",
            userId: account.id,
          }),
          "Only owners can see webhooks",
        ),
        onCloseMenus: AppMessage.ClosedOverlays(),
        onCopySigningSecret: (webhookId) => {
          const hook = workspace.webhooks.find((item) => item.id === webhookId);

          return AppMessage.CopiedValue({
            fieldId: `wh-${webhookId}`,
            label: "Webhook secret",
            value: hook?.signingSecret ?? "",
          });
        },
        onDeleteWebhook: (webhookId) => AppMessage.DeletedWebhook({ webhookId }),
        onOpenCreateWebhookModal: AppMessage.OpenedModal({ modal: "createWebhook" }),
        onRotateSigningSecret: (webhookId) => AppMessage.RotatedWebhookSecret({ webhookId }),
        onSendTestWebhook: (webhookId) => AppMessage.SentTestWebhook({ webhookId }),
        onToggleRowMenu: (rowId) => AppMessage.ToggledRowMenu({ rowId }),
        onToggleWebhookActive: (webhookId) => AppMessage.ToggledWebhookActive({ webhookId }),
        openRowMenuId: model.openRowMenuId,
        workspace,
      }),
    Signup: () => null,
    WorkspaceIndex: () => null,
  });
};
