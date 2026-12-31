import { AdChangeKind, AdNetwork } from "@peal/shared/Ads";
import { SocialPlatform } from "@peal/shared/Platforms";
import { XBillingMode } from "@peal/shared/Pricing";
import { WorkspaceRole } from "@peal/shared/Roles";
import { SubscribableEventType } from "@peal/shared/WebhookEvents";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Command } from "effect/ui";
import {
  acceptInvitationRpc,
  approveAdChangeRpc,
  cancelPostRpc,
  cancelSubscriptionRpc,
  changeMemberRoleRpc,
  changeQueueSlotsRpc,
  configureAdAccountWritesRpc,
  configureXGuardrailRpc,
  deleteMediaAssetRpc,
  disconnectAdAccountRpc,
  disconnectSocialAccountRpc,
  eraseWorkspaceRpc,
  hydrateLiveWorkspace,
  hydrateLiveWorkspaceDetailed,
  hydrateLiveWorkspaceSummary,
  inviteMemberRpc,
  proposeAdChangeRpc,
  recordUploadedMediaRpc,
  registerWebhookEndpointRpc,
  rejectAdChangeRpc,
  removeMemberRpc,
  removePaymentMethodRpc,
  renameWorkspaceRpc,
  retryPostRpc,
  reviewPostRpc,
  resolveAdChangeOutcomeRpc,
  revokeConnectLinkRpc,
  revokeInvitationRpc,
  revokeReviewBatchRpc,
  revokeWebhookEndpointRpc,
  rollbackAdChangeRpc,
  rotateWebhookEndpointRpc,
  savePostRpc,
  resumeSocialAccountsRpc,
  setXAnalyticsOptInRpc,
} from "../api/DomainRpcClient.ts";
import type {
  BetterAuthSessionItem,
  BrowserSessionState,
  OAuthProvidersStatus,
} from "../api/PealBackendClient.ts";
import {
  apiUrl,
  appUrl,
  bootRuntimeConfig,
  bootstrapWorkspaceRemote,
  changeAccountEmailRemote,
  connectBlueskyRemote,
  continueOAuthAuthorizeRemote,
  createApiKeyRemote,
  createConnectLinkRemote,
  createReviewBatchRemote,
  deleteByoXAppRemote,
  deleteOAuthAppRemote,
  deleteUserAccountRemote,
  disableTwoFactorRemote,
  enableTwoFactorRemote,
  fetchBrowserSessionRemote,
  fetchBrowserSessionResultRemote,
  fetchEnterpriseState,
  fetchOAuthProvidersRemote,
  fetchPublicConnectLinkRemote,
  fetchPublicReviewBatchRemote,
  fetchReviewBatchDetailRemote,
  fetchThreadsPlacesRemote,
  fetchTikTokCreatorInfoRemote,
  generateBackupCodesRemote,
  initiateSamlSsoRemote,
  initiateSocialLinkRemote,
  initiateSocialSignInRemote,
  isLiveBrowserSession,
  LinkedInLoginKind,
  listAccountSessionsRemote,
  openBillingPortalRemote,
  presignAndUploadMediaFile,
  registerOAuthAppRemote,
  revokeAccountSessionRemote,
  revokeApiKeyRemote,
  revokeOAuthAppRemote,
  revokeOAuthGrantRemote,
  revokeOtherAccountSessionsRemote,
  rotateScimTokenRemote,
  saveByoXAppRemote,
  saveSamlConfigRemote,
  sendTestWebhookRemote,
  signInWithEmailRemote,
  signOutRemote,
  signUpWithEmailRemote,
  startAdOAuthRemote,
  saveKeptAccountsRemote,
  startBillingCheckoutRemote,
  withdrawBillingContractRemote,
  startPublicConnectAdRemote,
  startPublicConnectSocialRemote,
  startSocialOAuthRemote,
  connectChosenAccountRemote,
  submitOAuthConsentRemote,
  submitPublicReviewDecisionRemote,
  toggleScimRemote,
  updateAccountProfileRemote,
  verifySamlDomainRemote,
  verifyTwoFactorBackupCodeRemote,
  verifyTwoFactorTotpRemote,
} from "../api/PealBackendClient.ts";
import {
  readDefaultWorkspaceSlug,
  readPersistedSessionWorkspaceId,
  saveAnalyticsConsentRecord,
} from "../persistence/AppPersistence.ts";
import { AppRoute } from "../routes.ts";
import { PreservedPostParts } from "../state/PreservedPostParts.ts";
import { ReviewBatchDetail } from "../state/ReviewBatchDetail.ts";
import { LoadedSettings } from "../state/TargetSettings.ts";
import type {
  SampleUserSession,
  SampleWorkspace,
  WorkspaceHydrationSection,
} from "../state/WorkspaceData.ts";
import {
  ComposerThreadsOptions,
  ComposerTikTokOptions,
  ComposerYouTubeOptions,
  makeEmptyWorkspaceRecord,
  SampleConnection,
  TargetFirstComment,
} from "../state/WorkspaceData.ts";
import { awaitFailedSections } from "../state/WorkspaceSections.ts";
import { ANALYTICS_NOTICE_VERSION } from "../telemetry/AnalyticsConsent.ts";
import {
  copyTextReporting,
  isSafeBrowserRedirect,
  selectBootWorkspace,
  workspaceAddressOfRoute,
} from "./AppHelpers.ts";
import { probeMediaFileMetadata } from "./MediaProbe.ts";
import { PaidPlan, welcomePathOf } from "./PlanIntent.ts";
import { deviceTimeZone } from "./ScheduleTime.ts";

/**
 * Pure Effect UI `Command.make` bindings connecting frontend interactions to
 * the live Peal HTTP APIs, Better Auth Enterprise endpoints, and `/rpc` domain client.
 */

const redirectBrowser = (url: string): boolean => {
  if (!isSafeBrowserRedirect(url) || typeof globalThis.window === "undefined") {
    return false;
  }

  globalThis.window.location.assign(url);

  return true;
};

export const mapBetterAuthSessions = (
  items: readonly BetterAuthSessionItem[] | null,
  {
    currentSessionId = null,
    currentSessionToken = null,
  }: {
    readonly currentSessionId?: string | null | undefined;
    readonly currentSessionToken?: string | null | undefined;
  },
): readonly SampleUserSession[] => {
  if (items === null || Array.isReadonlyArrayEmpty(items)) {
    return [];
  }

  const timestampMs = (item: BetterAuthSessionItem): number => {
    const raw = item.updatedAt ?? item.createdAt;
    if (raw === undefined) {
      return 0;
    }
    const parsed = Date.parse(raw);

    return Number.isNaN(parsed) ? 0 : parsed;
  };

  const hasCurrentHint =
    (currentSessionId !== null && currentSessionId.length > 0) ||
    (currentSessionToken !== null && currentSessionToken.length > 0);
  const matchesCurrent = (item: BetterAuthSessionItem): boolean =>
    (currentSessionId !== null && currentSessionId.length > 0 && item.id === currentSessionId) ||
    (currentSessionToken !== null &&
      currentSessionToken.length > 0 &&
      item.token === currentSessionToken);

  const sorted = items.toSorted((left, right) => {
    if (hasCurrentHint) {
      const leftCurrent = matchesCurrent(left) ? 1 : 0;
      const rightCurrent = matchesCurrent(right) ? 1 : 0;
      if (leftCurrent !== rightCurrent) {
        return rightCurrent - leftCurrent;
      }
    }

    return timestampMs(right) - timestampMs(left);
  });

  const anyMatched = hasCurrentHint && sorted.some(matchesCurrent);

  return sorted.map((item, index) => ({
    current: anyMatched ? matchesCurrent(item) : index === 0,
    device: item.userAgent?.trim() || "Browser session",
    id: item.token,
    ip: item.ipAddress?.trim() || "Current network",
    lastActive: item.updatedAt ?? item.createdAt ?? "Active",
    location: "",
  }));
};

export interface AuthenticatedBundleResult {
  readonly billingEnabled: boolean | null;
  readonly oauthProviders: OAuthProvidersStatus | null;
  readonly runtimeConfig: Awaited<ReturnType<typeof bootRuntimeConfig>>;
  readonly session: BrowserSessionState | null;
  readonly sessionError?: string | null;
  readonly sessions: readonly SampleUserSession[];
  readonly workspaces: readonly SampleWorkspace[];
}

