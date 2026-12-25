import { adNetworkMeta } from "@peal/ui/app";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Command, Subscription } from "effect/ui";
import type { LinkedInLoginKind, OAuthProvidersStatus } from "../../api/PealBackendClient.ts";
import {
  appUrl,
  getByoXAppRemote,
  isLinkedInLoginKind,
  isTikTokAdsConfigured,
} from "../../api/PealBackendClient.ts";
import { defaultConnectionsDisplayProps } from "../../features/settings/WorkspaceSettingsViews.ts";
import { saveLastLoginMethod } from "../../persistence/AppPersistence.ts";
import { workspaceAddressOf } from "../../state/WorkspaceAddress.ts";
import { currentUserRoleOf } from "../../state/WorkspaceData.ts";
import { captureAppEvent } from "../../telemetry/PostHogClient.ts";
import {
  ConfigureXGuardrailCommand,
  ConnectBlueskyCommand,
  CreateConnectLinkCommand,
  DeleteByoXAppCommand,
  DisconnectSocialAccountCommand,
  RevokeConnectLinkCommand,
  SaveByoXAppCommand,
  ResumeSocialAccountsCommand,
  SetXAnalyticsOptInCommand,
  StartAdOAuthCommand,
  StartPublicConnectAdCommand,
  StartPublicConnectSocialCommand,
  StartSocialAuthCommand,
  StartSocialOAuthCommand,
} from "../AppCommands.ts";
import {
  activeWorkspaceOf,
  appendToast,
  AppNavigation,
  copyTextSafely,
  toggleDisplayProp,
  updateActiveWorkspace,
  updateWorkspaceById,
} from "../AppHelpers.ts";
import type { AppModel, AppMsg, AppUpdate } from "./shared.ts";
import {
  AppMessage,
  clearModalSubmittingForWorkspace,
  hasWorkspaceId,
  isLiveMutating,
  isTargetWorkspaceActive,
  mapRemoteAction,
  parseConnectedFromLocationSearch,
  persistTargetWorkspaceIfLive,
} from "./shared.ts";

const linkedInLoginConfigured = (
  linkedinProvider: OAuthProvidersStatus["social"]["linkedin"] | undefined,
  loginKind: LinkedInLoginKind,
): boolean => {
  if (linkedinProvider === undefined) {
    return true;
  }

  if (loginKind === "linkedinPage") {
    return linkedinProvider.pagesConfigured ?? linkedinProvider.configured;
  }

  return linkedinProvider.profileConfigured ?? linkedinProvider.configured;
};

const resolveLinkedInLoginKind = (
  linkedinProvider: OAuthProvidersStatus["social"]["linkedin"] | undefined,
  requested: LinkedInLoginKind | undefined,
): LinkedInLoginKind => {
  if (requested !== undefined) {
    return requested;
  }

  if (
    linkedinProvider !== undefined &&
    !(linkedinProvider.profileConfigured ?? linkedinProvider.configured) &&
    (linkedinProvider.pagesConfigured ?? linkedinProvider.configured)
  ) {
    return "linkedinPage";
  }

  return "linkedinProfile";
};

const linkedInDisplayLabel = (loginKind: LinkedInLoginKind): string =>
  loginKind === "linkedinPage" ? "LinkedIn Company Page" : "LinkedIn Profile";

const byoXReconnectToastDescription = (count: number): string =>
  count === 1
    ? "1 existing X account is connected with a different X app. Reconnect it in Settings → Connections to publish through your BYO X App."
    : `${String(count)} existing X accounts are connected with a different X app. Reconnect them in Settings → Connections to publish through your BYO X App.`;

/** Active workspace id when the billing page needs owner-only BYO X app details. */
const byoXAppWorkspaceOf = (model: AppModel): string | null => {
  if (model.route._tag !== "SettingsBilling") {
    return null;
  }
  const workspace = activeWorkspaceOf(model.snapshot);
  if (
    workspace.id.length === 0 ||
    currentUserRoleOf(workspace, model.snapshot.account.id) !== "owner"
  ) {
    return null;
  }

  return workspace.id;
};

