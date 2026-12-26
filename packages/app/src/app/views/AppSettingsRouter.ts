import type { Html } from "effect/ui/html";
import { appUrl } from "../../api/PealBackendClient.ts";
import {
  AccountAppearanceSettingsView,
  AccountGeneralSettingsView,
  AccountNotificationsSettingsView,
  AccountSecuritySettingsView,
} from "../../features/settings/AccountSettingsViews.ts";
import {
  buildMcpSnippets,
  DeveloperApiKeysSettingsView,
  DeveloperLogsSettingsView,
  DeveloperMcpSettingsView,
  DeveloperOAuthAppsSettingsView,
  DeveloperWebhooksSettingsView,
} from "../../features/settings/DeveloperSettingsViews.ts";
import {
  WorkspaceBillingSettingsView,
  WorkspaceConnectionsSettingsView,
  WorkspaceGeneralSettingsView,
  WorkspaceMembersSettingsView,
  WorkspaceSecuritySettingsView,
} from "../../features/settings/WorkspaceSettingsViews.ts";
import { AppRoute } from "../../routes.ts";
import type { SampleWorkspace } from "../../state/WorkspaceData.ts";
import { effectiveAnalyticsConsentOf } from "../handlers/privacy.ts";
import type { AppModel } from "../handlers/shared.ts";
import { AppMessage, isLiveMutating } from "../handlers/shared.ts";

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
export const renderSettingsRoute = (h: Html.H<AppMessage>, ctx: SettingsRenderContext) => {
  const { model, runtimeHostPrefix, runtimeMcpUrl, workspace } = ctx;
  const { account } = model.snapshot;
  const resolvedAccountId =
    account.id !== undefined && account.id.length > 0 ? account.id : "user_demo";
  const accountConnectedApps = connectedAppsOf(model, "");
  const workspaceConnectedApps = connectedAppsOf(model, workspace.id);

  return AppRoute.match(model.route, {
    AccountSettings: () =>
      AccountGeneralSettingsView(h, {
        account,
        accountDeleted: model.accountDeleted,
        analyticsConsent: model.isDemoMode ? "unavailable" : effectiveAnalyticsConsentOf(model),
        avatarDraft: model.acctAvatarDraft,
        avatarMenuOpen: model.identityMediaMenuOpen,
        copiedFieldId: model.copiedFieldId,
        defaultWorkspaceDraft: model.acctDefaultWorkspaceDraft,
        emailDraft: model.acctEmailDraft,
        isDemoMode: model.isDemoMode || workspace.sampleDataActive,
        isLiveMode: isLiveMutating(model),
        nameDraft: model.acctNameDraft,
        onChangeAvatarDraft: (initials) => AppMessage.ChangedAccountAvatarDraft({ initials }),
        onChangeDefaultWorkspaceDraft: (slug) =>
          AppMessage.ChangedAccountDefaultWorkspaceDraft({ slug }),
        onChangeEmailDraft: (email) => AppMessage.ChangedAccountEmailDraft({ email }),
        onChangeNameDraft: (name) => AppMessage.ChangedAccountNameDraft({ name }),
        onChooseAnalyticsConsent: (choice) => AppMessage.ChoseAnalyticsConsent({ choice }),
        onCloseAvatarMenu: AppMessage.ClosedOverlays(),
        onCopyUserId: AppMessage.CopiedValue({
          fieldId: "acct-user-id",
          label: "User ID",
          value: resolvedAccountId,
        }),
        onOpenDeleteAccountModal: AppMessage.OpenedModal({ modal: "deleteAccount" }),
        onSaveAccountDefaultWorkspace: AppMessage.SavedAccountDefaultWorkspace(),
        onSaveAccountIdentity: AppMessage.SavedAccountIdentity(),
        onSelectAvatarFile: (filename) =>
          AppMessage.SelectedIdentityMediaFile({ filename, scope: "account" }),
        onToggleAvatarMenu: AppMessage.ToggledIdentityMediaMenu(),
        workspaces: model.snapshot.workspaces,
      }),
    AccountSettingsAppearance: () =>
      AccountAppearanceSettingsView(h, {
        onChangeTheme: (theme) => AppMessage.ChangedTheme({ theme }),
        systemDark: model.systemDark,
        theme: model.theme,
      }),
    AccountSettingsNotifications: () =>
      AccountNotificationsSettingsView(h, {
        isLiveMode: isLiveMutating(model),
        notifications: account.notifications,
        onToggleNotification: (key, enabled) =>
          AppMessage.ToggledAccountNotification({ enabled, key }),
      }),
    AccountSettingsSecurity: () =>
      AccountSecuritySettingsView(h, {
        account,
        ...(accountConnectedApps !== undefined
          ? {
              connectedApps: {
                ...accountConnectedApps,
                workspaceName: (workspaceId: string) =>
                  model.snapshot.workspaces.find((ws) => ws.id === workspaceId)?.name ??
                  workspaceId,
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
      DeveloperApiKeysSettingsView(h, {
        copiedFieldId: model.copiedFieldId,
        onCloseMenus: AppMessage.ClosedOverlays(),
        onCopyKeyPrefix: (keyId, prefix) =>
          AppMessage.CopiedValue({
            fieldId: `apikey-${keyId}`,
            label: "API key prefix",
            value: prefix,
          }),
        onOpenCreateApiKeyModal: AppMessage.OpenedModal({ modal: "createApiKey" }),
        onRevokeApiKey: (keyId) => AppMessage.RevokedApiKey({ keyId }),
        onToggleRowMenu: (rowId) => AppMessage.ToggledRowMenu({ rowId }),
        openRowMenuId: model.openRowMenuId,
        workspace,
      }),
    SettingsBilling: () =>
      WorkspaceBillingSettingsView(h, {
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
      WorkspaceConnectionsSettingsView(h, {
        activeFilterCategory: model.activeFilterCategory,
        copiedFieldId: model.copiedFieldId,
        displayProps: model.connectionsDisplayProps,
        filterQuery: model.filterPopoverQuery,
        healthFilter: model.connectionsHealthFilter,
        onBackFilterCategory: AppMessage.BackedFilterCategory(),
        onChangeFilterQuery: (query) => AppMessage.ChangedFilterPopoverQuery({ query }),
        onChangeHealthFilter: (filter) => AppMessage.ChangedConnectionsHealthFilter({ filter }),
        onChangePlatformFilter: (filter) => AppMessage.ChangedConnectionsPlatformFilter({ filter }),
        onChangeSearch: (query) => AppMessage.ChangedConnectionsSearch({ query }),
        onChangeSort: (sort) => AppMessage.ChangedConnectionsSort({ sort }),
        onClearFilters: AppMessage.ClearedConnectionsFilters(),
        onCloseMenus: AppMessage.ClosedOverlays(),
        onCopyConnectLink: (linkId, url) =>
          AppMessage.CopiedValue({
            fieldId: `connect-link-${linkId}`,
            label: "Client connect link",
            value: url,
          }),
        onCopyHandle: (handle) =>
          AppMessage.CopiedValue({
            fieldId: `handle-${handle}`,
            label: "Handle",
            value: handle,
          }),
        onDisconnectConnection: (connectionId) =>
          AppMessage.DisconnectedConnection({ connectionId }),
        onOpenAddConnectionModal: AppMessage.OpenedModal({ modal: "addConnection" }),
        onOpenFilterCategory: (categoryId) => AppMessage.OpenedFilterCategory({ categoryId }),
        onReconnectConnection: (connectionId) => AppMessage.ReconnectedConnection({ connectionId }),
        onResetDisplay: AppMessage.ResetConnectionsDisplay(),
        onResumeConnections: (connectionIds) => AppMessage.ResumedConnections({ connectionIds }),
        onSeePlans: AppMessage.NavigatedToSettings({ page: "billing" }),
        onRevokeConnectLink: (connectLinkId) => AppMessage.RevokedConnectLink({ connectLinkId }),
        onToggleDisplayProp: (propId) => AppMessage.ToggledConnectionsDisplayProp({ propId }),
        onToggleFilterBarMenu: (menu) => AppMessage.ToggledFilterBarMenu({ menu }),
        onToggleOnlyExpiring: (onlyExpiring) =>
          AppMessage.ToggledConnectionsOnlyExpiring({ onlyExpiring }),
        onToggleRowMenu: (rowId) => AppMessage.ToggledRowMenu({ rowId }),
        onToggleXAnalyticsOptIn: (connectionId, enabled) =>
          AppMessage.ToggledXAnalyticsOptIn({ connectionId, enabled }),
        onlyExpiring: model.connectionsOnlyExpiring,
        openFilterBarMenu: model.openFilterBarMenu,
        openRowMenuId: model.openRowMenuId,
        platformFilter: model.connectionsPlatformFilter,
        searchQuery: model.connectionsSearch,
        serverBillingEnabled: model.serverBillingEnabled,
        sort: model.connectionsSort,
        workspace,
      }),
    SettingsGeneral: () =>
      WorkspaceGeneralSettingsView(h, {
        copiedFieldId: model.copiedFieldId,
        erasureCompleted: model.erasureCompleted,
        hostPrefix: runtimeHostPrefix,
        isLiveMode: isLiveMutating(model),
        logoColorDraft: model.wsLogoColorDraft,
        logoMenuOpen: model.identityMediaMenuOpen,
        nameDraft: model.wsNameDraft,
        onChangeLogoColorDraft: (color) => AppMessage.ChangedWorkspaceLogoColorDraft({ color }),
        onChangeNameDraft: (name) => AppMessage.ChangedWorkspaceNameDraft({ name }),
        onChangeSlugDraft: (slug) => AppMessage.ChangedWorkspaceSlugDraft({ slug }),
        onChangeTimezoneDraft: (timezone) => AppMessage.ChangedWorkspaceTimezoneDraft({ timezone }),
        onCloseLogoMenu: AppMessage.ClosedOverlays(),
        onCopyWorkspaceId: AppMessage.CopiedValue({
          fieldId: "ws-id",
          label: "Workspace ID",
          value: workspace.id,
        }),
        onOpenDeleteWorkspaceModal: AppMessage.OpenedModal({ modal: "deleteWorkspace" }),
        onSaveWorkspaceIdentity: AppMessage.SavedWorkspaceIdentity(),
        onSaveWorkspaceTimezone: AppMessage.SavedWorkspaceTimezone(),
        onSelectLogoFile: (filename) =>
          AppMessage.SelectedIdentityMediaFile({ filename, scope: "workspace" }),
        onToggleLogoMenu: AppMessage.ToggledIdentityMediaMenu(),
        slugDraft: model.wsSlugDraft,
        timezoneDraft: model.wsTimezoneDraft,
        workspace,
      }),
    SettingsLogs: () =>
      DeveloperLogsSettingsView(h, {
        activeFilterCategory: model.activeFilterCategory,
        copiedFieldId: model.copiedFieldId,
        displayProps: model.devLogsDisplayProps,
        expandedLogId: model.expandedDevLogId,
        filterQuery: model.filterPopoverQuery,
        kindFilter: model.devLogKindFilter,
        onBackFilterCategory: AppMessage.BackedFilterCategory(),
        onChangeFilterQuery: (query) => AppMessage.ChangedFilterPopoverQuery({ query }),
        onChangeKindFilter: (filter) => AppMessage.ChangedDevLogKindFilter({ filter }),
        onChangeSearch: (query) => AppMessage.ChangedDevLogSearch({ query }),
        onChangeSort: (sort) => AppMessage.ChangedDevLogSort({ sort }),
        onChangeStatusFilter: (filter) => AppMessage.ChangedDevLogStatusFilter({ filter }),
        onClearFilters: AppMessage.ClearedDevLogFilters(),
        onCloseMenus: AppMessage.ClosedOverlays(),
        onCopyLogPayload: (fieldId, label, value) =>
          AppMessage.CopiedValue({ fieldId, label, value }),
        onOpenFilterCategory: (categoryId) => AppMessage.OpenedFilterCategory({ categoryId }),
        onResetDisplay: AppMessage.ResetDevLogsDisplay(),
        onToggleDisplayProp: (propId) => AppMessage.ToggledDevLogsDisplayProp({ propId }),
        onToggleExpandLog: (logId) => AppMessage.ToggledExpandedDevLog({ logId }),
        onToggleFilterBarMenu: (menu) => AppMessage.ToggledFilterBarMenu({ menu }),
        onToggleVolumeChart: (show) => AppMessage.ToggledDevLogsVolumeChart({ show }),
        openFilterBarMenu: model.openFilterBarMenu,
        searchQuery: model.devLogSearch,
        showVolumeChart: model.devLogsShowChart,
        sort: model.devLogSort,
        statusFilter: model.devLogStatusFilter,
        workspace,
      }),
    SettingsMcp: () => {
      const mcpSnippetMap = buildMcpSnippets(runtimeMcpUrl);

      return DeveloperMcpSettingsView(h, {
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
      WorkspaceMembersSettingsView(h, {
        activeFilterCategory: model.activeFilterCategory,
        activeTab: model.membersTab,
        copiedFieldId: model.copiedFieldId,
        displayProps: model.membersDisplayProps,
        filterQuery: model.filterPopoverQuery,
        onBackFilterCategory: AppMessage.BackedFilterCategory(),
        onChangeFilterQuery: (query) => AppMessage.ChangedFilterPopoverQuery({ query }),
        onChangeRoleFilter: (filter) => AppMessage.ChangedMembersRoleFilter({ filter }),
        onChangeSearch: (query) => AppMessage.ChangedMembersSearch({ query }),
        onChangeSort: (sort) => AppMessage.ChangedMembersSort({ sort }),
        onClearFilters: AppMessage.ClearedMembersFilters(),
        onCloseMenus: AppMessage.ClosedOverlays(),
        onCopyInviteLink: (invitationId, email) =>
          AppMessage.CopiedValue({
            fieldId: `invite-${invitationId}`,
            label: "Invite link",
            value: appUrl(
              `/invite/${encodeURIComponent(invitationId)}?email=${encodeURIComponent(email)}&workspace=${encodeURIComponent(workspace.id)}`,
            ),
          }),
        onOpenFilterCategory: (categoryId) => AppMessage.OpenedFilterCategory({ categoryId }),
        onOpenInviteModal: AppMessage.OpenedModal({ modal: "inviteMember" }),
        onRemoveMember: (memberId) => AppMessage.RemovedMember({ memberId }),
        onResetDisplay: AppMessage.ResetMembersDisplay(),
        onRevokeInvitation: (invitationId) => AppMessage.RevokedInvitation({ invitationId }),
        onSelectTab: (tab) => AppMessage.ChangedMembersTab({ tab }),
        onToggleDisplayProp: (propId) => AppMessage.ToggledMembersDisplayProp({ propId }),
        onToggleFilterBarMenu: (menu) => AppMessage.ToggledFilterBarMenu({ menu }),
        onToggleRowMenu: (rowId) => AppMessage.ToggledRowMenu({ rowId }),
        onUpdateMemberRole: (memberId, role) => AppMessage.UpdatedMemberRole({ memberId, role }),
        openFilterBarMenu: model.openFilterBarMenu,
        openRowMenuId: model.openRowMenuId,
        roleFilter: model.membersRoleFilter,
        searchQuery: model.membersSearch,
        sort: model.membersSort,
        workspace,
      }),
    SettingsOAuthApps: () =>
      DeveloperOAuthAppsSettingsView(h, {
        ...(workspaceConnectedApps !== undefined ? { connectedApps: workspaceConnectedApps } : {}),
        copiedFieldId: model.copiedFieldId,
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
      WorkspaceSecuritySettingsView(h, {
        activeFilterCategory: model.activeFilterCategory,
        auditCategory: model.auditCategory,
        auditSearch: model.auditSearch,
        auditSort: model.auditSort,
        copiedFieldId: model.copiedFieldId,
        displayProps: model.auditDisplayProps,
        filterQuery: model.filterPopoverQuery,
        onBackFilterCategory: AppMessage.BackedFilterCategory(),
        onChangeAuditCategory: (category) => AppMessage.ChangedAuditCategory({ category }),
        onChangeAuditSearch: (query) => AppMessage.ChangedAuditSearch({ query }),
        onChangeAuditSort: (sort) => AppMessage.ChangedAuditSort({ sort }),
        onChangeFilterQuery: (query) => AppMessage.ChangedFilterPopoverQuery({ query }),
        onChangeSamlCertificateDraft: (value) => AppMessage.ChangedSamlCertificateDraft({ value }),
        onChangeSamlDomainDraft: (value) => AppMessage.ChangedSamlDomainDraft({ value }),
        onChangeSamlEntryPointDraft: (value) => AppMessage.ChangedSamlEntryPointDraft({ value }),
        onChangeSamlIssuerDraft: (value) => AppMessage.ChangedSamlIssuerDraft({ value }),
        onChangeSamlMetadataUrlDraft: (url) => AppMessage.ChangedSamlMetadataUrlDraft({ url }),
        onClearAuditFilters: AppMessage.ClearedAuditFilters(),
        onCloseMenus: AppMessage.ClosedOverlays(),
        onCopySecurityValue: (fieldId, label, value) =>
          AppMessage.CopiedValue({ fieldId, label, value }),
        onOpenFilterCategory: (categoryId) => AppMessage.OpenedFilterCategory({ categoryId }),
        onResetDisplay: AppMessage.ResetAuditDisplay(),
        onRotateScimToken: AppMessage.RotatedScimToken(),
        onSaveSamlConfig: AppMessage.SavedSamlConfig(),
        onToggleDisplayProp: (propId) => AppMessage.ToggledAuditDisplayProp({ propId }),
        onToggleFilterBarMenu: (menu) => AppMessage.ToggledFilterBarMenu({ menu }),
        onToggleSamlEnabled: (enabled) => AppMessage.ToggledSamlEnabled({ enabled }),
        onToggleScimEnabled: (enabled) => AppMessage.ToggledScimEnabled({ enabled }),
        onVerifySamlDomain: AppMessage.VerifiedSamlDomain(),
        openFilterBarMenu: model.openFilterBarMenu,
        samlCertificateDraft: model.samlCertificateDraft,
        samlDomainDraft: model.samlDomainDraft,
        samlEntryPointDraft: model.samlEntryPointDraft,
        samlIssuerDraft: model.samlIssuerDraft,
        samlMetadataUrlDraft: model.samlMetadataUrlDraft,
        samlVerifyingDomain: model.samlVerifyingDomain,
        workspace,
      }),
    SettingsWebhooks: () =>
      DeveloperWebhooksSettingsView(h, {
        copiedFieldId: model.copiedFieldId,
        isLiveMode: isLiveMutating(model),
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
