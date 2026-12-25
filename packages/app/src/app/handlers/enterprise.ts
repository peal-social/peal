import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Command } from "effect/ui";
import { EnterpriseBackendStateSchema } from "../../api/PealBackendClient.ts";
import { defaultDevLogsDisplayProps } from "../../features/settings/DeveloperSettingsViews.ts";
import { defaultWebhookEvents } from "../../features/settings/WebhookEventCatalog.ts";
import { defaultAuditDisplayProps } from "../../features/settings/WorkspaceSettingsViews.ts";
import {
  CreateApiKeyCommand,
  DeleteOAuthAppCommand,
  RegisterOAuthAppCommand,
  RegisterWebhookCommand,
  RevokeApiKeyCommand,
  RevokeOAuthAppCommand,
  RevokeWebhookCommand,
  RotateScimTokenCommand,
  RotateWebhookEndpointCommand,
  SaveSamlConfigCommand,
  SendTestWebhookCommand,
  ToggleScimCommand,
  VerifySamlDomainCommand,
} from "../AppCommands.ts";
import {
  activeWorkspaceOf,
  allApiKeyScopes,
  appendToast,
  mergeEnterpriseStateIntoWorkspace,
  scopesForPreset,
  toggleDisplayProp,
  updateActiveWorkspace,
  updateWorkspaceById,
} from "../AppHelpers.ts";
import type { AppMsg, AppUpdate } from "./shared.ts";
import {
  AppMessage,
  clearModalSubmittingForWorkspace,
  clearSamlVerifyingForWorkspace,
  hasWorkspaceId,
  isLiveMutating,
  isTargetWorkspaceActive,
  makeHydrateWorkspaceCmd,
  mapRemoteAction,
  planWorkspaceHydration,
  refreshSections,
  toSubscribableWebhookEvents,
} from "./shared.ts";

const applyWebhookSecretRevealWithHydration = (
  $: AppUpdate<"RemoteWebhookCreated"> | AppUpdate<"WebhookRotatedRemote">,
  options: {
    readonly activeExtraPatch: Partial<AppUpdate<"RemoteWebhookCreated">["model"]>;
    readonly extraPatch?: Partial<AppUpdate<"RemoteWebhookCreated">["model"]>;
    readonly isTargetActive: boolean;
    readonly nextSnap: AppUpdate<"RemoteWebhookCreated">["model"]["snapshot"];
    readonly secret: string;
    readonly toastTitle: string;
    readonly workspaceId: string;
  },
) => {
  const seq = $.model.nextSeq;
  const updatedTarget = options.nextSnap.workspaces.find((ws) => ws.id === options.workspaceId);
  const hydration =
    updatedTarget !== undefined && updatedTarget.id.length > 0
      ? planWorkspaceHydration($.model, updatedTarget, {
          refresh: { _tag: "Sections", sections: ["webhooks"] },
        })
      : undefined;

  const next = $.evolve({
    ...options.extraPatch,
    ...(options.isTargetActive
      ? {
          activeModal: "tokenReveal" as const,
          copiedFieldId: null,
          nextSeq: seq + 1,
          revealTokenLabel: "Webhook signing secret",
          revealTokenValue: options.secret,
          toasts: appendToast($.model.toasts, seq, options.toastTitle, "success"),
          ...options.activeExtraPatch,
        }
      : {}),
    snapshot: options.nextSnap,
    ...(hydration !== undefined
      ? {
          workspaceHydrationSeq: hydration.workspaceHydrationSeq,
          workspaceHydrationTracker: hydration.workspaceHydrationTracker,
        }
      : {}),
  });

  return updatedTarget !== undefined && hydration !== undefined
    ? next.run(
        makeHydrateWorkspaceCmd(
          $.model,
          updatedTarget,
          hydration.hydrationSeq,
          false,
          false,
          hydration.effectiveRefresh,
        ),
      )
    : next;
};