const currentBrowserWorkspaceAddress = (): string | null => {
  if (typeof globalThis.window === "undefined") {
    return null;
  }

  const pathname = globalThis.window.location?.pathname ?? "";
  if (pathname.length === 0) {
    return null;
  }

  const parsed = AppRoute.parse(pathname);
  if (Option.isNone(parsed) || parsed.value._tag === "Demo") {
    return null;
  }

  return workspaceAddressOfRoute(parsed.value);
};

const resolveImmediatePrimaryWorkspaceIndex = (
  workspaces: readonly SampleWorkspace[],
  options: {
    readonly defaultAddress: string;
    readonly routeAddress: string | null;
    readonly sessionWorkspaceId: string | null;
  },
): number | null => {
  if (workspaces.length <= 1) {
    return workspaces.length === 1 ? 0 : null;
  }

  const routeAddress = options.routeAddress?.trim() ?? "";
  if (routeAddress.length > 0) {
    const byRouteId = workspaces.findIndex((workspace) => workspace.id === routeAddress);

    return byRouteId >= 0 ? byRouteId : null;
  }

  const defaultAddress = options.defaultAddress.trim();
  if (defaultAddress.length > 0) {
    const byDefaultId = workspaces.findIndex((workspace) => workspace.id === defaultAddress);

    return byDefaultId >= 0 ? byDefaultId : null;
  }

  if (options.sessionWorkspaceId !== null) {
    const bySessionId = workspaces.findIndex(
      (workspace) => workspace.id === options.sessionWorkspaceId,
    );
    if (bySessionId >= 0) {
      return bySessionId;
    }
  }

  return 0;
};

const hydratePrimaryWorkspace = async (
  base: SampleWorkspace,
  user: NonNullable<BrowserSessionState["user"]>,
): Promise<SampleWorkspace> => {
  const result = await hydrateLiveWorkspaceDetailed(base.id, base, user);
  const hasCoreBootFailure =
    result.loadedSections.length === 0 ||
    result.failedSections.some(
      (section) => section === "members" || section === "posts" || section === "connections",
    );

  // The app loads such a workspace again as soon as it opens, so nothing has failed for good yet.
  return hasCoreBootFailure
    ? { ...awaitFailedSections(result.workspace), summaryOnly: true }
    : result.workspace;
};

export const hydrateAuthenticatedBundle = async (): Promise<AuthenticatedBundleResult> => {
  // Always resolve runtime API/App origins BEFORE fetching `/api/session` so split-origin
  // deployments (`app.peal.social` -> `api.peal.social`) send session cookies to the API origin.
  const runtimeConfig = await bootRuntimeConfig();
  const [sessionResult, oauthProviders] = await Promise.all([
    fetchBrowserSessionResultRemote(),
    fetchOAuthProvidersRemote(),
  ]);

  if (!sessionResult.ok) {
    const isUnauthenticated = sessionResult.status === 401;
    const unauthSession: BrowserSessionState = {
      authenticated: false,
      user: null,
      workspaces: [],
    };

    return {
      billingEnabled: runtimeConfig?.billingEnabled ?? null,
      oauthProviders,
      runtimeConfig,
      session: isUnauthenticated ? unauthSession : null,
      sessionError: isUnauthenticated ? null : sessionResult.error,
      sessions: [] as readonly SampleUserSession[],
      workspaces: [] as readonly SampleWorkspace[],
    };
  }

  const session = sessionResult.data;
  const sessionUser = session.user;
  if (!session.authenticated || sessionUser === null) {
    return {
      billingEnabled: runtimeConfig?.billingEnabled ?? null,
      oauthProviders,
      runtimeConfig,
      session,
      sessionError: null,
      sessions: [] as readonly SampleUserSession[],
      workspaces: [] as readonly SampleWorkspace[],
    };
  }

  const emptyWorkspaces = session.workspaces.map((membership) =>
    makeEmptyWorkspaceRecord({
      billingEnabled: runtimeConfig?.billingEnabled ?? true,
      id: membership.id,
      name: membership.id,
      slug: membership.id,
    }),
  );

  const bootSelection = {
    defaultAddress: readDefaultWorkspaceSlug(undefined, ""),
    routeAddress: currentBrowserWorkspaceAddress(),
    sessionWorkspaceId: readPersistedSessionWorkspaceId(sessionUser.id),
  };
  const immediatePrimaryIdx = resolveImmediatePrimaryWorkspaceIndex(emptyWorkspaces, bootSelection);

  const rawSessionsPromise = listAccountSessionsRemote();
  const hydratedWorkspaces = await (async (): Promise<readonly SampleWorkspace[]> => {
    if (Array.isReadonlyArrayEmpty(emptyWorkspaces)) {
      return [];
    }

    if (immediatePrimaryIdx !== null) {
      return Promise.all(
        emptyWorkspaces.map((empty, index) =>
          index === immediatePrimaryIdx
            ? hydratePrimaryWorkspace(empty, sessionUser)
            : hydrateLiveWorkspaceSummary(empty.id, empty),
        ),
      );
    }

    // When the URL or saved default names a workspace by slug rather than ID, resolve lightweight
    // member summaries first so only the target workspace runs full hydration.
    const summaries = await Promise.all(
      emptyWorkspaces.map((empty) => hydrateLiveWorkspaceSummary(empty.id, empty)),
    );
    const primary = selectBootWorkspace(summaries, bootSelection);
    if (primary === undefined) {
      return summaries;
    }

    const hydratedPrimary = await hydratePrimaryWorkspace(primary, sessionUser);

    return summaries.map((summary) => (summary.id === primary.id ? hydratedPrimary : summary));
  })();
  const rawSessions = await rawSessionsPromise;

  return {
    billingEnabled: runtimeConfig?.billingEnabled ?? null,
    oauthProviders,
    runtimeConfig,
    session,
    sessionError: null,
    sessions: mapBetterAuthSessions(rawSessions, {
      currentSessionId: session.currentSessionId ?? null,
      currentSessionToken: session.currentSessionToken ?? null,
    }),
    workspaces: hydratedWorkspaces,
  };
};

export const LoadBrowserSessionCommand = Command.make(
  "LoadBrowserSession",
  { args: Schema.Struct({}) },
  () => Effect.promise(() => hydrateAuthenticatedBundle()),
);

interface HydrateWorkspaceCommandResult {
  readonly error?: string | null;
  readonly failedSections?: readonly WorkspaceHydrationSection[];
  readonly loadedSections?: readonly WorkspaceHydrationSection[];
  readonly workspace: SampleWorkspace;
}

export const HydrateWorkspaceCommand = Command.make(
  "HydrateWorkspace",
  {
    args: Schema.Struct({
      billingEnabled: Schema.Boolean,
      userEmail: Schema.String,
      userId: Schema.String,
      userName: Schema.String,
      userTwoFactorEnabled: Schema.Boolean,
      workspaceId: Schema.String,
      workspaceName: Schema.String,
      workspaceSlug: Schema.String,
    }),
  },
  (args) =>
    Effect.promise(async (): Promise<HydrateWorkspaceCommandResult> => {
      const base = makeEmptyWorkspaceRecord({
        billingEnabled: args.billingEnabled,
        id: args.workspaceId,
        name: args.workspaceName || args.workspaceId,
        slug: args.workspaceSlug || args.workspaceId,
      });
      const result = await hydrateLiveWorkspaceDetailed(args.workspaceId, base, {
        email: args.userEmail,
        id: args.userId,
        name: args.userName,
        twoFactorEnabled: args.userTwoFactorEnabled,
      });

      return {
        error: result.error,
        failedSections: result.failedSections,
        loadedSections: result.loadedSections,
        workspace: result.workspace,
      };
    }),
);