export const byoXAppSubscriptions = (model: AppModel) => {
  const signedIn = isLiveMutating(model) && model.authStatus === "authenticated";
  const workspaceId = signedIn ? byoXAppWorkspaceOf(model) : null;

  return [
    workspaceId !== null &&
      Subscription.make("byoXApp", workspaceId, (id) =>
        Stream.fromEffect(
          Effect.promise(() => getByoXAppRemote(id)).pipe(
            Effect.map((state) => AppMessage.ByoXAppLoadedRemote({ state, workspaceId: id })),
          ),
        ),
      ),
  ];
};

export const connectionsHandlers = {
  ByoXAppLoadedRemote: (
    $: AppUpdate<"ByoXAppLoadedRemote">,
    { state, workspaceId }: AppMsg<"ByoXAppLoadedRemote">,
  ) => {
    // Fail-closed on 503/network errors (`state === null`): never overwrite existing BYO X state.
    if (state === null) {
      return $.model;
    }

    const existing = $.model.snapshot.workspaces.find((ws) => ws.id === workspaceId);
    if (existing === undefined) {
      return $.model;
    }

    const nextClientId = state.clientId ?? null;
    const sameClient = state.configured && existing.byoXAppClientId === nextClientId;
    const preservedCount = sameClient ? (existing.byoXConnectionsOnOtherClient ?? 0) : 0;
    const nextOtherClientCount = state.configured
      ? Math.max(0, state.connectionsOnOtherClient ?? preservedCount)
      : 0;
    const isTargetActive = isTargetWorkspaceActive($.model, workspaceId);
    const shouldSyncClientIdDraft =
      isTargetActive && $.model.byoXClientIdDraft === (existing.byoXAppClientId ?? "");

    return $.evolve({
      ...(shouldSyncClientIdDraft ? { byoXClientIdDraft: nextClientId ?? "" } : {}),
      snapshot: updateWorkspaceById($.model.snapshot, workspaceId, (ws) => ({
        ...ws,
        byoXAppClientId: nextClientId,
        byoXAppConfigured: state.configured,
        byoXConnectionsOnOtherClient: nextOtherClientCount,
      })),
    });
  },

  ByoXAppUpdatedRemote: (
    $: AppUpdate<"ByoXAppUpdatedRemote">,
    {
      clientId,
      configured,
      connectionsOnOtherClient,
      error,
      ok,
      workspaceId,
    }: AppMsg<"ByoXAppUpdatedRemote">,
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
          "BYO X App update failed",
          "danger",
          error ?? "Could not update BYO X App credentials.",
        ),
      });
    }

    const otherClientCount = configured ? Math.max(0, connectionsOnOtherClient ?? 0) : 0;
    const target = $.model.snapshot.workspaces.find((ws) => ws.id === workspaceId);
    const isCloud = $.model.serverBillingEnabled ?? target?.planTier !== "selfHosted";
    // Saving an X app for the first time turns `byoApp` on. Rotating credentials keeps the mode.
    const turnsOnByoApp =
      configured && isCloud && target !== undefined && target.byoXAppConfigured !== true;
    // Removing it falls back to the plan's own posts, as the billing aggregate does.
    const turnsOffByoApp = !configured && isCloud && target?.xBillingMode === "byoApp";
    const nextSnapshot = updateWorkspaceById($.model.snapshot, workspaceId, (ws) => ({
      ...ws,
      byoXAppClientId: clientId,
      byoXAppConfigured: configured,
      byoXConnectionsOnOtherClient: otherClientCount,
      ...(turnsOnByoApp ? { xBillingMode: "byoApp" as const } : {}),
      ...(turnsOffByoApp ? { xBillingMode: "includedAllowance" as const } : {}),
    }));

    const toast = (() => {
      if (!configured) {
        return appendToast(
          $.model.toasts,
          seq,
          "BYO X App credentials removed",
          "info",
          "Reconnect any X accounts that were connected with that app in Settings → Connections to keep publishing.",
        );
      }

      if (otherClientCount > 0) {
        return appendToast(
          $.model.toasts,
          seq,
          "BYO X App saved — reconnect existing X accounts",
          "warning",
          byoXReconnectToastDescription(otherClientCount),
        );
      }

      return appendToast($.model.toasts, seq, "BYO X App credentials saved", "success");
    })();

    const next = $.evolve({
      ...(isTargetActive
        ? {
            byoXClientIdDraft: clientId ?? "",
            byoXClientSecretDraft: "",
            nextSeq: seq + 1,
            toasts: toast,
          }
        : {}),
      snapshot: nextSnapshot,
    });

    if (!turnsOnByoApp || !isLiveMutating($.model)) {
      return next;
    }

    return next.run(
      ConfigureXGuardrailCommand.make({
        mode: "byoApp",
        monthlyCapCents: target.xMonthlyCapCents,
        workspaceId,
      }).pipe(
        Command.map((res) =>
          AppMessage.RemoteActionCompleted({
            error: res.ok ? null : res.error,
            ok: res.ok,
            successMessage: null,
          }),
        ),
      ),
    );
  },

  ChangedBlueskyAppPassword: (
    $: AppUpdate<"ChangedBlueskyAppPassword">,
    { value }: AppMsg<"ChangedBlueskyAppPassword">,
  ) => $.evolve({ blueskyAppPassword: value }),

  ChangedBlueskyIdentifier: (
    $: AppUpdate<"ChangedBlueskyIdentifier">,
    { value }: AppMsg<"ChangedBlueskyIdentifier">,
  ) => $.evolve({ blueskyIdentifier: value }),

  ChangedByoXClientId: (
    $: AppUpdate<"ChangedByoXClientId">,
    { value }: AppMsg<"ChangedByoXClientId">,
  ) => $.evolve({ byoXClientIdDraft: value }),

  ChangedByoXClientSecret: (
    $: AppUpdate<"ChangedByoXClientSecret">,
    { value }: AppMsg<"ChangedByoXClientSecret">,
  ) => $.evolve({ byoXClientSecretDraft: value }),

  ChangedConnectionsHealthFilter: (
    $: AppUpdate<"ChangedConnectionsHealthFilter">,
    { filter }: AppMsg<"ChangedConnectionsHealthFilter">,
  ) =>
    $.evolve({
      activeFilterCategory: null,
      connectionsHealthFilter: filter,
      filterPopoverQuery: "",
      openFilterBarMenu: null,
    }),

  ChangedConnectionsPlatformFilter: (
    $: AppUpdate<"ChangedConnectionsPlatformFilter">,
    { filter }: AppMsg<"ChangedConnectionsPlatformFilter">,
  ) =>
    $.evolve({
      activeFilterCategory: null,
      connectionsPlatformFilter: filter,
      filterPopoverQuery: "",
      openFilterBarMenu: null,
    }),

  ChangedConnectionsSearch: (
    $: AppUpdate<"ChangedConnectionsSearch">,
    { query }: AppMsg<"ChangedConnectionsSearch">,
  ) => $.evolve({ connectionsSearch: query }),

  ChangedConnectionsSort: (
    $: AppUpdate<"ChangedConnectionsSort">,
    { sort }: AppMsg<"ChangedConnectionsSort">,
  ) => $.evolve({ connectionsSort: sort }),

  ClearedConnectionsFilters: ($: AppUpdate<"ClearedConnectionsFilters">) =>
    $.evolve({
      activeFilterCategory: null,
      connectionsHealthFilter: "all" as const,
      connectionsPlatformFilter: "all" as const,
      connectionsSearch: "",
      filterPopoverQuery: "",
      openFilterBarMenu: null,
    }),

  ClientConnectLinkCreated: (
    $: AppUpdate<"ClientConnectLinkCreated">,
    { connectUrl, error, ok, workspaceId }: AppMsg<"ClientConnectLinkCreated">,
  ) => {
    const isTargetActive = isTargetWorkspaceActive($.model, workspaceId);
    const clearModal = clearModalSubmittingForWorkspace($.model, workspaceId, isTargetActive);
    if (!hasWorkspaceId($.model.snapshot, workspaceId)) {
      return Object.keys(clearModal).length > 0 ? $.evolve(clearModal) : $.model;
    }

    const seq = $.model.nextSeq;
    if (!ok || connectUrl.length === 0) {
      if (!isTargetActive) {
        return Object.keys(clearModal).length > 0 ? $.evolve(clearModal) : $.model;
      }

      return $.evolve({
        ...clearModal,
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Could not create client connect link",
          "danger",
          error ?? "Server rejected client connect link request.",
        ),
      });
    }

    const nextSnap = updateWorkspaceById($.model.snapshot, workspaceId, (ws) => ({
      ...ws,
      clientConnectLink: connectUrl,
    }));
    persistTargetWorkspaceIfLive($.model, nextSnap, workspaceId);

    if (isTargetActive) {
      copyTextSafely(connectUrl);
    }

    return $.evolve({
      ...clearModal,
      ...(isTargetActive
        ? {
            copiedFieldId: "client-connect-link",
            nextSeq: seq + 1,
            toasts: appendToast(
              $.model.toasts,
              seq,
              "Client connect link generated & copied",
              "success",
              connectUrl,
            ),
          }
        : {}),
      snapshot: nextSnap,
    });
  },

  ConnectedClientAdNetwork: (
    $: AppUpdate<"ConnectedClientAdNetwork">,
    { network }: AppMsg<"ConnectedClientAdNetwork">,
  ) => {
    if (isLiveMutating($.model) && $.model.route._tag === "Connect") {
      return $.evolve({}).run(
        StartPublicConnectAdCommand.make({
          network,
          token: $.model.route.params.token,
        }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: res.ok ? `Redirecting to ${network} Ads OAuth…` : null,
            }),
          ),
        ),
      );
    }

    return $.model;
  },

  ConnectedClientPlatform: (
    $: AppUpdate<"ConnectedClientPlatform">,
    { loginKind, platform }: AppMsg<"ConnectedClientPlatform">,
  ) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const linkedinProvider = $.model.oauthProviders?.social.linkedin;
    const effectiveLoginKind =
      platform === "linkedin" ? resolveLinkedInLoginKind(linkedinProvider, loginKind) : undefined;
    const platformLabel =
      effectiveLoginKind !== undefined ? linkedInDisplayLabel(effectiveLoginKind) : platform;

    captureAppEvent("connection_connected", {
      ...(effectiveLoginKind !== undefined ? { loginKind: effectiveLoginKind } : {}),
      platform,
    });

    if (isLiveMutating($.model)) {
      if (
        effectiveLoginKind !== undefined &&
        !linkedInLoginConfigured(linkedinProvider, effectiveLoginKind)
      ) {
        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            `${platformLabel} OAuth is not configured on this server`,
            "warning",
          ),
        });
      }

      if ($.model.route._tag === "Connect") {
        return $.evolve({ nextSeq: seq + 1 }).run(
          StartPublicConnectSocialCommand.make({
            ...(effectiveLoginKind !== undefined ? { loginKind: effectiveLoginKind } : {}),
            platform,
            token: $.model.route.params.token,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: res.ok ? `Redirecting to ${platformLabel} OAuth…` : null,
              }),
            ),
          ),
        );
      }

      // If Bluesky OAuth isn't configured on server, let the user use the inline App Password form.
      if (
        platform === "bluesky" &&
        $.model.oauthProviders?.social.bluesky.mode === "app_password"
      ) {
        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Use the Bluesky App Password form below to connect",
            "info",
          ),
        });
      }

      return $.evolve({ activeModal: "none" as const, nextSeq: seq + 1 }).run(
        StartSocialOAuthCommand.make({
          ...(effectiveLoginKind !== undefined ? { loginKind: effectiveLoginKind } : {}),
          platform,
          returnTo: appUrl(
            `/${workspaceAddressOf($.model.snapshot, workspace)}/settings/connections?connected=${platform}`,
          ),
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: res.ok ? `Redirecting to ${platformLabel} OAuth…` : null,
            }),
          ),
        ),
      );
    }

    return $.evolve({
      activeModal: "none" as const,
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => {
        const existing = ws.connections.find(
          (connection) =>
            connection.platform === platform &&
            (effectiveLoginKind === undefined ||
              (connection.loginKind ?? "linkedinProfile") === effectiveLoginKind),
        );

        if (existing !== undefined) {
          return {
            ...ws,
            ...(platform === "x"
              ? {
                  byoXConnectionsOnOtherClient: Math.max(
                    0,
                    (ws.byoXConnectionsOnOtherClient ?? 0) - 1,
                  ),
                }
              : {}),
            connections: ws.connections.map((connection) =>
              connection.id === existing.id
                ? { ...connection, expiresInDays: null, health: "connected" as const }
                : connection,
            ),
          };
        }

        let nameSuffix: string = platform;
        let handle = `@${ws.slug}_${platform}`;
        if (effectiveLoginKind === "linkedinPage") {
          nameSuffix = "Company Page";
          handle = `@${ws.slug}_linkedin_page`;
        } else if (effectiveLoginKind === "linkedinProfile") {
          nameSuffix = "Profile";
        }

        return {
          ...ws,
          connections: [
            ...ws.connections,
            {
              expiresInDays: null,
              handle,
              health: "connected" as const,
              id: `conn_${effectiveLoginKind ?? platform}_${String(seq)}`,
              ...(effectiveLoginKind !== undefined ? { loginKind: effectiveLoginKind } : {}),
              name: `${ws.name} (${nameSuffix})`,
              platform,
              xAnalyticsOptIn: false,
            },
          ],
        };
      }),
      toasts: appendToast($.model.toasts, seq, `Connected ${platformLabel} via OAuth`, "success"),
    });
  },

  DisconnectedConnection: (
    $: AppUpdate<"DisconnectedConnection">,
    { connectionId }: AppMsg<"DisconnectedConnection">,
  ) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    const next = $.evolve({
      nextSeq: seq + 1,
      openRowMenuId: null,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => {
        const removed = ws.connections.find((conn) => conn.id === connectionId);
        const remaining = ws.connections.filter((conn) => conn.id !== connectionId);
        const remainingXCount = remaining.filter((conn) => conn.platform === "x").length;

        return {
          ...ws,
          ...(removed?.platform === "x"
            ? {
                byoXConnectionsOnOtherClient: Math.min(
                  ws.byoXConnectionsOnOtherClient ?? 0,
                  remainingXCount,
                ),
              }
            : {}),
          connections: remaining,
        };
      }),
      toasts: appendToast($.model.toasts, seq, "Connection disconnected", "info"),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        DisconnectSocialAccountCommand.make({
          socialAccountId: connectionId,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: null,
            }),
          ),
        ),
      );
    }

    return next;
  },

  ResumedConnections: (
    $: AppUpdate<"ResumedConnections">,
    { connectionIds }: AppMsg<"ResumedConnections">,
  ) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const resumed = new Set(connectionIds);
    const previous = workspace.connections;
    const next = $.evolve({
      nextSeq: seq + 1,
      openRowMenuId: null,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        connections: previous.map((connection) =>
          resumed.has(connection.id) ? { ...connection, paused: false } : connection,
        ),
      })),
    });

    return isLiveMutating($.model)
      ? next.run(
          ResumeSocialAccountsCommand.make({
            socialAccountIds: connectionIds,
            workspaceId: workspace.id,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: res.ok ? "Resumed" : null,
              }),
            ),
          ),
        )
      : next;
  },

  OpenedClientConnectPreview: ($: AppUpdate<"OpenedClientConnectPreview">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const token = workspace.clientConnectLink.split("/connect/")[1]?.split("?")[0]?.trim() ?? "";

    if (token.length === 0) {
      const seq = $.model.nextSeq;

      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast($.model.toasts, seq, "Generate a client connect link first", "info"),
      });
    }

    return $.evolve({
      activeModal: "none" as const,
      commandPaletteOpen: false,
      commandQuery: "",
    }).run(AppNavigation.Connect.push({ params: { token } }).pipe(Command.asNoop));
  },

  PublicConnectLoaded: (
    $: AppUpdate<"PublicConnectLoaded">,
    {
      allowedAdNetworks,
      allowedPlatforms,
      error,
      label,
      oauthProviders,
      ok,
      token,
    }: AppMsg<"PublicConnectLoaded">,
  ) => {
    if ($.model.route._tag !== "Connect" || $.model.route.params.token !== token) {
      return $.model;
    }

    const fromUrl = parseConnectedFromLocationSearch();

    return $.evolve({
      ...(oauthProviders !== undefined ? { oauthProviders } : {}),
      publicConnect: {
        allowedAdNetworks: [...allowedAdNetworks],
        allowedPlatforms: [...allowedPlatforms],
        connectedAdNetworks: [...fromUrl.adNetworks],
        connectedPlatforms: [...fromUrl.platforms],
        error: ok ? fromUrl.oauthError : (error ?? "Connect link is invalid or expired."),
        label,
        loading: false,
        token,
      },
    });
  },

  ReconnectedConnection: (
    $: AppUpdate<"ReconnectedConnection">,
    { connectionId }: AppMsg<"ReconnectedConnection">,
  ) => {
    captureAppEvent("connection_connected", { connectionId });
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const found = workspace.connections.find((item) => item.id === connectionId);

    if (isLiveMutating($.model) && found !== undefined) {
      const linkedinProvider = $.model.oauthProviders?.social.linkedin;
      let reconnectLoginKind: LinkedInLoginKind | undefined;
      if (found.platform === "linkedin") {
        if (isLinkedInLoginKind(found.loginKind)) {
          reconnectLoginKind = found.loginKind;
        } else if (
          linkedinProvider !== undefined &&
          !(linkedinProvider.profileConfigured ?? linkedinProvider.configured) &&
          (linkedinProvider.pagesConfigured ?? linkedinProvider.configured)
        ) {
          reconnectLoginKind = "linkedinPage";
        }
      }

      const platformLabel =
        reconnectLoginKind !== undefined
          ? linkedInDisplayLabel(reconnectLoginKind)
          : found.platform;

      if (
        reconnectLoginKind !== undefined &&
        !linkedInLoginConfigured(linkedinProvider, reconnectLoginKind)
      ) {
        return $.evolve({
          nextSeq: seq + 1,
          openRowMenuId: null,
          toasts: appendToast(
            $.model.toasts,
            seq,
            `${platformLabel} OAuth is not configured on this server`,
            "warning",
          ),
        });
      }

      return $.evolve({ nextSeq: seq + 1, openRowMenuId: null }).run(
        StartSocialOAuthCommand.make({
          ...(reconnectLoginKind !== undefined ? { loginKind: reconnectLoginKind } : {}),
          platform: found.platform,
          returnTo: appUrl(
            `/${workspaceAddressOf($.model.snapshot, workspace)}/settings/connections?connected=${found.platform}`,
          ),
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: res.ok ? `Redirecting to ${platformLabel} OAuth…` : null,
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
        ...(found?.platform === "x"
          ? {
              byoXConnectionsOnOtherClient: Math.max(0, (ws.byoXConnectionsOnOtherClient ?? 0) - 1),
            }
          : {}),
        connections: ws.connections.map((connection) =>
          connection.id === connectionId
            ? { ...connection, expiresInDays: null, health: "connected" as const }
            : connection,
        ),
      })),
      toasts: appendToast($.model.toasts, seq, "OAuth connection reconnected", "success"),
    });
  },

  RemovedByoXApp: ($: AppUpdate<"RemovedByoXApp">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    if (isLiveMutating($.model)) {
      return $.evolve({}).run(
        DeleteByoXAppCommand.make({ workspaceId: workspace.id }).pipe(
          Command.map((res) =>
            AppMessage.ByoXAppUpdatedRemote({
              clientId: null,
              configured: false,
              error: res.ok ? null : res.error,
              ok: res.ok,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    const seq = $.model.nextSeq;

    return $.evolve({
      byoXClientIdDraft: "",
      byoXClientSecretDraft: "",
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        byoXAppClientId: null,
        byoXAppConfigured: false,
        byoXConnectionsOnOtherClient: 0,
      })),
      toasts: appendToast(
        $.model.toasts,
        seq,
        "BYO X App removed",
        "info",
        "Reconnect any X accounts that were connected with that app in Settings → Connections to keep publishing.",
      ),
    });
  },

  ResetClientConnectLink: ($: AppUpdate<"ResetClientConnectLink">) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    if (isLiveMutating($.model)) {
      if ($.model.modalSubmitting) {
        return $.model;
      }

      return $.evolve({
        copiedFieldId: null,
        modalSubmitting: true,
        submittingModalWorkspaceId: workspace.id,
      }).run(
        CreateConnectLinkCommand.make({
          allowedAdNetworks: isTikTokAdsConfigured($.model.oauthProviders)
            ? ["meta", "google", "tiktok"]
            : ["meta", "google"],
          allowedPlatforms: [
            "linkedin",
            "x",
            "instagram",
            "facebook",
            "tiktok",
            "youtube",
            "threads",
            "bluesky",
          ],
          label: `${workspace.name} Client Connect`,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.ClientConnectLinkCreated({
              connectUrl: res.ok ? res.data.connectUrl : "",
              error: res.ok ? null : res.error,
              ok: res.ok,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    const nextLink = appUrl(`/connect/tok_${workspace.slug}_${String(seq)}`);

    return $.evolve({
      copiedFieldId: null,
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        clientConnectLink: nextLink,
      })),
      toasts: appendToast($.model.toasts, seq, "Client connect link reset", "success"),
    });
  },

  ResetConnectionsDisplay: ($: AppUpdate<"ResetConnectionsDisplay">) =>
    $.evolve({
      connectionsDisplayProps: [...defaultConnectionsDisplayProps],
      connectionsOnlyExpiring: false,
      connectionsSort: "name" as const,
    }),

  SavedByoXApp: ($: AppUpdate<"SavedByoXApp">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const clientId = $.model.byoXClientIdDraft.trim();
    const clientSecret = $.model.byoXClientSecretDraft.trim();
    if (clientId.length < 4 || clientSecret.length < 8) {
      return $.model;
    }

    if (isLiveMutating($.model)) {
      return $.evolve({}).run(
        SaveByoXAppCommand.make({
          clientId,
          clientSecret,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.ByoXAppUpdatedRemote({
              clientId: res.ok ? (res.data.clientId ?? clientId) : null,
              configured: res.ok ? res.data.configured : false,
              ...(res.ok && res.data.connectionsOnOtherClient !== undefined
                ? { connectionsOnOtherClient: res.data.connectionsOnOtherClient }
                : {}),
              error: res.ok ? null : res.error,
              ok: res.ok,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    const seq = $.model.nextSeq;
    const isRotatingSameClient =
      workspace.byoXAppConfigured === true && workspace.byoXAppClientId === clientId;
    const otherClientCount = isRotatingSameClient
      ? (workspace.byoXConnectionsOnOtherClient ?? 0)
      : workspace.connections.filter((conn) => conn.platform === "x").length;

    return $.evolve({
      byoXClientSecretDraft: "",
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        byoXAppClientId: clientId,
        byoXAppConfigured: true,
        byoXConnectionsOnOtherClient: otherClientCount,
        ...(ws.byoXAppConfigured === true ? {} : { xBillingMode: "byoApp" as const }),
      })),
      toasts:
        otherClientCount > 0
          ? appendToast(
              $.model.toasts,
              seq,
              "BYO X App saved — reconnect existing X accounts",
              "warning",
              byoXReconnectToastDescription(otherClientCount),
            )
          : appendToast($.model.toasts, seq, "BYO X App credentials saved", "success"),
    });
  },

  StartedAdOAuth: ($: AppUpdate<"StartedAdOAuth">, { network }: AppMsg<"StartedAdOAuth">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    if (!isLiveMutating($.model)) {
      const seq = $.model.nextSeq;

      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          `${adNetworkMeta[network].label} OAuth connects in live mode`,
          "info",
        ),
      });
    }

    return $.evolve({}).run(
      StartAdOAuthCommand.make({
        network,
        returnTo: appUrl(
          `/${workspaceAddressOf($.model.snapshot, workspace)}/ads?connected=${network}`,
        ),
        workspaceId: workspace.id,
      }).pipe(
        Command.map((res) =>
          AppMessage.RemoteActionCompleted({
            error: res.ok ? null : res.error,
            ok: res.ok,
            successMessage: res.ok ? `Redirecting to ${network} Ads OAuth…` : null,
          }),
        ),
      ),
    );
  },

  StartedSocialAuth: (
    $: AppUpdate<"StartedSocialAuth">,
    { provider }: AppMsg<"StartedSocialAuth">,
  ) => {
    if ($.model.authSubmitting) {
      return $.model;
    }

    saveLastLoginMethod(provider);

    const redirectTarget =
      $.model.route._tag === "Login" || $.model.route._tag === "Signup"
        ? ($.model.route.search.redirect ?? "/")
        : "/";

    return $.evolve({ authError: null, authNotice: null, authSubmitting: true }).run(
      StartSocialAuthCommand.make({
        callbackPath: redirectTarget,
        ...($.model.pendingOAuthQuery.length > 0
          ? { pendingOAuthQuery: $.model.pendingOAuthQuery }
          : {}),
        provider,
      }).pipe(
        Command.map((res) =>
          AppMessage.RemoteActionCompleted({
            error: res.ok ? null : res.error,
            ok: res.ok,
            successMessage: null,
          }),
        ),
      ),
    );
  },

  SubmittedBlueskyConnect: ($: AppUpdate<"SubmittedBlueskyConnect">) => {
    const identifier = $.model.blueskyIdentifier.trim();
    const appPassword = $.model.blueskyAppPassword.trim();
    if (identifier.length === 0 || appPassword.length === 0 || $.model.modalSubmitting) {
      return $.model;
    }

    const workspace = activeWorkspaceOf($.model.snapshot);
    if (isLiveMutating($.model)) {
      return $.evolve({ modalSubmitting: true, submittingModalWorkspaceId: workspace.id }).run(
        ConnectBlueskyCommand.make({
          appPassword,
          identifier,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: res.ok
                ? `Connected Bluesky account ${res.account?.handle ?? identifier}`
                : null,
            }),
          ),
        ),
      );
    }

    const seq = $.model.nextSeq;

    return $.evolve({
      activeModal: "none" as const,
      blueskyAppPassword: "",
      blueskyIdentifier: "",
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        connections: [
          ...ws.connections,
          {
            expiresInDays: null,
            handle: identifier.startsWith("@") ? identifier : `@${identifier}`,
            health: "connected" as const,
            id: `conn_bluesky_${String(seq)}`,
            name: identifier,
            platform: "bluesky",
            xAnalyticsOptIn: false,
          },
        ],
      })),
      toasts: appendToast($.model.toasts, seq, `Connected Bluesky (${identifier})`, "success"),
    });
  },

  ToggledConnectionsDisplayProp: (
    $: AppUpdate<"ToggledConnectionsDisplayProp">,
    { propId }: AppMsg<"ToggledConnectionsDisplayProp">,
  ) =>
    $.evolve({
      connectionsDisplayProps: toggleDisplayProp($.model.connectionsDisplayProps, propId),
    }),

  ToggledConnectionsOnlyExpiring: (
    $: AppUpdate<"ToggledConnectionsOnlyExpiring">,
    { onlyExpiring }: AppMsg<"ToggledConnectionsOnlyExpiring">,
  ) => $.evolve({ connectionsOnlyExpiring: onlyExpiring }),

  RevokedConnectLink: (
    $: AppUpdate<"RevokedConnectLink">,
    { connectLinkId }: AppMsg<"RevokedConnectLink">,
  ) => {
    const workspaceId = activeWorkspaceOf($.model.snapshot).id;
    const filteredSnapshot = updateActiveWorkspace($.model.snapshot, (ws) => ({
      ...ws,
      connectLinks: (ws.connectLinks ?? []).filter((link) => link.id !== connectLinkId),
    }));
    const updated = $.evolve({
      nextSeq: $.model.nextSeq + 1,
      snapshot: filteredSnapshot,
      toasts: appendToast($.model.toasts, $.model.nextSeq, "Client connect link revoked", "info"),
    });

    return isLiveMutating($.model)
      ? updated.run(
          RevokeConnectLinkCommand.make({ connectLinkId, workspaceId }).pipe(
            Command.map((res) => mapRemoteAction(res)),
          ),
        )
      : updated;
  },

  ToggledXAnalyticsOptIn: (
    $: AppUpdate<"ToggledXAnalyticsOptIn">,
    { connectionId, enabled }: AppMsg<"ToggledXAnalyticsOptIn">,
  ) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    const next = $.evolve({
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        connections: ws.connections.map((connection) =>
          connection.id === connectionId ? { ...connection, xAnalyticsOptIn: enabled } : connection,
        ),
      })),
      toasts: appendToast(
        $.model.toasts,
        seq,
        enabled ? "X analytics opt-in enabled" : "X analytics opt-in paused",
        "info",
      ),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        SetXAnalyticsOptInCommand.make({
          enabled,
          socialAccountId: connectionId,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: null,
            }),
          ),
        ),
      );
    }

    return next;
  },
};
