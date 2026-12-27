import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Command } from "effect/ui";
import { EnterpriseBackendStateSchema } from "../../api/PealBackendClient.ts";
import { defaultWebhookEvents } from "../../features/settings/WebhookEventCatalog.ts";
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
  updateActiveWorkspace,
  updateWorkspaceById,
} from "../AppHelpers.ts";
import { oldEndpointToastId } from "../WorkspaceToasts.ts";
import type { AppMsg, AppUpdate } from "./shared.ts";
import {
  allocateWorkspaceHydration,
  AppMessage,
  clearModalSubmittingForWorkspace,
  clearSamlVerifyingForWorkspace,
  hasWorkspaceId,
  isLiveMutating,
  isTargetWorkspaceActive,
  makeHydrateWorkspaceCmd,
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
    readonly toastTitle: string | null;
    readonly workspaceId: string;
  },
) => {
  const seq = $.model.nextSeq;
  const updatedTarget = options.nextSnap.workspaces.find(
    (workspace) => workspace.id === options.workspaceId,
  );
  const hydration =
    updatedTarget !== undefined && updatedTarget.id.length > 0
      ? allocateWorkspaceHydration($.model, updatedTarget.id)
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
          ...(options.toastTitle !== null
            ? { toasts: appendToast($.model.toasts, seq, options.toastTitle, "success") }
            : {}),
          ...options.activeExtraPatch,
        }
      : {}),
    snapshot: options.nextSnap,
    ...(hydration !== undefined ? { workspaceHydrationSeq: hydration.workspaceHydrationSeq } : {}),
  });

  return updatedTarget !== undefined && hydration !== undefined
    ? next.run(makeHydrateWorkspaceCmd($.model, updatedTarget, hydration.hydrationSeq, false))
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
          error ?? "Try again in a minute.",
        ),
      });
    }

    const nextSnapshot = updateWorkspaceById($.model.snapshot, workspaceId, (workspace) => ({
      ...workspace,
      apiKeys: [
        {
          createdAt,
          id,
          lastUsedAt: "Never",
          name,
          prefix,
          scopes: [...scopes],
        },
        ...workspace.apiKeys.filter((item) => item.id !== id),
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
      auditCategory: category,
    }),

  ChangedAuditSearch: (
    $: AppUpdate<"ChangedAuditSearch">,
    { query }: AppMsg<"ChangedAuditSearch">,
  ) => $.evolve({ auditSearch: query }),

  ChangedDevLogKindFilter: (
    $: AppUpdate<"ChangedDevLogKindFilter">,
    { filter }: AppMsg<"ChangedDevLogKindFilter">,
  ) =>
    $.evolve({
      devLogKindFilter: filter,
    }),

  ChangedDevLogSearch: (
    $: AppUpdate<"ChangedDevLogSearch">,
    { query }: AppMsg<"ChangedDevLogSearch">,
  ) => $.evolve({ devLogSearch: query }),

  ChangedDevLogStatusFilter: (
    $: AppUpdate<"ChangedDevLogStatusFilter">,
    { filter }: AppMsg<"ChangedDevLogStatusFilter">,
  ) =>
    $.evolve({
      devLogStatusFilter: filter,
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
      auditCategory: "all" as const,
      auditSearch: "",
    }),

  ClearedDevLogFilters: ($: AppUpdate<"ClearedDevLogFilters">) =>
    $.evolve({
      devLogKindFilter: "all" as const,
      devLogSearch: "",
      devLogStatusFilter: "all" as const,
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
          Command.map((result) =>
            result.ok && result.apiKey !== null
              ? AppMessage.ApiKeyCreatedRemote({
                  createdAt: result.apiKey.createdAtIso,
                  error: null,
                  id: result.apiKey.id,
                  name: result.apiKey.name,
                  ok: true,
                  prefix: result.apiKey.prefix,
                  scopes: [...result.apiKey.scopes],
                  secret: result.secret,
                  workspaceId: workspace.id,
                })
              : AppMessage.ApiKeyCreatedRemote({
                  createdAt: "",
                  error: result.error,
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
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        apiKeys: [
          {
            createdAt: "Just now",
            id: `key_custom_${String(seq)}`,
            lastUsedAt: "Never",
            name,
            prefix,
            scopes,
          },
          ...workspace.apiKeys,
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
          Command.map((result) =>
            result.ok && result.app !== null
              ? AppMessage.OAuthAppRegisteredRemote({
                  clientId: result.app.clientId,
                  clientSecret: result.clientSecret,
                  error: null,
                  id: result.app.id,
                  name: result.app.name,
                  ok: true,
                  redirectUri: result.app.redirectUri,
                  scopes: [...result.app.scopes],
                  workspaceId: workspace.id,
                })
              : AppMessage.OAuthAppRegisteredRemote({
                  clientId: "",
                  clientSecret: null,
                  error: result.error,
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
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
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
          ...workspace.oauthApps,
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
          Command.map((result) =>
            result.ok
              ? AppMessage.RemoteWebhookCreated({
                  endpointId: result.data.endpointId,
                  error: null,
                  events: [...events],
                  ok: true,
                  secret: result.data.secret,
                  url,
                  workspaceId: workspace.id,
                })
              : AppMessage.RemoteWebhookCreated({
                  endpointId: "",
                  error: result.error,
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
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        webhooks: [
          {
            active: true,
            events: [...events],
            id: `wh_${String(seq)}`,
            lastDeliveryStatus: "Pending first event",
            signingSecret: `whsec_demo_${String(seq)}92ab`,
            url,
          },
          ...workspace.webhooks,
        ],
      })),
      toasts: appendToast($.model.toasts, seq, "Webhook created", "success"),
    });
  },

  DeletedOAuthApp: ($: AppUpdate<"DeletedOAuthApp">, { appId }: AppMsg<"DeletedOAuthApp">) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const clientId = workspace.oauthApps.find((app) => app.id === appId)?.clientId;

    if (isLiveMutating($.model)) {
      return $.evolve({ openRowMenuId: null }).run(
        DeleteOAuthAppCommand.make({ appId, workspaceId: workspace.id }).pipe(
          Command.map((result) =>
            AppMessage.EnterpriseStateHydrated({
              authoritative: true,
              error: result.ok ? null : result.error,
              notice: result.ok ? "App deleted" : null,
              ...(result.ok && clientId !== undefined ? { revokedClientId: clientId } : {}),
              state: result.state,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    return $.evolve({
      nextSeq: seq + 1,
      openRowMenuId: null,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        oauthApps: workspace.oauthApps.filter((app) => app.id !== appId),
      })),
      toasts: appendToast($.model.toasts, seq, "App deleted", "info"),
    });
  },

  DeletedWebhook: ($: AppUpdate<"DeletedWebhook">, { webhookId }: AppMsg<"DeletedWebhook">) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    // It still gets events until the server says it's gone, so its row and mark wait for that.
    if (
      isLiveMutating($.model) &&
      workspace.webhooks.some((hook) => hook.id === webhookId && hook.replaced === true)
    ) {
      return $.evolve({
        dismissedToastIds: [...$.model.dismissedToastIds, oldEndpointToastId(webhookId)],
        openRowMenuId: null,
      }).run(
        RevokeWebhookCommand.make({ endpointId: webhookId, workspaceId: workspace.id }).pipe(
          Command.map((result) =>
            AppMessage.OldWebhookDeleteCompleted({
              // Someone else may have deleted it already.
              deleted: result.ok || result.status === 404,
              webhookId,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    const nextSnap = updateActiveWorkspace($.model.snapshot, (workspace) => ({
      ...workspace,
      webhooks: workspace.webhooks.filter((hook) => hook.id !== webhookId),
    }));

    const next = $.evolve({
      nextSeq: seq + 1,
      openRowMenuId: null,
      snapshot: nextSnap,
      toasts: appendToast($.model.toasts, seq, "Webhook deleted", "info"),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        RevokeWebhookCommand.make({ endpointId: webhookId, workspaceId: workspace.id }).pipe(
          Command.map((result) =>
            AppMessage.RemoteActionCompleted({
              error: result.ok ? null : result.error,
              ok: result.ok,
              successMessage: null,
            }),
          ),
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
        toasts: appendToast($.model.toasts, seq, "That didn't work", "danger", error),
      });
    }

    const maybeEnterpriseState = Schema.decodeUnknownOption(EnterpriseBackendStateSchema)(state);
    if (Option.isNone(maybeEnterpriseState)) {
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

    const remote = maybeEnterpriseState.value;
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
      snapshot: updateWorkspaceById($.model.snapshot, workspaceId, (workspace) =>
        mergeEnterpriseStateIntoWorkspace(workspace, remote, { authoritative: useAuthoritative }),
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
          "Couldn't register the app",
          "danger",
          error ?? "Check the redirect address, then try again.",
        ),
      });
    }

    const nextSnapshot = updateWorkspaceById($.model.snapshot, workspaceId, (workspace) => ({
      ...workspace,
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
        ...workspace.oauthApps.filter((app) => app.id !== id && app.clientId !== clientId),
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

  OldWebhookDeleteCompleted: (
    $: AppUpdate<"OldWebhookDeleteCompleted">,
    { deleted, webhookId, workspaceId }: AppMsg<"OldWebhookDeleteCompleted">,
  ) => {
    if (!deleted) {
      // The warning comes back. It already says what's wrong and has the button to try again.
      const toastId = oldEndpointToastId(webhookId);

      return $.evolve({
        dismissedToastIds: $.model.dismissedToastIds.filter((id) => id !== toastId),
      });
    }

    const workspace = $.model.snapshot.workspaces.find(({ id }) => id === workspaceId);
    if (workspace === undefined) {
      return $.model;
    }

    const seq = $.model.nextSeq;
    const { hydrationSeq, workspaceHydrationSeq } = allocateWorkspaceHydration(
      $.model,
      workspaceId,
    );

    return $.evolve({
      ...(isTargetWorkspaceActive($.model, workspaceId)
        ? {
            nextSeq: seq + 1,
            toasts: appendToast($.model.toasts, seq, "Old endpoint deleted", "info"),
          }
        : {}),
      snapshot: updateWorkspaceById($.model.snapshot, workspaceId, (workspace) => ({
        ...workspace,
        webhooks: workspace.webhooks.filter((hook) => hook.id !== webhookId),
      })),
      workspaceHydrationSeq,
    }).run(makeHydrateWorkspaceCmd($.model, workspace, hydrationSeq, false));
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
          error ?? "Check the address, then try again.",
        ),
      });
    }

    const nextSnap = updateWorkspaceById($.model.snapshot, workspaceId, (workspace) => {
      const existing = workspace.webhooks.find((hook) => hook.id === endpointId);

      return {
        ...workspace,
        webhooks: [
          {
            active: true,
            events: [...events],
            id: endpointId,
            lastDeliveryStatus: existing?.lastDeliveryStatus ?? "Pending first event",
            signingSecret: secret,
            url,
          },
          ...workspace.webhooks.filter((hook) => hook.id !== endpointId),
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
      toastTitle: "Webhook created",
      workspaceId,
    });
  },

  RevokedApiKey: ($: AppUpdate<"RevokedApiKey">, { keyId }: AppMsg<"RevokedApiKey">) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    if (isLiveMutating($.model)) {
      return $.evolve({ openRowMenuId: null }).run(
        RevokeApiKeyCommand.make({ keyId, workspaceId: workspace.id }).pipe(
          Command.map((result) =>
            AppMessage.EnterpriseStateHydrated({
              authoritative: true,
              error: result.ok ? null : result.error,
              notice: result.ok ? "API key revoked" : null,
              state: result.state,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    return $.evolve({
      nextSeq: seq + 1,
      openRowMenuId: null,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        apiKeys: workspace.apiKeys.filter((item) => item.id !== keyId),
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
          Command.map((result) =>
            AppMessage.EnterpriseStateHydrated({
              authoritative: true,
              error: result.ok ? null : result.error,
              notice: result.ok ? "App revoked" : null,
              ...(result.ok && clientId !== undefined ? { revokedClientId: clientId } : {}),
              state: result.state,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    return $.evolve({
      nextSeq: seq + 1,
      openRowMenuId: null,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        oauthApps: workspace.oauthApps.map((app) =>
          app.id === appId ? { ...app, status: "revoked" as const } : app,
        ),
      })),
      toasts: appendToast($.model.toasts, seq, "App revoked", "info"),
    });
  },

  RotatedScimToken: ($: AppUpdate<"RotatedScimToken">) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    // In live browser mode, NEVER fabricate a fake SCIM token before HTTP 2xx!
    if (isLiveMutating($.model)) {
      return $.evolve({ copiedFieldId: null }).run(
        RotateScimTokenCommand.make({ workspaceId: workspace.id }).pipe(
          Command.map((result) =>
            result.ok && result.scim !== null
              ? AppMessage.ScimTokenRotatedRemote({
                  error: null,
                  ok: true,
                  token: result.token,
                  tokenPrefix: result.scim.tokenPrefix,
                  workspaceId: workspace.id,
                })
              : AppMessage.ScimTokenRotatedRemote({
                  error: result.error,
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
      revealTokenLabel: "Directory sync token",
      revealTokenValue: fullSecret,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        scim: { ...workspace.scim, tokenPrefix: prefix },
      })),
      toasts: appendToast($.model.toasts, seq, "New directory sync token ready", "success"),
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
          Command.map((result) =>
            AppMessage.WebhookRotatedRemote({
              error: result.ok ? null : result.error,
              newEndpointId: result.ok ? result.data.endpointId : "",
              ok: result.ok,
              oldEndpointId: hook.id,
              oldEndpointRevoked: result.ok && result.data.oldEndpointRevoked,
              secret: result.ok ? result.data.secret : "",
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
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        webhooks: workspace.webhooks.map((hook) =>
          hook.id === webhookId ? { ...hook, signingSecret: nextSecret } : hook,
        ),
      })),
      toasts: appendToast($.model.toasts, seq, "New signing secret ready", "success"),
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
    const maybeEnterpriseState = Schema.decodeUnknownOption(EnterpriseBackendStateSchema)(state);

    return $.evolve({
      ...clearSaml,
      ...(isTargetActive
        ? {
            nextSeq: seq + 1,
            toasts: appendToast(
              $.model.toasts,
              seq,
              verified ? "Domain verified" : "Peal can't see the TXT record yet",
              verified ? "success" : "warning",
              verified ? undefined : (reason ?? error ?? undefined),
            ),
          }
        : {}),
      ...(Option.isSome(maybeEnterpriseState)
        ? {
            snapshot: updateWorkspaceById($.model.snapshot, workspaceId, (workspace) =>
              mergeEnterpriseStateIntoWorkspace(workspace, maybeEnterpriseState.value, {
                authoritative: true,
              }),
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
          Command.map((result) =>
            AppMessage.EnterpriseStateHydrated({
              authoritative: true,
              error: result.ok ? null : result.error,
              notice: result.ok ? (result.registrationWarning ?? "Single sign-on saved") : null,
              state: result.state,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    return $.evolve({
      nextSeq: seq + 1,
      samlMetadataUrlDraft: url,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        samlSso: {
          ...workspace.samlSso,
          certificate,
          domain,
          entryPoint,
          issuer,
          metadataUrl: url,
        },
      })),
      toasts: appendToast($.model.toasts, seq, "Single sign-on saved", "success"),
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
          "Couldn't make a new token",
          "danger",
          error ?? "Try again in a minute.",
        ),
      });
    }

    const nextSnapshot = updateWorkspaceById($.model.snapshot, workspaceId, (workspace) => ({
      ...workspace,
      scim: { ...workspace.scim, enabled: true, tokenPrefix },
    }));

    return $.evolve({
      ...(isTargetActive
        ? {
            activeModal: "tokenReveal" as const,
            copiedFieldId: null,
            nextSeq: seq + 1,
            revealTokenLabel: "Directory sync token",
            revealTokenValue: token,
            toasts: appendToast($.model.toasts, seq, "New directory sync token ready", "success"),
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
        toasts: appendToast($.model.toasts, seq, "Sending a test event…", "info"),
      }).run(
        SendTestWebhookCommand.make({
          endpointId: webhookId,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((result) =>
            AppMessage.WebhookTestCompleted({
              deliveryStatus: result.ok
                ? `${result.data.data.status.toUpperCase()}${result.data.data.statusCode !== null ? ` (${String(result.data.data.statusCode)})` : ""} · ${result.data.data.eventType}`
                : "Test delivery failed",
              error: result.ok ? null : result.error,
              ok: result.ok,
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
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        webhooks: workspace.webhooks.map((hook) =>
          hook.id === webhookId
            ? { ...hook, lastDeliveryStatus: "200 OK · 98ms (test event verified)" }
            : hook,
        ),
      })),
      toasts: appendToast($.model.toasts, seq, "Test event delivered", "success"),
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
    const nextSnapshot = updateWorkspaceById($.model.snapshot, workspaceId, (workspace) => ({
      ...workspace,
      webhooks: workspace.webhooks.map((hook) =>
        hook.id === webhookId ? { ...hook, lastDeliveryStatus: deliveryStatus } : hook,
      ),
    }));

    return $.evolve({
      nextSeq: seq + 1,
      snapshot: nextSnapshot,
      toasts: appendToast(
        $.model.toasts,
        seq,
        ok ? "Test event on its way" : "Test event failed",
        ok ? "success" : "danger",
        ok ? deliveryStatus : (error ?? "Try again in a minute."),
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

  ToggledExpandedDevLog: (
    $: AppUpdate<"ToggledExpandedDevLog">,
    { logId }: AppMsg<"ToggledExpandedDevLog">,
  ) => $.evolve({ expandedDevLogId: $.model.expandedDevLogId === logId ? null : logId }),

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
          Command.map((result) =>
            AppMessage.EnterpriseStateHydrated({
              authoritative: true,
              error: result.ok ? null : result.error,
              notice: result.ok
                ? (result.registrationWarning ??
                  (enabled ? "Single sign-on is on" : "Single sign-on is off"))
                : null,
              state: result.state,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    return $.evolve({
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        samlSso: { ...workspace.samlSso, enabled },
      })),
      toasts: appendToast(
        $.model.toasts,
        seq,
        enabled ? "Single sign-on is on" : "Single sign-on is off",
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
      const scimSuccessNotice = enabled ? "Directory sync is on" : "Directory sync is off";

      return $.evolve({ nextSeq: seq + 1 }).run(
        ToggleScimCommand.make({ enabled, workspaceId: workspace.id }).pipe(
          Command.map((result) =>
            AppMessage.EnterpriseStateHydrated({
              authoritative: true,
              error: result.ok ? null : result.error,
              notice: result.ok ? scimSuccessNotice : null,
              state: result.state,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    return $.evolve({
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        scim: { ...workspace.scim, enabled },
      })),
      toasts: appendToast(
        $.model.toasts,
        seq,
        enabled ? "Directory sync is on" : "Directory sync is off",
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
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        webhooks: workspace.webhooks.map((hook) =>
          hook.id === webhookId ? { ...hook, active: !hook.active } : hook,
        ),
      })),
      toasts: appendToast($.model.toasts, seq, "Webhook updated", "info"),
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
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          samlSso: { ...workspace.samlSso, domainVerified: true },
        })),
        toasts: appendToast($.model.toasts, seq, "Domain verified", "success"),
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
        Command.map((result) =>
          AppMessage.SamlDomainVerifiedRemote({
            error: result.error,
            reason: result.reason,
            state: result.state,
            verified: result.verified,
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
      oldEndpointRevoked,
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
          "Couldn't make a new secret",
          "danger",
          error ?? "Try again in a minute.",
        ),
      });
    }

    const nextSnap = updateWorkspaceById($.model.snapshot, workspaceId, (workspace) => ({
      ...workspace,
      webhooks: workspace.webhooks.flatMap((hook) =>
        hook.id === oldEndpointId
          ? [
              { ...hook, id: newEndpointId, signingSecret: secret },
              ...(oldEndpointRevoked ? [] : [{ ...hook, replaced: true }]),
            ]
          : [hook],
      ),
    }));

    return applyWebhookSecretRevealWithHydration($, {
      activeExtraPatch: { openRowMenuId: null },
      isTargetActive,
      nextSnap,
      secret,
      // An old endpoint that is still active has a toast of its own.
      toastTitle: oldEndpointRevoked ? "New signing secret ready" : null,
      workspaceId,
    });
  },
};
