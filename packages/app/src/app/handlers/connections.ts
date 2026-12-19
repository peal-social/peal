import { Command } from "effect/ui";
import { appUrl } from "../../api/PealBackendClient.ts";
import { defaultConnectionsDisplayProps } from "../../features/settings/WorkspaceSettingsViews.ts";
import { captureAppEvent } from "../../telemetry/PostHogClient.ts";
import {
  ConnectBlueskyCommand,
  CreateConnectLinkCommand,
  DeleteByoXAppCommand,
  DisconnectSocialAccountCommand,
  SaveByoXAppCommand,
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
import type { AppMsg, AppUpdate } from "./shared.ts";
import {
  AppMessage,
  clearModalSubmittingForWorkspace,
  hasWorkspaceId,
  isLiveMutating,
  isTargetWorkspaceActive,
  parseConnectedFromLocationSearch,
  persistTargetWorkspaceIfLive,
} from "./shared.ts";

export const connectionsHandlers = {
  ByoXAppUpdatedRemote: (
    $: AppUpdate<"ByoXAppUpdatedRemote">,
    { clientId, configured, error, ok, workspaceId }: AppMsg<"ByoXAppUpdatedRemote">,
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

    const nextSnapshot = updateWorkspaceById($.model.snapshot, workspaceId, (ws) => ({
      ...ws,
      byoXAppClientId: clientId,
      byoXAppConfigured: configured,
    }));

    return $.evolve({
      ...(isTargetActive
        ? {
            byoXClientIdDraft: clientId ?? "",
            byoXClientSecretDraft: "",
            nextSeq: seq + 1,
            toasts: appendToast(
              $.model.toasts,
              seq,
              configured ? "BYO X App credentials saved" : "BYO X App credentials removed",
              "success",
            ),
          }
        : {}),
      snapshot: nextSnapshot,
    });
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
    { platform }: AppMsg<"ConnectedClientPlatform">,
  ) => {
    captureAppEvent("connection_connected", { platform });
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    if (isLiveMutating($.model)) {
      if ($.model.route._tag === "Connect") {
        return $.evolve({ nextSeq: seq + 1 }).run(
          StartPublicConnectSocialCommand.make({
            platform,
            token: $.model.route.params.token,
          }).pipe(
            Command.map((res) =>
              AppMessage.RemoteActionCompleted({
                error: res.ok ? null : res.error,
                ok: res.ok,
                successMessage: res.ok ? `Redirecting to ${platform} OAuth…` : null,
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
          platform,
          returnTo: appUrl(`/${workspace.slug}/settings/connections?connected=${platform}`),
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: res.ok ? `Redirecting to ${platform} OAuth…` : null,
            }),
          ),
        ),
      );
    }

    return $.evolve({
      activeModal: "none" as const,
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => {
        const existing = ws.connections.find((connection) => connection.platform === platform);

        if (existing !== undefined) {
          return {
            ...ws,
            connections: ws.connections.map((connection) =>
              connection.platform === platform
                ? { ...connection, expiresInDays: null, health: "connected" as const }
                : connection,
            ),
          };
        }

        return {
          ...ws,
          connections: [
            ...ws.connections,
            {
              expiresInDays: null,
              handle: `@${ws.slug}_${platform}`,
              health: "connected" as const,
              id: `conn_${platform}_${String(seq)}`,
              name: `${ws.name} (${platform})`,
              platform,
              xAnalyticsOptIn: false,
            },
          ],
        };
      }),
      toasts: appendToast($.model.toasts, seq, `Connected ${platform} via OAuth`, "success"),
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
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        connections: ws.connections.filter((conn) => conn.id !== connectionId),
      })),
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
    { allowedAdNetworks, allowedPlatforms, error, label, ok, token }: AppMsg<"PublicConnectLoaded">,
  ) => {
    if ($.model.route._tag !== "Connect" || $.model.route.params.token !== token) {
      return $.model;
    }

    const fromUrl = parseConnectedFromLocationSearch();

    return $.evolve({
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
      return $.evolve({ nextSeq: seq + 1, openRowMenuId: null }).run(
        StartSocialOAuthCommand.make({
          platform: found.platform,
          returnTo: appUrl(`/${workspace.slug}/settings/connections?connected=${found.platform}`),
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.RemoteActionCompleted({
              error: res.ok ? null : res.error,
              ok: res.ok,
              successMessage: res.ok ? `Redirecting to ${found.platform} OAuth…` : null,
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
      })),
      toasts: appendToast($.model.toasts, seq, "BYO X App removed", "info"),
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
          allowedAdNetworks: ["meta", "google"],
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
      byoXClientSecretDraft: "",
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        byoXAppClientId: clientId,
        byoXAppConfigured: true,
      })),
      toasts: appendToast($.model.toasts, seq, "BYO X App credentials saved", "success"),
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
          `${network === "meta" ? "Meta" : "Google"} Ads OAuth connects in live mode`,
          "info",
        ),
      });
    }

    return $.evolve({}).run(
      StartAdOAuthCommand.make({
        network,
        returnTo: appUrl(`/${workspace.slug}/ads?connected=${network}`),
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
