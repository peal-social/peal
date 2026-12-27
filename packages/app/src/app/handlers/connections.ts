import { adNetworkMeta } from "@peal/ui/app";
import { Command } from "effect/ui";
import type { LinkedInLoginKind, OAuthProvidersStatus } from "../../api/PealBackendClient.ts";
import { appUrl, isLinkedInLoginKind, isTikTokAdsConfigured } from "../../api/PealBackendClient.ts";
import { workspaceAddressOf } from "../../state/WorkspaceAddress.ts";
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
  copyTextSafely,
  updateActiveWorkspace,
  updateWorkspaceById,
} from "../AppHelpers.ts";
import type { AppMsg, AppUpdate } from "./shared.ts";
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
    ? "1 X account still uses another app. Reconnect it in Settings > Connections to publish through yours."
    : `${String(count)} X accounts still use another app. Reconnect them in Settings > Connections to publish through yours.`;

export const connectionsHandlers = {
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
          "Couldn't save your X app",
          "danger",
          error ?? "Check the client ID and secret, then try again.",
        ),
      });
    }

    const otherClientCount = configured ? Math.max(0, connectionsOnOtherClient ?? 0) : 0;
    const target = $.model.snapshot.workspaces.find((workspace) => workspace.id === workspaceId);
    const isCloud = $.model.serverBillingEnabled ?? target?.planTier !== "selfHosted";
    // Saving an X app for the first time turns `byoApp` on. Rotating credentials keeps the mode.
    const turnsOnByoApp =
      configured && isCloud && target !== undefined && target.byoXAppConfigured !== true;
    // Removing it falls back to the plan's own posts, as the billing aggregate does.
    const turnsOffByoApp = !configured && isCloud && target?.xBillingMode === "byoApp";
    const nextSnapshot = updateWorkspaceById($.model.snapshot, workspaceId, (workspace) => ({
      ...workspace,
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
          "X app removed",
          "info",
          "Reconnect the X accounts that used it in Settings > Connections.",
        );
      }

      if (otherClientCount > 0) {
        return appendToast(
          $.model.toasts,
          seq,
          "X app saved. Reconnect your X accounts",
          "warning",
          byoXReconnectToastDescription(otherClientCount),
        );
      }

      return appendToast($.model.toasts, seq, "X app saved", "success");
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
        Command.map((result) =>
          AppMessage.RemoteActionCompleted({
            error: result.ok ? null : result.error,
            ok: result.ok,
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
      connectionsHealthFilter: filter,
    }),

  ChangedConnectionsPlatformFilter: (
    $: AppUpdate<"ChangedConnectionsPlatformFilter">,
    { filter }: AppMsg<"ChangedConnectionsPlatformFilter">,
  ) =>
    $.evolve({
      connectionsPlatformFilter: filter,
    }),

  ChangedConnectionsSearch: (
    $: AppUpdate<"ChangedConnectionsSearch">,
    { query }: AppMsg<"ChangedConnectionsSearch">,
  ) => $.evolve({ connectionsSearch: query }),

  ClearedConnectionsFilters: ($: AppUpdate<"ClearedConnectionsFilters">) =>
    $.evolve({
      connectionsHealthFilter: "all" as const,
      connectionsPlatformFilter: "all" as const,
      connectionsSearch: "",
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
          "Couldn't create the link",
          "danger",
          error ?? "Try again in a minute.",
        ),
      });
    }

    const nextSnap = updateWorkspaceById($.model.snapshot, workspaceId, (workspace) => ({
      ...workspace,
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
            toasts: appendToast($.model.toasts, seq, "Client link copied", "success"),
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
          Command.map((result) =>
            AppMessage.RemoteActionCompleted({
              error: result.ok ? null : result.error,
              ok: result.ok,
              successMessage: result.ok ? `Opening ${network} Ads…` : null,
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
            `${platformLabel} isn't set up on this server`,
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
            Command.map((result) =>
              AppMessage.RemoteActionCompleted({
                error: result.ok ? null : result.error,
                ok: result.ok,
                successMessage: result.ok ? `Opening ${platformLabel}…` : null,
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
          toasts: appendToast($.model.toasts, seq, "Use the app password form below", "info"),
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
          Command.map((result) =>
            AppMessage.RemoteActionCompleted({
              error: result.ok ? null : result.error,
              failureTitle: `${platformLabel} didn't connect`,
              ok: result.ok,
              successMessage: result.ok ? `Opening ${platformLabel}…` : null,
            }),
          ),
        ),
      );
    }

    return $.evolve({
      activeModal: "none" as const,
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => {
        const existing = workspace.connections.find(
          (connection) =>
            connection.platform === platform &&
            (effectiveLoginKind === undefined ||
              (connection.loginKind ?? "linkedinProfile") === effectiveLoginKind),
        );

        if (existing !== undefined) {
          return {
            ...workspace,
            ...(platform === "x"
              ? {
                  byoXConnectionsOnOtherClient: Math.max(
                    0,
                    (workspace.byoXConnectionsOnOtherClient ?? 0) - 1,
                  ),
                }
              : {}),
            connections: workspace.connections.map((connection) =>
              connection.id === existing.id
                ? { ...connection, expiresInDays: null, health: "connected" as const }
                : connection,
            ),
          };
        }

        let nameSuffix: string = platform;
        let handle = `@${workspace.slug}_${platform}`;
        if (effectiveLoginKind === "linkedinPage") {
          nameSuffix = "Company Page";
          handle = `@${workspace.slug}_linkedin_page`;
        } else if (effectiveLoginKind === "linkedinProfile") {
          nameSuffix = "Profile";
        }

        return {
          ...workspace,
          connections: [
            ...workspace.connections,
            {
              expiresInDays: null,
              handle,
              health: "connected" as const,
              id: `conn_${effectiveLoginKind ?? platform}_${String(seq)}`,
              ...(effectiveLoginKind !== undefined ? { loginKind: effectiveLoginKind } : {}),
              name: `${workspace.name} (${nameSuffix})`,
              platform,
              xAnalyticsOptIn: false,
            },
          ],
        };
      }),
      toasts: appendToast($.model.toasts, seq, `${platformLabel} connected`, "success"),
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
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => {
        const removed = workspace.connections.find((connection) => connection.id === connectionId);
        const remaining = workspace.connections.filter(
          (connection) => connection.id !== connectionId,
        );
        const remainingXCount = remaining.filter(
          (connection) => connection.platform === "x",
        ).length;

        return {
          ...workspace,
          ...(removed?.platform === "x"
            ? {
                byoXConnectionsOnOtherClient: Math.min(
                  workspace.byoXConnectionsOnOtherClient ?? 0,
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
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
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
            Command.map((result) =>
              AppMessage.RemoteActionCompleted({
                error: result.ok ? null : result.error,
                ok: result.ok,
                successMessage: result.ok ? "Resumed" : null,
              }),
            ),
          ),
        )
      : next;
  },

  PublicConnectLoaded: (
    $: AppUpdate<"PublicConnectLoaded">,
    {
      allowedAdNetworks,
      allowedPlatforms,
      billingEnabled,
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
      ...(billingEnabled !== undefined ? { serverBillingEnabled: billingEnabled } : {}),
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
            `${platformLabel} isn't set up on this server`,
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
          Command.map((result) =>
            AppMessage.RemoteActionCompleted({
              error: result.ok ? null : result.error,
              failureTitle: `${platformLabel} didn't connect`,
              ok: result.ok,
              successMessage: result.ok ? `Opening ${platformLabel}…` : null,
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
        ...(found?.platform === "x"
          ? {
              byoXConnectionsOnOtherClient: Math.max(
                0,
                (workspace.byoXConnectionsOnOtherClient ?? 0) - 1,
              ),
            }
          : {}),
        connections: workspace.connections.map((connection) =>
          connection.id === connectionId
            ? { ...connection, expiresInDays: null, health: "connected" as const }
            : connection,
        ),
      })),
      toasts: appendToast($.model.toasts, seq, "Account reconnected", "success"),
    });
  },

  RemovedByoXApp: ($: AppUpdate<"RemovedByoXApp">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    if (isLiveMutating($.model)) {
      return $.evolve({}).run(
        DeleteByoXAppCommand.make({ workspaceId: workspace.id }).pipe(
          Command.map((result) =>
            AppMessage.ByoXAppUpdatedRemote({
              clientId: null,
              configured: false,
              error: result.ok ? null : result.error,
              ok: result.ok,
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
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        byoXAppClientId: null,
        byoXAppConfigured: false,
        byoXConnectionsOnOtherClient: 0,
      })),
      toasts: appendToast(
        $.model.toasts,
        seq,
        "X app removed",
        "info",
        "Reconnect the X accounts that used it in Settings > Connections.",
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
          label: workspace.name,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((result) =>
            AppMessage.ClientConnectLinkCreated({
              connectUrl: result.ok ? result.data.connectUrl : "",
              error: result.ok ? null : result.error,
              ok: result.ok,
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
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        clientConnectLink: nextLink,
      })),
      toasts: appendToast($.model.toasts, seq, "New client link ready", "success"),
    });
  },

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
          Command.map((result) =>
            AppMessage.ByoXAppUpdatedRemote({
              clientId: result.ok ? (result.data.clientId ?? clientId) : null,
              configured: result.ok ? result.data.configured : false,
              ...(result.ok && result.data.connectionsOnOtherClient !== undefined
                ? { connectionsOnOtherClient: result.data.connectionsOnOtherClient }
                : {}),
              error: result.ok ? null : result.error,
              ok: result.ok,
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
      : workspace.connections.filter((connection) => connection.platform === "x").length;

    return $.evolve({
      byoXClientSecretDraft: "",
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        byoXAppClientId: clientId,
        byoXAppConfigured: true,
        byoXConnectionsOnOtherClient: otherClientCount,
        ...(workspace.byoXAppConfigured === true ? {} : { xBillingMode: "byoApp" as const }),
      })),
      toasts:
        otherClientCount > 0
          ? appendToast(
              $.model.toasts,
              seq,
              "X app saved. Reconnect your X accounts",
              "warning",
              byoXReconnectToastDescription(otherClientCount),
            )
          : appendToast($.model.toasts, seq, "X app saved", "success"),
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
          `${adNetworkMeta[network].label} can't be connected in the demo`,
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
        Command.map((result) =>
          AppMessage.RemoteActionCompleted({
            error: result.ok ? null : result.error,
            ok: result.ok,
            successMessage: result.ok ? `Opening ${network} Ads…` : null,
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

    if (
      $.model.route._tag === "Signup" &&
      $.model.serverBillingEnabled === true &&
      !$.model.authTermsAccepted
    ) {
      return $.evolve({
        authError:
          "Accept the Terms of Service and acknowledge the Privacy Policy to create an account.",
      });
    }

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
        Command.map((result) =>
          AppMessage.RemoteActionCompleted({
            error: result.ok ? null : result.error,
            ok: result.ok,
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
          Command.map((result) =>
            AppMessage.RemoteActionCompleted({
              ...(result.ok ? { closeModal: true } : {}),
              error: result.ok ? null : result.error,
              ok: result.ok,
              successMessage: result.ok
                ? `${result.account?.handle ?? identifier} connected`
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
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        connections: [
          ...workspace.connections,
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

  RevokedConnectLink: (
    $: AppUpdate<"RevokedConnectLink">,
    { connectLinkId }: AppMsg<"RevokedConnectLink">,
  ) => {
    const workspaceId = activeWorkspaceOf($.model.snapshot).id;
    const filteredSnapshot = updateActiveWorkspace($.model.snapshot, (workspace) => ({
      ...workspace,
      connectLinks: (workspace.connectLinks ?? []).filter((link) => link.id !== connectLinkId),
    }));
    const updated = $.evolve({
      nextSeq: $.model.nextSeq + 1,
      snapshot: filteredSnapshot,
      toasts: appendToast($.model.toasts, $.model.nextSeq, "Client link revoked", "info"),
    });

    return isLiveMutating($.model)
      ? updated.run(
          RevokeConnectLinkCommand.make({ connectLinkId, workspaceId }).pipe(
            Command.map((result) => mapRemoteAction(result)),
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
      openRowMenuId: null,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        connections: workspace.connections.map((connection) =>
          connection.id === connectionId ? { ...connection, xAnalyticsOptIn: enabled } : connection,
        ),
      })),
      toasts: appendToast(
        $.model.toasts,
        seq,
        enabled ? "Collecting X stats" : "X stats stopped",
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
};