export const BootstrapWorkspaceCommand = Command.make(
  "BootstrapWorkspace",
  {
    args: Schema.Struct({
      name: Schema.String,
      slug: Schema.String,
      userEmail: Schema.String,
      userId: Schema.String,
      userName: Schema.String,
      userTwoFactorEnabled: Schema.Boolean,
    }),
  },
  (args) =>
    Effect.promise(async () => {
      const result = await bootstrapWorkspaceRemote({
        name: args.name.trim(),
        slug: args.slug.trim(),
        timeZone: deviceTimeZone(),
      });

      if (!result.ok) {
        return {
          error: result.error,
          ok: false as const,
          workspace: null as SampleWorkspace | null,
        };
      }

      const base = makeEmptyWorkspaceRecord({
        billingEnabled: result.data.billingEnabled,
        id: result.data.workspaceId,
        name: result.data.name,
        slug: result.data.slug,
        timezone: result.data.timeZone,
      });
      const hydrated = await hydrateLiveWorkspace(result.data.workspaceId, base, {
        email: args.userEmail,
        id: args.userId,
        name: args.userName,
        twoFactorEnabled: args.userTwoFactorEnabled,
      });

      return {
        error: null as string | null,
        ok: true as const,
        workspace: hydrated,
      };
    }),
);

export const SaveSamlConfigCommand = Command.make(
  "SaveSamlConfig",
  {
    args: Schema.Struct({
      certificate: Schema.String,
      domain: Schema.String,
      enabled: Schema.Boolean,
      entityId: Schema.String,
      entryPoint: Schema.String,
      issuer: Schema.String,
      metadataUrl: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ certificate, domain, enabled, entityId, entryPoint, issuer, metadataUrl, workspaceId }) =>
    Effect.promise(async () => {
      const saved = await saveSamlConfigRemote(workspaceId, {
        certificate,
        domain,
        enabled,
        entityId,
        entryPoint,
        issuer,
        metadataUrl,
      });

      if (!saved.ok) {
        return {
          error: saved.error,
          ok: false as const,
          registrationWarning: null as string | null,
          state: null,
        };
      }

      const refreshed = await fetchEnterpriseState(workspaceId);

      return {
        error: null as string | null,
        ok: true as const,
        registrationWarning: saved.data.registrationWarning ?? null,
        state: refreshed,
      };
    }),
);

export const VerifySamlDomainCommand = Command.make(
  "VerifySamlDomain",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) =>
    Effect.promise(async () => {
      const result = await verifySamlDomainRemote(workspaceId);
      if (!result.ok) {
        return {
          error: result.error,
          ok: false as const,
          reason: result.error,
          state: null,
          txtHost: null as string | null,
          verificationToken: null as string | null,
          verified: false,
        };
      }

      const refreshed = await fetchEnterpriseState(workspaceId);

      return {
        error: null as string | null,
        ok: true as const,
        reason: result.data.reason ?? null,
        state: refreshed,
        txtHost: result.data.txtHost ?? null,
        verificationToken: result.data.verificationToken ?? null,
        verified: result.data.verified,
      };
    }),
);

export const ToggleScimCommand = Command.make(
  "ToggleScim",
  {
    args: Schema.Struct({
      enabled: Schema.Boolean,
      workspaceId: Schema.String,
    }),
  },
  ({ enabled, workspaceId }) =>
    Effect.promise(async () => {
      const result = await toggleScimRemote(workspaceId, enabled);
      if (!result.ok) {
        return { error: result.error, ok: false as const, state: null };
      }

      const refreshed = await fetchEnterpriseState(workspaceId);

      return { error: null as string | null, ok: true as const, state: refreshed };
    }),
);

export const RotateScimTokenCommand = Command.make(
  "RotateScimToken",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) =>
    Effect.promise(async () => {
      const result = await rotateScimTokenRemote(workspaceId);
      if (!result.ok) {
        return {
          error: result.error,
          ok: false as const,
          scim: null,
          token: "",
        };
      }

      return {
        error: null as string | null,
        ok: true as const,
        scim: result.data.scim,
        token: result.data.token,
      };
    }),
);

export const RegisterOAuthAppCommand = Command.make(
  "RegisterOAuthApp",
  {
    args: Schema.Struct({
      name: Schema.String,
      redirectUri: Schema.String,
      scopes: Schema.Array(Schema.String),
      workspaceId: Schema.String,
    }),
  },
  ({ name, redirectUri, scopes, workspaceId }) =>
    Effect.promise(async () => {
      const result = await registerOAuthAppRemote(workspaceId, { name, redirectUri, scopes });
      if (!result.ok) {
        return {
          app: null,
          clientSecret: null as string | null,
          error: result.error,
          ok: false as const,
        };
      }

      return {
        app: result.data.app,
        clientSecret: result.data.clientSecret,
        error: null as string | null,
        ok: true as const,
      };
    }),
);

export const RevokeOAuthAppCommand = Command.make(
  "RevokeOAuthApp",
  { args: Schema.Struct({ appId: Schema.String, workspaceId: Schema.String }) },
  ({ appId, workspaceId }) =>
    Effect.promise(async () => {
      const result = await revokeOAuthAppRemote(workspaceId, appId);
      if (!result.ok) {
        return { error: result.error, ok: false as const, state: null };
      }

      const refreshed = await fetchEnterpriseState(workspaceId);

      return { error: null as string | null, ok: true as const, state: refreshed };
    }),
);

export const DeleteOAuthAppCommand = Command.make(
  "DeleteOAuthApp",
  { args: Schema.Struct({ appId: Schema.String, workspaceId: Schema.String }) },
  ({ appId, workspaceId }) =>
    Effect.promise(async () => {
      const result = await deleteOAuthAppRemote(workspaceId, appId);
      if (!result.ok) {
        return { error: result.error, ok: false as const, state: null };
      }

      const refreshed = await fetchEnterpriseState(workspaceId);

      return { error: null as string | null, ok: true as const, state: refreshed };
    }),
);

export const RevokeOAuthGrantCommand = Command.make(
  "RevokeOAuthGrant",
  { args: Schema.Struct({ grantId: Schema.String, workspaceId: Schema.String }) },
  ({ grantId, workspaceId }) => Effect.promise(() => revokeOAuthGrantRemote(workspaceId, grantId)),
);

export const CreateApiKeyCommand = Command.make(
  "CreateApiKey",
  {
    args: Schema.Struct({
      name: Schema.String,
      scopes: Schema.Array(Schema.String),
      workspaceId: Schema.String,
    }),
  },
  ({ name, scopes, workspaceId }) =>
    Effect.promise(async () => {
      const result = await createApiKeyRemote(workspaceId, { name, scopes });
      if (!result.ok) {
        return {
          apiKey: null,
          error: result.error,
          ok: false as const,
          secret: "",
        };
      }

      return {
        apiKey: result.data.apiKey,
        error: null as string | null,
        ok: true as const,
        secret: result.data.secret,
      };
    }),
);

export const RevokeApiKeyCommand = Command.make(
  "RevokeApiKey",
  { args: Schema.Struct({ keyId: Schema.String, workspaceId: Schema.String }) },
  ({ keyId, workspaceId }) =>
    Effect.promise(async () => {
      const result = await revokeApiKeyRemote(workspaceId, keyId);
      if (!result.ok) {
        return { error: result.error, ok: false as const, state: null };
      }

      const refreshed = await fetchEnterpriseState(workspaceId);

      return { error: null as string | null, ok: true as const, state: refreshed };
    }),
);

const resolveUploadMetadata = async (
  file: File,
  {
    durationMs,
    height,
    resolvedMimeType,
    width,
  }: {
    readonly durationMs: number | null | undefined;
    readonly height: number | null | undefined;
    readonly resolvedMimeType: string;
    readonly width: number | null | undefined;
  },
) => {
  const hasExplicitDimensions =
    width !== undefined && width !== null && height !== undefined && height !== null;
  const probed = hasExplicitDimensions
    ? { durationMs: durationMs ?? null, height, width }
    : await probeMediaFileMetadata(file, resolvedMimeType);

  return {
    durationMs: durationMs ?? probed.durationMs,
    height: height ?? probed.height,
    width: width ?? probed.width,
  };
};

const getSelectedUploadFile = (): File | null => {
  if (typeof globalThis.document === "undefined") {
    return null;
  }

  const input = globalThis.document.getElementById("modal-upload-file");
  if (!(input instanceof HTMLInputElement)) {
    return null;
  }

  return input.files?.[0] ?? null;
};