export const enterpriseHandlers = {
  ApiKeyCreatedRemote: (
    $: AppUpdate<"ApiKeyCreatedRemote">,
    {
      createdAt,
      error,
      id,
      name,
      ok,
      prefix,
      scopes,
      secret,
      workspaceId,
    }: AppMsg<"ApiKeyCreatedRemote">,
  ) => {
    const isTargetActive = isTargetWorkspaceActive($.model, workspaceId);
    const clearModal = clearModalSubmittingForWorkspace($.model, workspaceId, isTargetActive);
    if (!hasWorkspaceId($.model.snapshot, workspaceId)) {
      return Object.keys(clearModal).length > 0 ? $.evolve(clearModal) : $.model;
    }

    const seq = $.model.nextSeq;

    if (!ok) {
      if (!isTargetActive) {
        return Object.keys(clearModal).length > 0 ? $.evolve(clearModal) : $.model;
      }

      return $.evolve({
        ...clearModal,
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Could not create API key",
          "danger",
          error ?? "Server rejected the API key request.",
        ),
      });
    }

    const nextSnapshot = updateWorkspaceById($.model.snapshot, workspaceId, (ws) => ({
      ...ws,
      apiKeys: [
        {
          createdAt,
          id,
          lastUsedAt: "Never",
          name,
          prefix,
          scopes: [...scopes],
        },
        ...ws.apiKeys.filter((item) => item.id !== id),
      ],
    }));

    return $.evolve({
      ...clearModal,
      ...(isTargetActive
        ? {
            activeModal: "tokenReveal" as const,
            apiKeyPreset: "all" as const,
            apiKeyScopes: [...allApiKeyScopes],
            copiedFieldId: null,
            newApiKeyName: "",
            nextSeq: seq + 1,
            revealTokenLabel: `API key (${name})`,
            revealTokenValue: secret,
            toasts: appendToast($.model.toasts, seq, `API key "${name}" created`, "success"),
          }
        : {}),
      snapshot: nextSnapshot,
    });
  },

  ChangedAuditCategory: (
    $: AppUpdate<"ChangedAuditCategory">,
    { category }: AppMsg<"ChangedAuditCategory">,
  ) =>
    $.evolve({
      activeFilterCategory: null,
      auditCategory: category,
      filterPopoverQuery: "",
      openFilterBarMenu: null,
    }),

  ChangedAuditSearch: (
    $: AppUpdate<"ChangedAuditSearch">,
    { query }: AppMsg<"ChangedAuditSearch">,
  ) => $.evolve({ auditSearch: query }),

  ChangedAuditSort: ($: AppUpdate<"ChangedAuditSort">, { sort }: AppMsg<"ChangedAuditSort">) =>
    $.evolve({ auditSort: sort }),

  ChangedDevLogKindFilter: (
    $: AppUpdate<"ChangedDevLogKindFilter">,
    { filter }: AppMsg<"ChangedDevLogKindFilter">,
  ) =>
    $.evolve({
      activeFilterCategory: null,
      devLogKindFilter: filter,
      filterPopoverQuery: "",
      openFilterBarMenu: null,
    }),

  ChangedDevLogSearch: (
    $: AppUpdate<"ChangedDevLogSearch">,
    { query }: AppMsg<"ChangedDevLogSearch">,
  ) => $.evolve({ devLogSearch: query }),

  ChangedDevLogSort: ($: AppUpdate<"ChangedDevLogSort">, { sort }: AppMsg<"ChangedDevLogSort">) =>
    $.evolve({ devLogSort: sort }),

  ChangedDevLogStatusFilter: (
    $: AppUpdate<"ChangedDevLogStatusFilter">,
    { filter }: AppMsg<"ChangedDevLogStatusFilter">,
  ) =>
    $.evolve({
      activeFilterCategory: null,
      devLogStatusFilter: filter,
      filterPopoverQuery: "",
      openFilterBarMenu: null,
    }),

  ChangedMcpClientTab: (
    $: AppUpdate<"ChangedMcpClientTab">,
    { client }: AppMsg<"ChangedMcpClientTab">,
  ) => $.evolve({ copiedFieldId: null, mcpClientTab: client }),

  ChangedNewApiKeyName: (
    $: AppUpdate<"ChangedNewApiKeyName">,
    { name }: AppMsg<"ChangedNewApiKeyName">,
  ) => $.evolve({ newApiKeyName: name }),

  ChangedNewOAuthAppName: (
    $: AppUpdate<"ChangedNewOAuthAppName">,
    { name }: AppMsg<"ChangedNewOAuthAppName">,
  ) => $.evolve({ newOAuthAppName: name }),

  ChangedNewOAuthRedirectUri: (
    $: AppUpdate<"ChangedNewOAuthRedirectUri">,
    { uri }: AppMsg<"ChangedNewOAuthRedirectUri">,
  ) => $.evolve({ newOAuthRedirectUri: uri }),

  ChangedNewWebhookUrl: (
    $: AppUpdate<"ChangedNewWebhookUrl">,
    { url }: AppMsg<"ChangedNewWebhookUrl">,
  ) => $.evolve({ newWebhookUrl: url }),

  ChangedSamlCertificateDraft: (
    $: AppUpdate<"ChangedSamlCertificateDraft">,
    { value }: AppMsg<"ChangedSamlCertificateDraft">,
  ) => $.evolve({ samlCertificateDraft: value }),

  ChangedSamlDomainDraft: (
    $: AppUpdate<"ChangedSamlDomainDraft">,
    { value }: AppMsg<"ChangedSamlDomainDraft">,
  ) => $.evolve({ samlDomainDraft: value }),

  ChangedSamlEntryPointDraft: (
    $: AppUpdate<"ChangedSamlEntryPointDraft">,
    { value }: AppMsg<"ChangedSamlEntryPointDraft">,
  ) => $.evolve({ samlEntryPointDraft: value }),

  ChangedSamlIssuerDraft: (
    $: AppUpdate<"ChangedSamlIssuerDraft">,
    { value }: AppMsg<"ChangedSamlIssuerDraft">,
  ) => $.evolve({ samlIssuerDraft: value }),

  ChangedSamlMetadataUrlDraft: (
    $: AppUpdate<"ChangedSamlMetadataUrlDraft">,
    { url }: AppMsg<"ChangedSamlMetadataUrlDraft">,
  ) => $.evolve({ samlMetadataUrlDraft: url }),

  ClearedAuditFilters: ($: AppUpdate<"ClearedAuditFilters">) =>
    $.evolve({
      activeFilterCategory: null,
      auditCategory: "all" as const,
      auditSearch: "",
      filterPopoverQuery: "",
      openFilterBarMenu: null,
    }),

  ClearedDevLogFilters: ($: AppUpdate<"ClearedDevLogFilters">) =>
    $.evolve({
      activeFilterCategory: null,
      devLogKindFilter: "all" as const,
      devLogSearch: "",
      devLogStatusFilter: "all" as const,
      filterPopoverQuery: "",
      openFilterBarMenu: null,
    }),

  CreatedApiKey: ($: AppUpdate<"CreatedApiKey">) => {
    const name = $.model.newApiKeyName.trim();

    if (name.length < 2 || $.model.apiKeyScopes.length === 0 || $.model.modalSubmitting) {
      return $.model;
    }

    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const scopes = [...$.model.apiKeyScopes];

    // In live browser mode, NEVER fabricate a fake API key secret before HTTP 2xx!
    if (isLiveMutating($.model)) {
      return $.evolve({ modalSubmitting: true, submittingModalWorkspaceId: workspace.id }).run(
        CreateApiKeyCommand.make({
          name,
          scopes,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            res.ok && res.apiKey !== null
              ? AppMessage.ApiKeyCreatedRemote({
                  createdAt: res.apiKey.createdAtIso,
                  error: null,
                  id: res.apiKey.id,
                  name: res.apiKey.name,
                  ok: true,
                  prefix: res.apiKey.prefix,
                  scopes: [...res.apiKey.scopes],
                  secret: res.secret,
                  workspaceId: workspace.id,
                })
              : AppMessage.ApiKeyCreatedRemote({
                  createdAt: "",
                  error: res.error,
                  id: "",
                  name,
                  ok: false,
                  prefix: "",
                  scopes: [],
                  secret: "",
                  workspaceId: workspace.id,
                }),
          ),
        ),
      );
    }

    const prefix = `peal_demo_${String(seq)}a`;
    const fullSecret = `${prefix}7f4c92d8e1b04a6c`;

    return $.evolve({
      activeModal: "tokenReveal" as const,
      apiKeyPreset: "all" as const,
      apiKeyScopes: [...allApiKeyScopes],
      copiedFieldId: null,
      newApiKeyName: "",
      nextSeq: seq + 1,
      revealTokenLabel: "API key",
      revealTokenValue: fullSecret,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        apiKeys: [
          {
            createdAt: "Just now",
            id: `key_custom_${String(seq)}`,
            lastUsedAt: "Never",
            name,
            prefix,
            scopes,
          },
          ...ws.apiKeys,
        ],
      })),
      toasts: appendToast($.model.toasts, seq, `API key "${name}" created`, "success"),
    });
  },

  CreatedOAuthApp: ($: AppUpdate<"CreatedOAuthApp">) => {
    const name = $.model.newOAuthAppName.trim();
    const redirectUri = $.model.newOAuthRedirectUri.trim();

    if (name.length < 2 || redirectUri.length === 0 || $.model.modalSubmitting) {
      return $.model;
    }

    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const scopes = ["workspace:read", "workspace:write"];

    // In live browser mode, NEVER fabricate an OAuth app/secret before HTTP 2xx!
    if (isLiveMutating($.model)) {
      return $.evolve({ modalSubmitting: true, submittingModalWorkspaceId: workspace.id }).run(
        RegisterOAuthAppCommand.make({
          name,
          redirectUri,
          scopes,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            res.ok && res.app !== null
              ? AppMessage.OAuthAppRegisteredRemote({
                  clientId: res.app.clientId,
                  clientSecret: res.clientSecret,
                  error: null,
                  id: res.app.id,
                  name: res.app.name,
                  ok: true,
                  redirectUri: res.app.redirectUri,
                  scopes: [...res.app.scopes],
                  workspaceId: workspace.id,
                })
              : AppMessage.OAuthAppRegisteredRemote({
                  clientId: "",
                  clientSecret: null,
                  error: res.error,
                  id: "",
                  name,
                  ok: false,
                  redirectUri,
                  scopes: [],
                  workspaceId: workspace.id,
                }),
          ),
        ),
      );
    }

    return $.evolve({
      activeModal: "none" as const,
      newOAuthAppName: "",
      newOAuthRedirectUri: "",
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        oauthApps: [
          {
            clientId: `peal_oauth_${String(seq)}f1a`,
            createdAt: "Just now",
            id: `oauth_${String(seq)}`,
            name,
            redirectUri,
            scopes,
            status: "active" as const,
          },
          ...ws.oauthApps,
        ],
      })),
      toasts: appendToast($.model.toasts, seq, `Registered "${name}"`, "success"),
    });
  },

  CreatedWebhookEndpoint: ($: AppUpdate<"CreatedWebhookEndpoint">) => {
    const url = $.model.newWebhookUrl.trim();

    if (
      !url.startsWith("https://") ||
      $.model.newWebhookEvents.length === 0 ||
      $.model.modalSubmitting
    ) {
      return $.model;
    }

    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const events = toSubscribableWebhookEvents($.model.newWebhookEvents);

    if (isLiveMutating($.model)) {
      return $.evolve({ modalSubmitting: true, submittingModalWorkspaceId: workspace.id }).run(
        RegisterWebhookCommand.make({
          events: [...events],
          url,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            res.ok
              ? AppMessage.RemoteWebhookCreated({
                  endpointId: res.data.endpointId,
                  error: null,
                  events: [...events],
                  ok: true,
                  secret: res.data.secret,
                  url,
                  workspaceId: workspace.id,
                })
              : AppMessage.RemoteWebhookCreated({
                  endpointId: "",
                  error: res.error,
                  events: [],
                  ok: false,
                  secret: "",
                  url,
                  workspaceId: workspace.id,
                }),
          ),
        ),
      );
    }

    return $.evolve({
      activeModal: "none" as const,
      newWebhookEvents: [...defaultWebhookEvents],
      newWebhookUrl: "",
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        webhooks: [
          {
            active: true,
            events: [...events],
            id: `wh_${String(seq)}`,
            lastDeliveryStatus: "Pending first event",
            signingSecret: `whsec_demo_${String(seq)}92ab`,
            url,
          },
          ...ws.webhooks,
        ],
      })),
      toasts: appendToast($.model.toasts, seq, "Webhook endpoint created", "success"),
    });
  },

  DeletedOAuthApp: ($: AppUpdate<"DeletedOAuthApp">, { appId }: AppMsg<"DeletedOAuthApp">) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const clientId = workspace.oauthApps.find((app) => app.id === appId)?.clientId;

    if (isLiveMutating($.model)) {
      return $.evolve({ openRowMenuId: null }).run(
        DeleteOAuthAppCommand.make({ appId, workspaceId: workspace.id }).pipe(
          Command.map((res) =>
            AppMessage.EnterpriseStateHydrated({
              authoritative: true,
              error: res.ok ? null : res.error,
              notice: res.ok ? "OAuth application deleted" : null,
              ...(res.ok && clientId !== undefined ? { revokedClientId: clientId } : {}),
              state: res.state,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    return $.evolve({
      nextSeq: seq + 1,
      openRowMenuId: null,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        oauthApps: ws.oauthApps.filter((app) => app.id !== appId),
      })),
      toasts: appendToast($.model.toasts, seq, "OAuth application deleted", "info"),
    });
  },

  DeletedWebhook: ($: AppUpdate<"DeletedWebhook">, { webhookId }: AppMsg<"DeletedWebhook">) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const nextSnap = updateActiveWorkspace($.model.snapshot, (ws) => ({
      ...ws,
      webhooks: ws.webhooks.filter((hook) => hook.id !== webhookId),
    }));

    const next = $.evolve({
      nextSeq: seq + 1,
      openRowMenuId: null,
      snapshot: nextSnap,
      toasts: appendToast($.model.toasts, seq, "Webhook endpoint deleted", "info"),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        RevokeWebhookCommand.make({ endpointId: webhookId, workspaceId: workspace.id }).pipe(
          Command.map((res) => mapRemoteAction(res, null, refreshSections("webhooks"))),
        ),
      );
    }

    return next;
  },

  EnterpriseStateHydrated: (
    $: AppUpdate<"EnterpriseStateHydrated">,
    {
      authoritative,
      error,
      notice,
      revokedClientId,
      state,
      workspaceId,
    }: AppMsg<"EnterpriseStateHydrated">,
  ) => {
    const isTargetActive = isTargetWorkspaceActive($.model, workspaceId);
    const connectedApps = $.model.oauthGrants;
    const settled = {
      ...clearModalSubmittingForWorkspace($.model, workspaceId, isTargetActive),
      ...(revokedClientId !== undefined && connectedApps !== null
        ? {
            oauthGrants: {
              ...connectedApps,
              grants: connectedApps.grants.filter((grant) => grant.clientId !== revokedClientId),
            },
          }
        : {}),
    };
    if (!hasWorkspaceId($.model.snapshot, workspaceId)) {
      return Object.keys(settled).length > 0 ? $.evolve(settled) : $.model;
    }

    const seq = $.model.nextSeq;

    if (error !== undefined && error !== null) {
      if (!isTargetActive) {
        return Object.keys(settled).length > 0 ? $.evolve(settled) : $.model;
      }

      return $.evolve({
        ...settled,
        nextSeq: seq + 1,
        toasts: appendToast($.model.toasts, seq, "Action failed", "danger", error),
      });
    }

    const decoded = Schema.decodeUnknownOption(EnterpriseBackendStateSchema)(state);
    if (Option.isNone(decoded)) {
      if (!isTargetActive) {
        return Object.keys(settled).length > 0 ? $.evolve(settled) : $.model;
      }

      return notice !== undefined && notice !== null
        ? $.evolve({
            ...settled,
            nextSeq: seq + 1,
            toasts: appendToast($.model.toasts, seq, notice, "info"),
          })
        : $.evolve(settled);
    }

    const remote = decoded.value;
    const useAuthoritative = authoritative === true || !$.model.isDemoMode;

    return $.evolve({
      ...settled,
      ...(isTargetActive
        ? {
            ...(notice !== undefined && notice !== null
              ? {
                  nextSeq: seq + 1,
                  toasts: appendToast($.model.toasts, seq, notice, "success"),
                }
              : {}),
            samlCertificateDraft: useAuthoritative
              ? (remote.saml.certificate ?? "")
              : (remote.saml.certificate ?? $.model.samlCertificateDraft),
            samlDomainDraft: useAuthoritative
              ? remote.saml.domain
              : remote.saml.domain || $.model.samlDomainDraft,
            samlEntryPointDraft: useAuthoritative
              ? (remote.saml.entryPoint ?? "")
              : (remote.saml.entryPoint ?? $.model.samlEntryPointDraft),
            samlIssuerDraft: useAuthoritative
              ? (remote.saml.issuer ?? "")
              : (remote.saml.issuer ?? $.model.samlIssuerDraft),
            samlMetadataUrlDraft: useAuthoritative
              ? remote.saml.metadataUrl
              : remote.saml.metadataUrl || $.model.samlMetadataUrlDraft,
          }
        : {}),
      snapshot: updateWorkspaceById($.model.snapshot, workspaceId, (ws) =>
        mergeEnterpriseStateIntoWorkspace(ws, remote, { authoritative: useAuthoritative }),
      ),
    });
  },

  OAuthAppRegisteredRemote: (
    $: AppUpdate<"OAuthAppRegisteredRemote">,
    {
      clientId,
      clientSecret,
      error,
      id,
      name,
      ok,
      redirectUri,
      scopes,
      workspaceId,
    }: AppMsg<"OAuthAppRegisteredRemote">,
  ) => {
    const isTargetActive = isTargetWorkspaceActive($.model, workspaceId);
    const clearModal = clearModalSubmittingForWorkspace($.model, workspaceId, isTargetActive);
    if (!hasWorkspaceId($.model.snapshot, workspaceId)) {
      return Object.keys(clearModal).length > 0 ? $.evolve(clearModal) : $.model;
    }

    const seq = $.model.nextSeq;

    if (!ok) {
      if (!isTargetActive) {
        return Object.keys(clearModal).length > 0 ? $.evolve(clearModal) : $.model;
      }

      return $.evolve({
        ...clearModal,
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Could not register OAuth application",
          "danger",
          error ?? "Server rejected the OAuth app registration.",
        ),
      });
    }

    const nextSnapshot = updateWorkspaceById($.model.snapshot, workspaceId, (ws) => ({
      ...ws,
      oauthApps: [
        {
          clientId,
          createdAt: "Just now",
          id,
          name,
          redirectUri,
          scopes: [...scopes],
          status: "active" as const,
        },
        ...ws.oauthApps.filter((app) => app.id !== id && app.clientId !== clientId),
      ],
    }));

    return $.evolve({
      ...clearModal,
      ...(isTargetActive
        ? {
            activeModal: clientSecret !== null ? ("tokenReveal" as const) : ("none" as const),
            copiedFieldId: null,
            newOAuthAppName: "",
            newOAuthRedirectUri: "",
            nextSeq: seq + 1,
            ...(clientSecret !== null
              ? {
                  revealTokenLabel: `OAuth client secret (${name})`,
                  revealTokenValue: clientSecret,
                }
              : {}),
            toasts: appendToast($.model.toasts, seq, `Registered "${name}"`, "success"),
          }
        : {}),
      snapshot: nextSnapshot,
    });
  },

  RemoteWebhookCreated: (
    $: AppUpdate<"RemoteWebhookCreated">,
    { endpointId, error, events, ok, secret, url, workspaceId }: AppMsg<"RemoteWebhookCreated">,
  ) => {
    const isTargetActive = isTargetWorkspaceActive($.model, workspaceId);
    const clearModal = clearModalSubmittingForWorkspace($.model, workspaceId, isTargetActive);
    if (!hasWorkspaceId($.model.snapshot, workspaceId)) {
      return Object.keys(clearModal).length > 0 ? $.evolve(clearModal) : $.model;
    }

    const seq = $.model.nextSeq;
    if (!ok) {
      if (!isTargetActive) {
        return Object.keys(clearModal).length > 0 ? $.evolve(clearModal) : $.model;
      }

      return $.evolve({
        ...clearModal,
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Could not create webhook",
          "danger",
          error ?? "Server rejected webhook endpoint.",
        ),
      });
    }

    const nextSnap = updateWorkspaceById($.model.snapshot, workspaceId, (ws) => {
      const existing = ws.webhooks.find((hook) => hook.id === endpointId);

      return {
        ...ws,
        webhooks: [
          {
            active: true,
            events: [...events],
            id: endpointId,
            lastDeliveryStatus: existing?.lastDeliveryStatus ?? "Pending first event",
            signingSecret: secret,
            url,
          },
          ...ws.webhooks.filter((hook) => hook.id !== endpointId),
        ],
      };
    });

    return applyWebhookSecretRevealWithHydration($, {
      activeExtraPatch: {
        newWebhookEvents: [...defaultWebhookEvents],
        newWebhookUrl: "",
      },
      extraPatch: clearModal,
      isTargetActive,
      nextSnap,
      secret,
      toastTitle: "Webhook endpoint created",
      workspaceId,
    });
  },

  ResetAuditDisplay: ($: AppUpdate<"ResetAuditDisplay">) =>
    $.evolve({
      auditDisplayProps: [...defaultAuditDisplayProps],
      auditSort: "newest" as const,
    }),

  ResetDevLogsDisplay: ($: AppUpdate<"ResetDevLogsDisplay">) =>
    $.evolve({
      devLogSort: "newest" as const,
      devLogsDisplayProps: [...defaultDevLogsDisplayProps],
      devLogsShowChart: true,
    }),

  RevokedApiKey: ($: AppUpdate<"RevokedApiKey">, { keyId }: AppMsg<"RevokedApiKey">) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    if (isLiveMutating($.model)) {
      return $.evolve({ openRowMenuId: null }).run(
        RevokeApiKeyCommand.make({ keyId, workspaceId: workspace.id }).pipe(
          Command.map((res) =>
            AppMessage.EnterpriseStateHydrated({
              authoritative: true,
              error: res.ok ? null : res.error,
              notice: res.ok ? "API key revoked" : null,
              state: res.state,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    return $.evolve({
      nextSeq: seq + 1,
      openRowMenuId: null,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        apiKeys: ws.apiKeys.filter((item) => item.id !== keyId),
      })),
      toasts: appendToast($.model.toasts, seq, "API key revoked", "info"),
    });
  },

  RevokedOAuthApp: ($: AppUpdate<"RevokedOAuthApp">, { appId }: AppMsg<"RevokedOAuthApp">) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const clientId = workspace.oauthApps.find((app) => app.id === appId)?.clientId;

    if (isLiveMutating($.model)) {
      return $.evolve({ openRowMenuId: null }).run(
        RevokeOAuthAppCommand.make({ appId, workspaceId: workspace.id }).pipe(
          Command.map((res) =>
            AppMessage.EnterpriseStateHydrated({
              authoritative: true,
              error: res.ok ? null : res.error,
              notice: res.ok ? "OAuth application revoked" : null,
              ...(res.ok && clientId !== undefined ? { revokedClientId: clientId } : {}),
              state: res.state,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    return $.evolve({
      nextSeq: seq + 1,
      openRowMenuId: null,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        oauthApps: ws.oauthApps.map((app) =>
          app.id === appId ? { ...app, status: "revoked" as const } : app,
        ),
      })),
      toasts: appendToast($.model.toasts, seq, "OAuth application revoked", "info"),
    });
  },

  RotatedScimToken: ($: AppUpdate<"RotatedScimToken">) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    // In live browser mode, NEVER fabricate a fake SCIM token before HTTP 2xx!
    if (isLiveMutating($.model)) {
      return $.evolve({ copiedFieldId: null }).run(
        RotateScimTokenCommand.make({ workspaceId: workspace.id }).pipe(
          Command.map((res) =>
            res.ok && res.scim !== null
              ? AppMessage.ScimTokenRotatedRemote({
                  error: null,
                  ok: true,
                  token: res.token,
                  tokenPrefix: res.scim.tokenPrefix,
                  workspaceId: workspace.id,
                })
              : AppMessage.ScimTokenRotatedRemote({
                  error: res.error,
                  ok: false,
                  token: "",
                  tokenPrefix: "",
                  workspaceId: workspace.id,
                }),
          ),
        ),
      );
    }

    const prefix = `peal_scim_${String(seq)}b`;
    const fullSecret = `${prefix}94c8e1d7a2f06b3e`;

    return $.evolve({
      activeModal: "tokenReveal" as const,
      copiedFieldId: null,
      nextSeq: seq + 1,
      revealTokenLabel: "SCIM bearer token",
      revealTokenValue: fullSecret,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        scim: { ...ws.scim, tokenPrefix: prefix },
      })),
      toasts: appendToast($.model.toasts, seq, "SCIM bearer token rotated", "success"),
    });
  },

  RotatedWebhookSecret: (
    $: AppUpdate<"RotatedWebhookSecret">,
    { webhookId }: AppMsg<"RotatedWebhookSecret">,
  ) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    if (isLiveMutating($.model)) {
      const hook = workspace.webhooks.find((item) => item.id === webhookId);
      if (hook === undefined) {
        return $.evolve({ openRowMenuId: null });
      }

      return $.evolve({ openRowMenuId: null }).run(
        RotateWebhookEndpointCommand.make({
          events: [...toSubscribableWebhookEvents(hook.events)],
          oldEndpointId: hook.id,
          url: hook.url,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.WebhookRotatedRemote({
              error: res.ok ? null : res.error,
              newEndpointId: res.ok ? res.data.endpointId : "",
              ok: res.ok,
              oldEndpointId: hook.id,
              secret: res.ok ? res.data.secret : "",
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    const nextSecret = `whsec_demo_rot_${String(seq)}e9a1f4c2`;

    return $.evolve({
      activeModal: "tokenReveal" as const,
      copiedFieldId: null,
      nextSeq: seq + 1,
      openRowMenuId: null,
      revealTokenLabel: "Webhook signing secret",
      revealTokenValue: nextSecret,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        webhooks: ws.webhooks.map((hook) =>
          hook.id === webhookId ? { ...hook, signingSecret: nextSecret } : hook,
        ),
      })),
      toasts: appendToast($.model.toasts, seq, "Webhook signing secret rotated", "success"),
    });
  },

  SamlDomainVerifiedRemote: (
    $: AppUpdate<"SamlDomainVerifiedRemote">,
    { error, reason, state, verified, workspaceId }: AppMsg<"SamlDomainVerifiedRemote">,
  ) => {
    const isTargetActive = isTargetWorkspaceActive($.model, workspaceId);
    const clearSaml = clearSamlVerifyingForWorkspace($.model, workspaceId, isTargetActive);
    if (!hasWorkspaceId($.model.snapshot, workspaceId)) {
      return Object.keys(clearSaml).length > 0 ? $.evolve(clearSaml) : $.model;
    }

    const seq = $.model.nextSeq;
    const decoded = Schema.decodeUnknownOption(EnterpriseBackendStateSchema)(state);

    return $.evolve({
      ...clearSaml,
      ...(isTargetActive
        ? {
            nextSeq: seq + 1,
            toasts: appendToast(
              $.model.toasts,
              seq,
              verified ? "SAML domain DNS verified" : "DNS TXT record not found yet",
              verified ? "success" : "warning",
              verified ? undefined : (reason ?? error ?? undefined),
            ),
          }
        : {}),
      ...(Option.isSome(decoded)
        ? {
            snapshot: updateWorkspaceById($.model.snapshot, workspaceId, (ws) =>
              mergeEnterpriseStateIntoWorkspace(ws, decoded.value, { authoritative: true }),
            ),
          }
        : {}),
    });
  },

  SavedSamlConfig: ($: AppUpdate<"SavedSamlConfig">) => {
    const url = $.model.samlMetadataUrlDraft.trim();
    const domain = $.model.samlDomainDraft.trim().toLowerCase();
    const entryPoint = $.model.samlEntryPointDraft.trim();
    const issuer = $.model.samlIssuerDraft.trim();
    const certificate = $.model.samlCertificateDraft.trim();
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    if (isLiveMutating($.model)) {
      return $.evolve({ nextSeq: seq + 1 }).run(
        SaveSamlConfigCommand.make({
          certificate,
          domain,
          enabled: workspace.samlSso.enabled,
          entityId: workspace.samlSso.entityId,
          entryPoint,
          issuer,
          metadataUrl: url,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.EnterpriseStateHydrated({
              authoritative: true,
              error: res.ok ? null : res.error,
              notice: res.ok ? (res.registrationWarning ?? "SAML SSO configuration saved") : null,
              state: res.state,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    return $.evolve({
      nextSeq: seq + 1,
      samlMetadataUrlDraft: url,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        samlSso: {
          ...ws.samlSso,
          certificate,
          domain,
          entryPoint,
          issuer,
          metadataUrl: url,
        },
      })),
      toasts: appendToast($.model.toasts, seq, "SAML SSO configuration saved", "success"),
    });
  },

  ScimTokenRotatedRemote: (
    $: AppUpdate<"ScimTokenRotatedRemote">,
    { error, ok, token, tokenPrefix, workspaceId }: AppMsg<"ScimTokenRotatedRemote">,
  ) => {
    if (!hasWorkspaceId($.model.snapshot, workspaceId)) {
      return $.model;
    }

    const isTargetActive = isTargetWorkspaceActive($.model, workspaceId);
    const seq = $.model.nextSeq;
    if (!ok) {
      if (!isTargetActive) {
        return $.model;
      }

      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Could not rotate SCIM token",
          "danger",
          error ?? "Server rejected SCIM token rotation.",
        ),
      });
    }

    const nextSnapshot = updateWorkspaceById($.model.snapshot, workspaceId, (ws) => ({
      ...ws,
      scim: { ...ws.scim, enabled: true, tokenPrefix },
    }));

    return $.evolve({
      ...(isTargetActive
        ? {
            activeModal: "tokenReveal" as const,
            copiedFieldId: null,
            nextSeq: seq + 1,
            revealTokenLabel: "SCIM bearer token",
            revealTokenValue: token,
            toasts: appendToast($.model.toasts, seq, "SCIM bearer token rotated", "success"),
          }
        : {}),
      snapshot: nextSnapshot,
    });
  },

  SelectedApiKeyPreset: (
    $: AppUpdate<"SelectedApiKeyPreset">,
    { preset }: AppMsg<"SelectedApiKeyPreset">,
  ) =>
    $.evolve({
      apiKeyPreset: preset,
      apiKeyScopes: [...scopesForPreset(preset)],
    }),

  SentTestWebhook: ($: AppUpdate<"SentTestWebhook">, { webhookId }: AppMsg<"SentTestWebhook">) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    if (isLiveMutating($.model)) {
      return $.evolve({
        nextSeq: seq + 1,
        openRowMenuId: null,
        toasts: appendToast($.model.toasts, seq, "Sending test webhook…", "info"),
      }).run(
        SendTestWebhookCommand.make({
          endpointId: webhookId,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.WebhookTestCompleted({
              deliveryStatus: res.ok
                ? `${res.data.data.status.toUpperCase()}${res.data.data.statusCode !== null ? ` (${String(res.data.data.statusCode)})` : ""} · ${res.data.data.eventType}`
                : "Test delivery failed",
              error: res.ok ? null : res.error,
              ok: res.ok,
              webhookId,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    return $.evolve({
      nextSeq: seq + 1,
      openRowMenuId: null,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        webhooks: ws.webhooks.map((hook) =>
          hook.id === webhookId
            ? { ...hook, lastDeliveryStatus: "200 OK · 98ms (test event verified)" }
            : hook,
        ),
      })),
      toasts: appendToast($.model.toasts, seq, "Test webhook delivered (200 OK)", "success"),
    });
  },

  WebhookTestCompleted: (
    $: AppUpdate<"WebhookTestCompleted">,
    { deliveryStatus, error, ok, webhookId, workspaceId }: AppMsg<"WebhookTestCompleted">,
  ) => {
    if (!hasWorkspaceId($.model.snapshot, workspaceId)) {
      return $.model;
    }

    const seq = $.model.nextSeq;
    const nextSnapshot = updateWorkspaceById($.model.snapshot, workspaceId, (ws) => ({
      ...ws,
      webhooks: ws.webhooks.map((hook) =>
        hook.id === webhookId ? { ...hook, lastDeliveryStatus: deliveryStatus } : hook,
      ),
    }));

    return $.evolve({
      nextSeq: seq + 1,
      snapshot: nextSnapshot,
      toasts: appendToast(
        $.model.toasts,
        seq,
        ok ? "Test webhook queued" : "Test webhook failed",
        ok ? "success" : "danger",
        ok ? deliveryStatus : (error ?? "Server rejected the test webhook."),
      ),
    });
  },

  ToggledApiKeyScope: (
    $: AppUpdate<"ToggledApiKeyScope">,
    { scope }: AppMsg<"ToggledApiKeyScope">,
  ) => {
    const exists = $.model.apiKeyScopes.includes(scope);
    const nextScopes = exists
      ? $.model.apiKeyScopes.filter((item) => item !== scope)
      : [...$.model.apiKeyScopes, scope];

    return $.evolve({ apiKeyScopes: nextScopes });
  },

  ToggledAuditDisplayProp: (
    $: AppUpdate<"ToggledAuditDisplayProp">,
    { propId }: AppMsg<"ToggledAuditDisplayProp">,
  ) => $.evolve({ auditDisplayProps: toggleDisplayProp($.model.auditDisplayProps, propId) }),

  ToggledDevLogsDisplayProp: (
    $: AppUpdate<"ToggledDevLogsDisplayProp">,
    { propId }: AppMsg<"ToggledDevLogsDisplayProp">,
  ) => $.evolve({ devLogsDisplayProps: toggleDisplayProp($.model.devLogsDisplayProps, propId) }),

  ToggledDevLogsVolumeChart: (
    $: AppUpdate<"ToggledDevLogsVolumeChart">,
    { show }: AppMsg<"ToggledDevLogsVolumeChart">,
  ) => $.evolve({ devLogsShowChart: show }),

  ToggledExpandedDevLog: (
    $: AppUpdate<"ToggledExpandedDevLog">,
    { logId }: AppMsg<"ToggledExpandedDevLog">,
  ) => $.evolve({ expandedDevLogId: $.model.expandedDevLogId === logId ? null : logId }),

  ToggledMcpSnippet: ($: AppUpdate<"ToggledMcpSnippet">) =>
    $.evolve({ mcpSnippetOpen: !$.model.mcpSnippetOpen }),

  ToggledSamlEnabled: (
    $: AppUpdate<"ToggledSamlEnabled">,
    { enabled }: AppMsg<"ToggledSamlEnabled">,
  ) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    if (isLiveMutating($.model)) {
      return $.evolve({ nextSeq: seq + 1 }).run(
        SaveSamlConfigCommand.make({
          certificate: $.model.samlCertificateDraft.trim() || (workspace.samlSso.certificate ?? ""),
          domain: $.model.samlDomainDraft.trim().toLowerCase() || workspace.samlSso.domain,
          enabled,
          entityId: workspace.samlSso.entityId,
          entryPoint: $.model.samlEntryPointDraft.trim() || (workspace.samlSso.entryPoint ?? ""),
          issuer: $.model.samlIssuerDraft.trim() || (workspace.samlSso.issuer ?? ""),
          metadataUrl: $.model.samlMetadataUrlDraft.trim() || workspace.samlSso.metadataUrl,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.EnterpriseStateHydrated({
              authoritative: true,
              error: res.ok ? null : res.error,
              notice: res.ok
                ? (res.registrationWarning ??
                  (enabled ? "SAML 2.0 SSO enabled" : "SAML 2.0 SSO disabled"))
                : null,
              state: res.state,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    return $.evolve({
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        samlSso: { ...ws.samlSso, enabled },
      })),
      toasts: appendToast(
        $.model.toasts,
        seq,
        enabled ? "SAML 2.0 SSO enabled" : "SAML 2.0 SSO disabled",
        "info",
      ),
    });
  },

  ToggledScimEnabled: (
    $: AppUpdate<"ToggledScimEnabled">,
    { enabled }: AppMsg<"ToggledScimEnabled">,
  ) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    if (isLiveMutating($.model)) {
      const scimSuccessNotice = enabled
        ? "SCIM directory sync enabled"
        : "SCIM directory sync paused";

      return $.evolve({ nextSeq: seq + 1 }).run(
        ToggleScimCommand.make({ enabled, workspaceId: workspace.id }).pipe(
          Command.map((res) =>
            AppMessage.EnterpriseStateHydrated({
              authoritative: true,
              error: res.ok ? null : res.error,
              notice: res.ok ? scimSuccessNotice : null,
              state: res.state,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    return $.evolve({
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        scim: { ...ws.scim, enabled },
      })),
      toasts: appendToast(
        $.model.toasts,
        seq,
        enabled ? "SCIM directory sync enabled" : "SCIM directory sync paused",
        "info",
      ),
    });
  },

  ToggledWebhookActive: (
    $: AppUpdate<"ToggledWebhookActive">,
    { webhookId }: AppMsg<"ToggledWebhookActive">,
  ) => {
    const seq = $.model.nextSeq;

    return $.evolve({
      nextSeq: seq + 1,
      openRowMenuId: null,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        webhooks: ws.webhooks.map((hook) =>
          hook.id === webhookId ? { ...hook, active: !hook.active } : hook,
        ),
      })),
      toasts: appendToast($.model.toasts, seq, "Webhook status updated", "info"),
    });
  },

  ToggledWebhookEvent: (
    $: AppUpdate<"ToggledWebhookEvent">,
    { eventName }: AppMsg<"ToggledWebhookEvent">,
  ) => {
    const exists = $.model.newWebhookEvents.includes(eventName);
    const nextEvents = exists
      ? $.model.newWebhookEvents.filter((item) => item !== eventName)
      : [...$.model.newWebhookEvents, eventName];

    return $.evolve({ newWebhookEvents: nextEvents });
  },

  VerifiedSamlDomain: ($: AppUpdate<"VerifiedSamlDomain">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    if (!isLiveMutating($.model)) {
      const seq = $.model.nextSeq;

      return $.evolve({
        nextSeq: seq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          samlSso: { ...ws.samlSso, domainVerified: true },
        })),
        toasts: appendToast($.model.toasts, seq, "SAML domain verified (demo)", "success"),
      });
    }

    if ($.model.samlVerifyingDomain) {
      return $.model;
    }

    return $.evolve({
      samlVerifyingDomain: true,
      samlVerifyingDomainWorkspaceId: workspace.id,
    }).run(
      VerifySamlDomainCommand.make({ workspaceId: workspace.id }).pipe(
        Command.map((res) =>
          AppMessage.SamlDomainVerifiedRemote({
            error: res.error,
            reason: res.reason,
            state: res.state,
            verified: res.verified,
            workspaceId: workspace.id,
          }),
        ),
      ),
    );
  },

  WebhookRotatedRemote: (
    $: AppUpdate<"WebhookRotatedRemote">,
    {
      error,
      newEndpointId,
      ok,
      oldEndpointId,
      secret,
      workspaceId,
    }: AppMsg<"WebhookRotatedRemote">,
  ) => {
    if (!hasWorkspaceId($.model.snapshot, workspaceId)) {
      return $.model;
    }

    const isTargetActive = isTargetWorkspaceActive($.model, workspaceId);
    const seq = $.model.nextSeq;
    if (!ok || newEndpointId.length === 0) {
      if (!isTargetActive) {
        return $.model;
      }

      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Could not rotate webhook secret",
          "danger",
          error ?? "Server rejected webhook secret rotation.",
        ),
      });
    }

    const nextSnap = updateWorkspaceById($.model.snapshot, workspaceId, (ws) => ({
      ...ws,
      webhooks: ws.webhooks.map((hook) =>
        hook.id === oldEndpointId ? { ...hook, id: newEndpointId, signingSecret: secret } : hook,
      ),
    }));

    return applyWebhookSecretRevealWithHydration($, {
      activeExtraPatch: { openRowMenuId: null },
      isTargetActive,
      nextSnap,
      secret,
      toastTitle: "Webhook signing secret rotated",
      workspaceId,
    });
  },
};