export const PickAndUploadMediaFileCommand = Command.make(
  "PickAndUploadMediaFile",
  {
    args: Schema.Struct({
      altText: Schema.optional(Schema.String),
      durationMs: Schema.optional(Schema.NullOr(Schema.Finite)),
      height: Schema.optional(Schema.NullOr(Schema.Finite)),
      width: Schema.optional(Schema.NullOr(Schema.Finite)),
      workspaceId: Schema.String,
    }),
  },
  ({ altText, durationMs, height, width, workspaceId }) =>
    Effect.promise(async () => {
      const file = getSelectedUploadFile();
      if (file === null) {
        return null;
      }

      const resolvedMimeType = file.type || "application/octet-stream";
      const meta = await resolveUploadMetadata(file, {
        durationMs,
        height,
        resolvedMimeType,
        width,
      });
      const safeAlt = altText ?? "";

      if (!isLiveBrowserSession()) {
        const nowMs = Effect.runSync(Clock.currentTimeMillis);

        return {
          altText: safeAlt,
          byteSize: file.size,
          durationMs: meta.durationMs,
          error: null as string | null,
          filename: file.name,
          height: meta.height,
          mediaAssetId: `med_local_${String(nowMs)}`,
          mimeType: file.type || "image/png",
          publicUrl: "",
          width: meta.width,
        };
      }

      const uploaded = await presignAndUploadMediaFile(workspaceId, file);
      if (!uploaded.ok) {
        return {
          altText: safeAlt,
          byteSize: file.size,
          durationMs: meta.durationMs,
          error: uploaded.error,
          filename: file.name,
          height: meta.height,
          mediaAssetId: "",
          mimeType: resolvedMimeType,
          publicUrl: "",
          width: meta.width,
        };
      }

      await recordUploadedMediaRpc({
        byteSize: uploaded.data.byteSize,
        contentType: uploaded.data.mimeType,
        durationMs: meta.durationMs,
        fileName: uploaded.data.filename,
        height: meta.height,
        mediaId: uploaded.data.mediaAssetId,
        storageKey: uploaded.data.objectKey,
        width: meta.width,
        workspaceId,
      });

      return {
        altText: safeAlt,
        byteSize: uploaded.data.byteSize,
        durationMs: meta.durationMs,
        error: null as string | null,
        filename: uploaded.data.filename,
        height: meta.height,
        mediaAssetId: uploaded.data.mediaAssetId,
        mimeType: uploaded.data.mimeType,
        publicUrl: uploaded.data.publicUrl,
        width: meta.width,
      };
    }),
);

export const DeleteMediaAssetCommand = Command.make(
  "DeleteMediaAsset",
  { args: Schema.Struct({ mediaId: Schema.String, workspaceId: Schema.String }) },
  ({ mediaId, workspaceId }) => Effect.promise(() => deleteMediaAssetRpc(workspaceId, mediaId)),
);

/**
 * A sign-up that still needs its address confirmed starts no session, but the browser may keep the
 * one of another account.
 */
const isSignedInAs = (session: BrowserSessionState | null, email: string): boolean =>
  session?.authenticated === true &&
  session.user?.email.trim().toLowerCase() === email.trim().toLowerCase();

/** Sends the browser back to the app that asked to connect. `false` when it can't be redirected. */
const resumeOAuthRequest = async (oauthQuery: string): Promise<boolean> => {
  const cont = await continueOAuthAuthorizeRemote(oauthQuery);
  const contUrl = cont.ok ? (cont.data.url ?? cont.data.redirectURI) : undefined;

  return (
    (contUrl !== undefined && redirectBrowser(contUrl)) ||
    redirectBrowser(apiUrl(`/api/auth/oauth2/authorize?${oauthQuery}`))
  );
};

const emailAuthSucceeded = <Bundle>(
  bundle: Bundle,
  next?: "redirected" | "requiresEmailVerification" | "twoFactorRequired",
) => ({
  bundle,
  error: null as string | null,
  ok: true as const,
  redirected: next === "redirected",
  requiresEmailVerification: next === "requiresEmailVerification",
  twoFactorRequired: next === "twoFactorRequired",
});

export const SubmitEmailAuthCommand = Command.make(
  "SubmitEmailAuth",
  {
    args: Schema.Struct({
      email: Schema.String,
      mode: Schema.Literals(["login", "signup"]),
      name: Schema.String,
      password: Schema.String,
      pendingOAuthQuery: Schema.optional(Schema.String),
      /** The plan a new account came for. The link in its confirmation mail carries it on. */
      plan: Schema.optional(PaidPlan),
      termsAcceptedVersion: Schema.optional(Schema.String),
    }),
  },
  ({ email, mode, name, password, pendingOAuthQuery, plan, termsAcceptedVersion }) =>
    Effect.promise(async () => {
      const oauthQuery = pendingOAuthQuery?.trim() || undefined;
      const result =
        mode === "signup"
          ? await signUpWithEmailRemote({
              callbackURL: appUrl(welcomePathOf(plan ?? null)),
              email,
              name: name || email.split("@")[0] || "Member",
              oauthQuery,
              password,
              termsAcceptedVersion,
            })
          : await signInWithEmailRemote({ email, oauthQuery, password });

      if (!result.ok) {
        return {
          bundle: null,
          error: result.error,
          ok: false as const,
          redirected: false,
          requiresEmailVerification: false,
          twoFactorRequired: false,
        };
      }

      if (result.data.twoFactorRedirect === true && result.data.user === undefined) {
        return emailAuthSucceeded(null, "twoFactorRequired");
      }

      const redirectUrl = result.data.url?.trim() ?? "";
      if (redirectUrl.length > 0 && redirectBrowser(result.data.url ?? "")) {
        return emailAuthSucceeded(null, "redirected");
      }

      const isWhoSignedIn = (session: BrowserSessionState | null): boolean =>
        session?.authenticated === true && (mode === "login" || isSignedInAs(session, email));

      if (
        oauthQuery !== undefined &&
        isWhoSignedIn(await fetchBrowserSessionRemote()) &&
        (await resumeOAuthRequest(oauthQuery))
      ) {
        return emailAuthSucceeded(null, "redirected");
      }

      const bundle = await hydrateAuthenticatedBundle();
      const { session } = bundle;

      if (mode === "signup" && !isSignedInAs(session, email)) {
        return emailAuthSucceeded(bundle, "requiresEmailVerification");
      }

      if (
        oauthQuery !== undefined &&
        session?.authenticated === true &&
        (await resumeOAuthRequest(oauthQuery))
      ) {
        return emailAuthSucceeded(bundle, "redirected");
      }

      return emailAuthSucceeded(bundle);
    }),
);

export const VerifyTwoFactorCommand = Command.make(
  "VerifyTwoFactor",
  {
    args: Schema.Struct({
      code: Schema.String,
      pendingOAuthQuery: Schema.optional(Schema.String),
      trustDevice: Schema.Boolean,
      useBackupCode: Schema.Boolean,
    }),
  },
  ({ code, pendingOAuthQuery, trustDevice, useBackupCode }) =>
    Effect.promise(async () => {
      const oauthQuery = pendingOAuthQuery?.trim() ?? "";
      const verify = useBackupCode ? verifyTwoFactorBackupCodeRemote : verifyTwoFactorTotpRemote;
      const result = await verify(code.trim(), { oauthQuery, trustDevice });

      if (!result.ok) {
        return {
          bundle: null,
          error: result.error,
          ok: false as const,
          redirected: false,
        };
      }

      if (
        result.data.url !== undefined &&
        result.data.url.trim().length > 0 &&
        redirectBrowser(result.data.url)
      ) {
        return {
          bundle: null,
          error: null as string | null,
          ok: true as const,
          redirected: true,
        };
      }

      if (oauthQuery.length > 0) {
        const cont = await continueOAuthAuthorizeRemote(oauthQuery);
        const contUrl = cont.ok ? (cont.data.url ?? cont.data.redirectURI) : undefined;
        if (contUrl !== undefined && redirectBrowser(contUrl)) {
          return {
            bundle: null,
            error: null as string | null,
            ok: true as const,
            redirected: true,
          };
        }

        if (redirectBrowser(apiUrl(`/api/auth/oauth2/authorize?${oauthQuery}`))) {
          return {
            bundle: null,
            error: null as string | null,
            ok: true as const,
            redirected: true,
          };
        }
      }

      const bundle = await hydrateAuthenticatedBundle();

      return {
        bundle,
        error: null as string | null,
        ok: true as const,
        redirected: false,
      };
    }),
);

export const ContinueOAuthAuthorizeCommand = Command.make(
  "ContinueOAuthAuthorize",
  { args: Schema.Struct({ oauthQuery: Schema.String }) },
  ({ oauthQuery }) =>
    Effect.promise(async () => {
      const trimmed = oauthQuery.trim();
      if (trimmed.length === 0) {
        return { error: "Missing OAuth authorization query.", ok: false as const };
      }

      const result = await continueOAuthAuthorizeRemote(trimmed);
      const targetUrl = result.ok ? (result.data.url ?? result.data.redirectURI) : undefined;
      if (targetUrl !== undefined && redirectBrowser(targetUrl)) {
        return { error: null as string | null, ok: true as const };
      }

      if (redirectBrowser(apiUrl(`/api/auth/oauth2/authorize?${trimmed}`))) {
        return { error: null as string | null, ok: true as const };
      }

      return {
        error: result.ok ? "Could not resume OAuth authorization." : result.error,
        ok: false as const,
      };
    }),
);

export const StartSocialAuthCommand = Command.make(
  "StartSocialAuth",
  {
    args: Schema.Struct({
      callbackPath: Schema.String,
      linkToAccount: Schema.optional(Schema.Boolean),
      pendingOAuthQuery: Schema.optional(Schema.String),
      provider: Schema.Literals(["google", "github"]),
    }),
  },
  ({ callbackPath, linkToAccount, pendingOAuthQuery, provider }) =>
    Effect.promise(async () => {
      const target = appUrl(callbackPath || "/");
      const oauthQuery = pendingOAuthQuery?.trim() ?? "";
      const result =
        linkToAccount === true
          ? await initiateSocialLinkRemote(provider, target)
          : await initiateSocialSignInRemote(provider, {
              callbackURL: target,
              oauthQuery: oauthQuery.length > 0 ? oauthQuery : undefined,
            });

      if (!result.ok) {
        return { error: result.error, ok: false as const };
      }

      const nextUrl = result.data.url ?? result.data.redirectURI;
      if (nextUrl !== undefined && redirectBrowser(nextUrl)) {
        return { error: null as string | null, ok: true as const };
      }

      return {
        error: `Social sign-in provider "${provider}" did not return a redirect URL.`,
        ok: false as const,
      };
    }),
);

export const SubmitSamlSsoCommand = Command.make(
  "SubmitSamlSso",
  {
    args: Schema.Struct({
      domain: Schema.String,
      pendingOAuthQuery: Schema.optional(Schema.String),
    }),
  },
  ({ domain, pendingOAuthQuery }) =>
    Effect.promise(async () => {
      const oauthQuery = pendingOAuthQuery?.trim() ?? "";
      const result = await initiateSamlSsoRemote(domain, {
        callbackURL: appUrl("/"),
        oauthQuery: oauthQuery.length > 0 ? oauthQuery : undefined,
      });
      if (!result.ok) {
        return { error: result.error, ok: false as const, redirectUrl: null as string | null };
      }

      const targetUrl = result.data.url ?? result.data.redirectURI;
      if (targetUrl !== undefined && redirectBrowser(targetUrl)) {
        return { error: null as string | null, ok: true as const, redirectUrl: targetUrl };
      }

      return {
        error: `No company sign-in is set up for ${domain}.`,
        ok: false as const,
        redirectUrl: null as string | null,
      };
    }),
);

/** Leaves for an address the server gave. */
export const OpenAddressCommand = Command.make(
  "OpenAddress",
  { args: Schema.Struct({ url: Schema.String }) },
  ({ url }) => Effect.sync(() => redirectBrowser(url)),
);

/** Connects one of the sign-in's accounts and goes back to where it started, or says why it couldn't. */
export const ConnectAccountCommand = Command.make(
  "ConnectAccount",
  { args: Schema.Struct({ externalAccountId: Schema.String }) },
  ({ externalAccountId }) =>
    Effect.promise(async (): Promise<string | null> => {
      const result = await connectChosenAccountRemote(externalAccountId);
      if (!result.ok) {
        return result.error;
      }

      return redirectBrowser(result.data.redirectUrl)
        ? null
        : "The account is connected. Go back to Peal to see it.";
    }),
);

export const SubmitOAuthConsentCommand = Command.make(
  "SubmitOAuthConsent",
  {
    args: Schema.Struct({
      accept: Schema.Boolean,
      oauthQuery: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ accept, oauthQuery, workspaceId }) =>
    Effect.promise(async () => {
      const rawQuery =
        oauthQuery.trim().length > 0
          ? oauthQuery.trim()
          : (globalThis.window?.location?.search?.slice(1) ?? "");
      const result = await submitOAuthConsentRemote({ accept, oauthQuery: rawQuery, workspaceId });

      if (!result.ok) {
        return { accepted: accept, error: result.error, ok: false as const, redirected: false };
      }

      const targetUrl = result.data.url ?? result.data.redirectURI;
      if (targetUrl !== undefined && redirectBrowser(targetUrl)) {
        return {
          accepted: accept,
          error: null as string | null,
          ok: true as const,
          redirected: true,
        };
      }

      if (isLiveBrowserSession()) {
        return {
          accepted: accept,
          error: "Authorization server did not return a redirect URL.",
          ok: false as const,
          redirected: false,
        };
      }

      return {
        accepted: accept,
        error: null as string | null,
        ok: true as const,
        redirected: false,
      };
    }),
);

export const SignOutSessionCommand = Command.make("SignOutSession", {}, () =>
  Effect.promise(() => signOutRemote()),
);

export const runUpdateAccountProfile = async ({
  emailChanged,
  name,
  newEmail,
}: {
  readonly emailChanged: boolean;
  readonly name: string;
  readonly newEmail: string;
}) => {
  const nameRes = await updateAccountProfileRemote(name.trim());
  if (!nameRes.ok) {
    return { error: nameRes.error, nameSaved: false, ok: false as const };
  }

  if (emailChanged) {
    const emailRes = await changeAccountEmailRemote(newEmail.trim(), appUrl("/account/settings"));
    if (!emailRes.ok) {
      return { error: emailRes.error, nameSaved: true, ok: false as const };
    }
  }

  return { error: null as string | null, nameSaved: true, ok: true as const };
};

export const UpdateAccountProfileCommand = Command.make(
  "UpdateAccountProfile",
  {
    args: Schema.Struct({
      emailChanged: Schema.Boolean,
      name: Schema.String,
      newEmail: Schema.String,
    }),
  },
  (args) => Effect.promise(() => runUpdateAccountProfile(args)),
);

export const RevokeAccountSessionCommand = Command.make(
  "RevokeAccountSession",
  { args: Schema.Struct({ token: Schema.String }) },
  ({ token }) => Effect.promise(() => revokeAccountSessionRemote(token)),
);

export const RevokeOtherAccountSessionsCommand = Command.make(
  "RevokeOtherAccountSessions",
  { args: Schema.Struct({}) },
  () => Effect.promise(() => revokeOtherAccountSessionsRemote()),
);

export const ToggleAccountTwoFactorCommand = Command.make(
  "ToggleAccountTwoFactor",
  {
    args: Schema.Struct({
      enable: Schema.Boolean,
      password: Schema.String,
    }),
  },
  ({ enable, password }) =>
    Effect.promise(async () => {
      if (enable) {
        const result = await enableTwoFactorRemote(password);
        if (!result.ok) {
          return {
            backupCodes: [] as readonly string[],
            enabled: false,
            error: result.error,
            ok: false as const,
            pendingVerification: false,
            totpUri: "",
          };
        }

        return {
          backupCodes: result.data.backupCodes ?? [],
          enabled: false,
          error: null as string | null,
          ok: true as const,
          pendingVerification: true,
          totpUri: result.data.totpURI ?? "",
        };
      }

      const result = await disableTwoFactorRemote(password);
      if (!result.ok) {
        return {
          backupCodes: [] as readonly string[],
          enabled: true,
          error: result.error,
          ok: false as const,
          pendingVerification: false,
          totpUri: "",
        };
      }

      return {
        backupCodes: [] as readonly string[],
        enabled: false,
        error: null as string | null,
        ok: true as const,
        pendingVerification: false,
        totpUri: "",
      };
    }),
);

export const ConfirmTwoFactorSetupCommand = Command.make(
  "ConfirmTwoFactorSetup",
  { args: Schema.Struct({ code: Schema.String }) },
  ({ code }) =>
    Effect.promise(async () => {
      const result = await verifyTwoFactorTotpRemote(code.trim());
      if (!result.ok) {
        return { error: result.error, ok: false as const };
      }

      return { error: null as string | null, ok: true as const };
    }),
);

export const RegenerateBackupCodesCommand = Command.make(
  "RegenerateBackupCodes",
  { args: Schema.Struct({ password: Schema.String }) },
  ({ password }) =>
    Effect.promise(async () => {
      const result = await generateBackupCodesRemote(password);
      if (!result.ok) {
        return { backupCodes: [] as readonly string[], error: result.error, ok: false as const };
      }

      return {
        backupCodes: result.data.backupCodes ?? [],
        error: null as string | null,
        ok: true as const,
      };
    }),
);

export const DeleteUserAccountCommand = Command.make(
  "DeleteUserAccount",
  { args: Schema.Struct({ password: Schema.optional(Schema.String) }) },
  ({ password }) => Effect.promise(() => deleteUserAccountRemote(password)),
);

export const StartSocialOAuthCommand = Command.make(
  "StartSocialOAuth",
  {
    args: Schema.Struct({
      loginKind: Schema.optional(LinkedInLoginKind),
      platform: SocialPlatform,
      returnTo: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ loginKind, platform, returnTo, workspaceId }) =>
    Effect.promise(async () => {
      const result = await startSocialOAuthRemote(workspaceId, platform, returnTo, loginKind);
      if (!result.ok) {
        return { error: result.error, ok: false as const };
      }

      redirectBrowser(result.data.authorizationUrl);

      return { error: null as string | null, ok: true as const };
    }),
);

export const ConnectBlueskyCommand = Command.make(
  "ConnectBluesky",
  {
    args: Schema.Struct({
      appPassword: Schema.String,
      identifier: Schema.String,
      serviceUrl: Schema.optional(Schema.String),
      workspaceId: Schema.String,
    }),
  },
  ({ appPassword, identifier, serviceUrl, workspaceId }) =>
    Effect.promise(async () => {
      const result = await connectBlueskyRemote(workspaceId, {
        appPassword,
        identifier,
        ...(serviceUrl !== undefined && serviceUrl.trim().length > 0
          ? { serviceUrl: serviceUrl.trim() }
          : {}),
      });

      if (!result.ok) {
        return { account: null, error: result.error, ok: false as const };
      }

      return { account: result.data, error: null as string | null, ok: true as const };
    }),
);

export const SaveByoXAppCommand = Command.make(
  "SaveByoXApp",
  {
    args: Schema.Struct({
      clientId: Schema.String,
      clientSecret: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ clientId, clientSecret, workspaceId }) =>
    Effect.promise(() => saveByoXAppRemote(workspaceId, { clientId, clientSecret })),
);

export const DeleteByoXAppCommand = Command.make(
  "DeleteByoXApp",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => Effect.promise(() => deleteByoXAppRemote(workspaceId)),
);

export const StartAdOAuthCommand = Command.make(
  "StartAdOAuth",
  {
    args: Schema.Struct({
      network: AdNetwork,
      returnTo: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ network, returnTo, workspaceId }) =>
    Effect.promise(async () => {
      const result = await startAdOAuthRemote(workspaceId, network, returnTo);
      if (!result.ok) {
        return { error: result.error, ok: false as const };
      }

      redirectBrowser(result.data.authorizationUrl);

      return { error: null as string | null, ok: true as const };
    }),
);

/** Saves the accounts to keep. The plan change only starts once this has worked. */
export const SaveKeptAccountsCommand = Command.make(
  "SaveKeptAccounts",
  {
    args: Schema.Struct({ accountIds: Schema.Array(Schema.String), workspaceId: Schema.String }),
  },
  ({ accountIds, workspaceId }) =>
    Effect.promise(async () => {
      const result = await saveKeptAccountsRemote(workspaceId, accountIds);

      return { error: result.ok ? null : result.error, ok: result.ok };
    }),
);

export const StartBillingCheckoutCommand = Command.make(
  "StartBillingCheckout",
  {
    args: Schema.Struct({
      termsAcceptedVersion: Schema.optional(Schema.String),
      tier: Schema.Literals(["pro", "agency", "scale"]),
      workspaceAddress: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ termsAcceptedVersion, tier, workspaceAddress, workspaceId }) =>
    Effect.promise(async () => {
      const result = await startBillingCheckoutRemote(workspaceId, {
        cancelUrl: appUrl(`/${workspaceAddress}/settings/billing?checkout=cancelled`),
        successUrl: appUrl(`/${workspaceAddress}/settings/billing?checkout=success`),
        ...(termsAcceptedVersion !== undefined ? { termsAcceptedVersion } : {}),
        tier,
      });

      if (!result.ok) {
        return { error: result.error, ok: false as const };
      }

      if (result.data.url !== null) {
        redirectBrowser(result.data.url);
      }

      return { error: null as string | null, ok: true as const };
    }),
);

export const OpenBillingPortalCommand = Command.make(
  "OpenBillingPortal",
  {
    args: Schema.Struct({
      workspaceAddress: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ workspaceAddress, workspaceId }) =>
    Effect.promise(async () => {
      const result = await openBillingPortalRemote(
        workspaceId,
        appUrl(`/${workspaceAddress}/settings/billing`),
      );

      if (!result.ok) {
        return { error: result.error, ok: false as const };
      }

      if (result.data.url !== null) {
        redirectBrowser(result.data.url);
      }

      return { error: null as string | null, ok: true as const };
    }),
);

export const WithdrawBillingContractCommand = Command.make(
  "WithdrawBillingContract",
  {
    args: Schema.Struct({
      consumerEmail: Schema.String,
      consumerName: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ consumerEmail, consumerName, workspaceId }) =>
    Effect.promise(async () => {
      const result = await withdrawBillingContractRemote(workspaceId, {
        consumerEmail: consumerEmail.trim(),
        consumerName: consumerName.trim(),
      });

      if (!result.ok) {
        return {
          acknowledgedEmail: null as string | null,
          emailDelivered: false,
          error: result.error,
          ok: false as const,
          referenceId: null as string | null,
          refundedAmountFormatted: null as string | null,
          refundedCents: 0,
        };
      }

      return {
        acknowledgedEmail: result.data.acknowledgedEmail,
        emailDelivered: result.data.emailDelivered,
        error: null as string | null,
        ok: true as const,
        referenceId: result.data.referenceId,
        refundedAmountFormatted: result.data.refundedAmountFormatted ?? null,
        refundedCents: result.data.refundedCents,
      };
    }),
);

export const CancelSubscriptionCommand = Command.make(
  "CancelSubscription",
  { args: Schema.Struct({ cancelImmediately: Schema.Boolean, workspaceId: Schema.String }) },
  ({ cancelImmediately, workspaceId }) =>
    Effect.promise(() => cancelSubscriptionRpc(workspaceId, cancelImmediately)),
);

export const RemovePaymentMethodCommand = Command.make(
  "RemovePaymentMethod",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => Effect.promise(() => removePaymentMethodRpc(workspaceId)),
);

export const ConfigureXGuardrailCommand = Command.make(
  "ConfigureXGuardrail",
  {
    args: Schema.Struct({
      mode: XBillingMode,
      monthlyCapCents: Schema.Finite,
      workspaceId: Schema.String,
    }),
  },
  ({ mode, monthlyCapCents, workspaceId }) =>
    Effect.promise(() => configureXGuardrailRpc(workspaceId, mode, monthlyCapCents)),
);

export const LoadTikTokCreatorInfoCommand = Command.make(
  "LoadTikTokCreatorInfo",
  {
    args: Schema.Struct({
      socialAccountId: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ socialAccountId, workspaceId }) =>
    Effect.promise(() => fetchTikTokCreatorInfoRemote(workspaceId, socialAccountId)),
);

export const SearchThreadsPlacesCommand = Command.make(
  "SearchThreadsPlaces",
  {
    args: Schema.Struct({
      query: Schema.String,
      socialAccountId: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ query, socialAccountId, workspaceId }) =>
    Effect.promise(() => fetchThreadsPlacesRemote(workspaceId, { query, socialAccountId })),
);

export const SavePostCommand = Command.make(
  "SavePost",
  {
    args: Schema.Struct({
      altTextByMediaId: Schema.optional(Schema.Record(Schema.String, Schema.String)),
      approvedRevision: Schema.optional(Schema.Int),
      connections: Schema.Array(SampleConnection),
      editingPostId: Schema.NullOr(Schema.String),
      existingTargetIdByKey: Schema.optional(Schema.Record(Schema.String, Schema.String)),
      firstComment: Schema.optional(Schema.String),
      instagramFormat: Schema.Literals(["feed", "reel", "story"]),
      loadedSettings: Schema.optional(LoadedSettings),
      mediaIds: Schema.Array(Schema.String),
      mode: Schema.Literals(["draft", "review", "schedule"]),
      pendingPostId: Schema.optional(Schema.NullOr(Schema.String)),
      platforms: Schema.Array(SocialPlatform),
      preservedParts: Schema.optional(PreservedPostParts),
      scheduledAt: Schema.NullOr(Schema.String),
      targetFirstComments: Schema.optional(Schema.Array(TargetFirstComment)),
      text: Schema.String,
      threadFollowUp: Schema.String,
      threadsOptions: Schema.optional(ComposerThreadsOptions),
      tiktokMode: Schema.Literals(["directPost", "draftInbox"]),
      tiktokOptions: Schema.optional(ComposerTikTokOptions),
      timeZone: Schema.String,
      title: Schema.optional(Schema.String),
      workspaceId: Schema.String,
      xOverrideText: Schema.String,
      xThreadFollowUpOverride: Schema.NullOr(Schema.String),
      youtubeOptions: Schema.optional(ComposerYouTubeOptions),
    }),
  },
  (args) => Effect.promise(() => savePostRpc(args)),
);

export const RetryPostCommand = Command.make(
  "RetryPost",
  {
    args: Schema.Struct({
      postId: Schema.String,
      timeZone: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  (args) => Effect.promise(() => retryPostRpc(args)),
);

export const CancelPostCommand = Command.make(
  "CancelPost",
  { args: Schema.Struct({ postId: Schema.String, workspaceId: Schema.String }) },
  ({ postId, workspaceId }) => Effect.promise(() => cancelPostRpc(workspaceId, postId)),
);

export const DisconnectSocialAccountCommand = Command.make(
  "DisconnectSocialAccount",
  { args: Schema.Struct({ socialAccountId: Schema.String, workspaceId: Schema.String }) },
  ({ socialAccountId, workspaceId }) =>
    Effect.promise(() => disconnectSocialAccountRpc(workspaceId, socialAccountId)),
);

export const ResumeSocialAccountsCommand = Command.make(
  "ResumeSocialAccounts",
  {
    args: Schema.Struct({
      socialAccountIds: Schema.Array(Schema.String),
      workspaceId: Schema.String,
    }),
  },
  ({ socialAccountIds, workspaceId }) =>
    Effect.promise(() => resumeSocialAccountsRpc(workspaceId, socialAccountIds)),
);

export const SetXAnalyticsOptInCommand = Command.make(
  "SetXAnalyticsOptIn",
  {
    args: Schema.Struct({
      enabled: Schema.Boolean,
      socialAccountId: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ enabled, socialAccountId, workspaceId }) =>
    Effect.promise(() => setXAnalyticsOptInRpc(workspaceId, { enabled, socialAccountId })),
);

export const ProposeAdChangeCommand = Command.make(
  "ProposeAdChange",
  {
    args: Schema.Struct({
      adAccountId: Schema.String,
      campaignId: Schema.NullOr(Schema.String),
      currentValue: Schema.String,
      estimatedDailySpendDeltaCents: Schema.Finite,
      field: Schema.String,
      kind: AdChangeKind,
      linkedPostId: Schema.NullOr(Schema.String),
      network: AdNetwork,
      proposedDailyBudgetCents: Schema.Finite,
      proposedValue: Schema.String,
      rationale: Schema.String,
      specJson: Schema.optional(Schema.String),
      targetRef: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  (args) => Effect.promise(() => proposeAdChangeRpc(args)),
);

export const ApproveAdChangeCommand = Command.make(
  "ApproveAdChange",
  {
    args: Schema.Struct({
      adAccountId: Schema.String,
      expectedDailyBudgetCents: Schema.Finite,
      proposalId: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  (args) => Effect.promise(() => approveAdChangeRpc(args)),
);

export const RejectAdChangeCommand = Command.make(
  "RejectAdChange",
  {
    args: Schema.Struct({
      proposalId: Schema.String,
      reason: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  (args) => Effect.promise(() => rejectAdChangeRpc(args)),
);

export const RollbackAdChangeCommand = Command.make(
  "RollbackAdChange",
  {
    args: Schema.Struct({
      adAccountId: Schema.String,
      proposalId: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  (args) => Effect.promise(() => rollbackAdChangeRpc(args)),
);

export const ResolveAdChangeOutcomeCommand = Command.make(
  "ResolveAdChangeOutcome",
  {
    args: Schema.Struct({
      outcome: Schema.Literals(["applied", "notApplied"]),
      proposalId: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  (args) => Effect.promise(() => resolveAdChangeOutcomeRpc(args)),
);

export const ConfigureAdAccountWritesCommand = Command.make(
  "ConfigureAdAccountWrites",
  {
    args: Schema.Struct({
      adAccountId: Schema.String,
      dailyBudgetCapCents: Schema.Finite,
      enableWrites: Schema.Boolean,
      monthlySpendCeilingCents: Schema.Finite,
      workspaceId: Schema.String,
    }),
  },
  (args) => Effect.promise(() => configureAdAccountWritesRpc(args)),
);

export const DisconnectAdAccountCommand = Command.make(
  "DisconnectAdAccount",
  { args: Schema.Struct({ adAccountId: Schema.String, workspaceId: Schema.String }) },
  ({ adAccountId, workspaceId }) =>
    Effect.promise(() => disconnectAdAccountRpc(workspaceId, adAccountId)),
);

export const RenameWorkspaceCommand = Command.make(
  "RenameWorkspace",
  {
    args: Schema.Struct({
      name: Schema.String,
      timeZone: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ name, timeZone, workspaceId }) =>
    Effect.promise(() => renameWorkspaceRpc(workspaceId, { name, timeZone })),
);

export const InviteMemberCommand = Command.make(
  "InviteMember",
  {
    args: Schema.Struct({
      email: Schema.String,
      role: WorkspaceRole,
      workspaceId: Schema.String,
    }),
  },
  (args) => Effect.promise(() => inviteMemberRpc(args)),
);

export const AcceptInvitationCommand = Command.make(
  "AcceptInvitation",
  {
    args: Schema.Struct({
      email: Schema.String,
      invitationId: Schema.String,
      userId: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  (args) => Effect.promise(() => acceptInvitationRpc(args)),
);

export const RevokeInvitationCommand = Command.make(
  "RevokeInvitation",
  { args: Schema.Struct({ invitationId: Schema.String, workspaceId: Schema.String }) },
  ({ invitationId, workspaceId }) =>
    Effect.promise(() => revokeInvitationRpc(workspaceId, invitationId)),
);

export const ChangeMemberRoleCommand = Command.make(
  "ChangeMemberRole",
  {
    args: Schema.Struct({
      role: WorkspaceRole,
      userId: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ role, userId, workspaceId }) =>
    Effect.promise(() => changeMemberRoleRpc(workspaceId, { role, userId })),
);

export const RemoveMemberCommand = Command.make(
  "RemoveMember",
  { args: Schema.Struct({ userId: Schema.String, workspaceId: Schema.String }) },
  ({ userId, workspaceId }) => Effect.promise(() => removeMemberRpc(workspaceId, userId)),
);

export const EraseWorkspaceCommand = Command.make(
  "EraseWorkspace",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => Effect.promise(() => eraseWorkspaceRpc(workspaceId)),
);

export const RegisterWebhookCommand = Command.make(
  "RegisterWebhook",
  {
    args: Schema.Struct({
      events: Schema.Array(SubscribableEventType),
      url: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  (args) => Effect.promise(() => registerWebhookEndpointRpc(args)),
);

export const RevokeWebhookCommand = Command.make(
  "RevokeWebhook",
  { args: Schema.Struct({ endpointId: Schema.String, workspaceId: Schema.String }) },
  ({ endpointId, workspaceId }) =>
    Effect.promise(() => revokeWebhookEndpointRpc(workspaceId, endpointId)),
);

export const CreateReviewBatchCommand = Command.make(
  "CreateReviewBatch",
  {
    args: Schema.Struct({
      postIds: Schema.Array(Schema.String),
      recipientEmail: Schema.optional(Schema.String),
      title: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ postIds, recipientEmail, title, workspaceId }) =>
    Effect.promise(() =>
      createReviewBatchRemote(workspaceId, {
        postIds,
        ...(recipientEmail !== undefined && recipientEmail.trim().length > 0
          ? { recipientEmail: recipientEmail.trim() }
          : {}),
        title,
      }),
    ),
);

export const CreateConnectLinkCommand = Command.make(
  "CreateConnectLink",
  {
    args: Schema.Struct({
      allowedAdNetworks: Schema.Array(AdNetwork),
      allowedPlatforms: Schema.Array(SocialPlatform),
      label: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ allowedAdNetworks, allowedPlatforms, label, workspaceId }) =>
    Effect.promise(() =>
      createConnectLinkRemote(workspaceId, {
        allowedAdNetworks,
        allowedPlatforms,
        label,
      }),
    ),
);

export const LoadPublicReviewCommand = Command.make(
  "LoadPublicReview",
  { args: Schema.Struct({ token: Schema.String }) },
  ({ token }) =>
    Effect.promise(async () => {
      await bootRuntimeConfig();

      return fetchPublicReviewBatchRemote(token);
    }),
);

export const SubmitPublicReviewDecisionCommand = Command.make(
  "SubmitPublicReviewDecision",
  {
    args: Schema.Struct({
      comment: Schema.NullOr(Schema.String),
      contentDigest: Schema.String,
      decision: Schema.Literals(["approved", "changesRequested"]),
      postId: Schema.String,
      reviewerName: Schema.String,
      token: Schema.String,
    }),
  },
  ({ token, ...decision }) =>
    Effect.promise(() => submitPublicReviewDecisionRemote(token, decision)),
);

export const LoadPublicConnectCommand = Command.make(
  "LoadPublicConnect",
  { args: Schema.Struct({ token: Schema.String }) },
  ({ token }) =>
    Effect.promise(
      async (): Promise<{
        readonly billingEnabled?: boolean | null;
        readonly link: Awaited<ReturnType<typeof fetchPublicConnectLinkRemote>>;
        readonly oauthProviders: OAuthProvidersStatus | null;
      }> => {
        const runtimeConfig = await bootRuntimeConfig();
        const [link, oauthProviders] = await Promise.all([
          fetchPublicConnectLinkRemote(token),
          fetchOAuthProvidersRemote(),
        ]);

        return {
          billingEnabled: runtimeConfig?.billingEnabled ?? null,
          link,
          oauthProviders,
        };
      },
    ),
);

export const StartPublicConnectSocialCommand = Command.make(
  "StartPublicConnectSocial",
  {
    args: Schema.Struct({
      loginKind: Schema.optional(LinkedInLoginKind),
      platform: SocialPlatform,
      token: Schema.String,
    }),
  },
  ({ loginKind, platform, token }) =>
    Effect.promise(async () => {
      const result = await startPublicConnectSocialRemote(token, platform, loginKind);
      if (!result.ok) {
        return { error: result.error, ok: false as const };
      }

      redirectBrowser(result.data.authorizationUrl);

      return { error: null as string | null, ok: true as const };
    }),
);

export const StartPublicConnectAdCommand = Command.make(
  "StartPublicConnectAd",
  { args: Schema.Struct({ network: AdNetwork, token: Schema.String }) },
  ({ network, token }) =>
    Effect.promise(async () => {
      const result = await startPublicConnectAdRemote(token, network);
      if (!result.ok) {
        return { error: result.error, ok: false as const };
      }

      redirectBrowser(result.data.authorizationUrl);

      return { error: null as string | null, ok: true as const };
    }),
);

export const RotateWebhookEndpointCommand = Command.make(
  "RotateWebhookEndpoint",
  {
    args: Schema.Struct({
      events: Schema.Array(SubscribableEventType),
      oldEndpointId: Schema.String,
      url: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  (args) => Effect.promise(() => rotateWebhookEndpointRpc(args)),
);

export const ReviewPostCommand = Command.make(
  "ReviewPost",
  {
    args: Schema.Struct({
      comment: Schema.NullOr(Schema.String),
      decision: Schema.Literals(["approved", "changesRequested"]),
      postId: Schema.String,
      reviewerName: Schema.String,
      revision: Schema.Int,
      workspaceId: Schema.String,
    }),
  },
  (args) => Effect.promise(() => reviewPostRpc(args)),
);

const QueueSlotCommandItem = Schema.Struct({
  dayOfWeek: Schema.Int,
  time: Schema.String,
});

export const ChangeQueueSlotsCommand = Command.make(
  "ChangeQueueSlots",
  {
    args: Schema.Struct({
      add: Schema.Array(QueueSlotCommandItem),
      remove: Schema.Array(QueueSlotCommandItem),
      timeZone: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  (args) => Effect.promise(() => changeQueueSlotsRpc(args)),
);

export const RevokeConnectLinkCommand = Command.make(
  "RevokeConnectLink",
  {
    args: Schema.Struct({
      connectLinkId: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ connectLinkId, workspaceId }) =>
    Effect.promise(() => revokeConnectLinkRpc(workspaceId, connectLinkId)),
);

/** Reads a review link's answers in full. With `copyLink`, also puts its address in the clipboard. */
export const LoadReviewBatchDetailCommand = Command.make(
  "LoadReviewBatchDetail",
  {
    args: Schema.Struct({
      copyLink: Schema.Boolean,
      reviewBatchId: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ copyLink, reviewBatchId, workspaceId }) =>
    Effect.gen(function* () {
      const result = yield* Effect.promise(() =>
        fetchReviewBatchDetailRemote(workspaceId, reviewBatchId),
      );
      if (!result.ok) {
        return { copied: false, detail: ReviewBatchDetail.Failed(), error: result.error };
      }

      const { decisions, reviewUrl } = result.data;
      const copied =
        copyLink && reviewUrl !== null
          ? yield* Effect.promise(() => copyTextReporting(reviewUrl))
          : false;

      return {
        copied,
        detail: ReviewBatchDetail.Loaded({ decisions, reviewUrl }),
        error: null,
      };
    }),
);

export const RevokeReviewBatchCommand = Command.make(
  "RevokeReviewBatch",
  {
    args: Schema.Struct({
      reviewBatchId: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ reviewBatchId, workspaceId }) =>
    Effect.promise(() => revokeReviewBatchRpc(workspaceId, reviewBatchId)),
);

export const SendTestWebhookCommand = Command.make(
  "SendTestWebhook",
  {
    args: Schema.Struct({
      endpointId: Schema.String,
      eventType: Schema.optional(Schema.String),
      workspaceId: Schema.String,
    }),
  },
  ({ endpointId, eventType, workspaceId }) =>
    Effect.promise(() => sendTestWebhookRemote(workspaceId, { endpointId, eventType })),
);

export const SaveAnalyticsConsentCommand = Command.make(
  "SaveAnalyticsConsent",
  {
    args: Schema.Struct({
      choice: Schema.Literals(["granted", "declined"]),
      userId: Schema.String,
    }),
  },
  ({ choice, userId }) =>
    Effect.gen(function* () {
      const decidedAtMs = yield* Clock.currentTimeMillis;
      saveAnalyticsConsentRecord({
        choice,
        decidedAtMs,
        noticeVersion: ANALYTICS_NOTICE_VERSION,
        userId,
      });
    }),
);
