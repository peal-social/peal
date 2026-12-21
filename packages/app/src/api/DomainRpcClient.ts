import type * as Api from "@alchemy.run/domain/Api";
import {
  AcceptInvitation,
  ApproveAdChange,
  CancelPost,
  CancelSubscription,
  ChangeMemberRole,
  ConfigureAdAccountWrites,
  ConfigureQueueSlots,
  ConfigureXGuardrail,
  CreatePost,
  DeleteMediaAsset,
  DisconnectAdAccount,
  DisconnectSocialAccount,
  EraseWorkspace,
  InvitationId,
  InviteMember,
  MarkMediaReady,
  PealApi,
  ProposeAdChange,
  RegisterWebhookEndpoint,
  RejectAdChange,
  RemoveMember,
  RemovePaymentMethod,
  RenameWorkspace,
  ReserveMediaUpload,
  ReviewPost,
  RevokeConnectLink,
  RevokeInvitation,
  RevokeReviewBatch,
  RevokeWebhookEndpoint,
  RollbackAdChange,
  SchedulePost,
  SetXAnalyticsOptIn,
  SubmitPostForReview,
  UpdatePost,
} from "@peal/domain";
import type { AdChangeKind, AdNetwork } from "@peal/shared/Ads";
import {
  AdAccountId,
  AdCampaignId,
  AdChangeProposalId,
  ConnectLinkId,
  MediaAssetId,
  PostId,
  PostTargetId,
  ReviewBatchId,
  SocialAccountId,
  UserId,
  WebhookEndpointId,
  WorkspaceId,
} from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { MediaType } from "@peal/shared/Platforms";
import type { XBillingMode } from "@peal/shared/Pricing";
import type { WorkspaceRole } from "@peal/shared/Roles";
import { TimeZone } from "@peal/shared/TimeZone";
import { LocalTime } from "@peal/shared/WallClock";
import type { SubscribableEventType } from "@peal/shared/WebhookEvents";
import { initialsOf } from "@peal/ui/app";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Schema from "effect/Schema";
import { dimensionsForMediaType, MONTH_ABBRS } from "../app/AppHelpers.ts";
import type {
  ConnectionHealth,
  PostStatus,
  SampleAdAccount,
  SampleAdCampaign,
  SampleChangeProposal,
  SampleConnection,
  SampleInvitation,
  SampleMediaAsset,
  SampleOrganicMetric,
  SamplePost,
  SampleTeamMember,
  SampleWorkspace,
} from "../state/WorkspaceData.ts";
import type { BrowserSessionState, RemoteResult } from "./PealBackendClient.ts";
import {
  apiUrl,
  BrowserApiHttpLayer,
  defaultApiHeaders,
  fetchEnterpriseState,
  fetchWorkspaceMediaRemote,
  getByoXAppRemote,
  isLiveBrowserSession,
} from "./PealBackendClient.ts";

let rpcIdCounter = 0;

const nextOpaqueId = (prefix: string): string => {
  rpcIdCounter += 1;
  const nowMs = Effect.runSync(Clock.currentTimeMillis);

  return `${prefix}_${String(nowMs)}_${String(rpcIdCounter)}`;
};

const generateClientWebhookSecret = (): string => {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

  return `whsec_${hex}`;
};

const makeBatchedRpcClientLayer = (url: string) =>
  PealApi.layerClient.pipe(
    Layer.provide(
      RpcClient.layerProtocolHttp({
        batch: { maxSize: 16, window: "2 millis" },
        url,
      }),
    ),
    Layer.provide(RpcSerialization.layerNdjson),
    Layer.provide(BrowserApiHttpLayer),
  );

type PealRpcClientService = Layer.Success<ReturnType<typeof makeBatchedRpcClientLayer>>;

let cachedRpcRuntime: {
  readonly runtime: ManagedRuntime.ManagedRuntime<PealRpcClientService, never>;
  readonly url: string;
} | null = null;

const getSharedRpcRuntime = (): ManagedRuntime.ManagedRuntime<PealRpcClientService, never> => {
  const url = apiUrl("/rpc");
  if (cachedRpcRuntime !== null && cachedRpcRuntime.url === url) {
    return cachedRpcRuntime.runtime;
  }

  if (cachedRpcRuntime !== null) {
    void cachedRpcRuntime.runtime.dispose();
  }

  const runtime = ManagedRuntime.make(makeBatchedRpcClientLayer(url));
  cachedRpcRuntime = { runtime, url };

  return runtime;
};

const RpcRejectionSchema = Schema.Struct({
  _tag: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
  reason: Schema.optional(Schema.String),
});

const formatRpcError = (parsed: Option.Option<typeof RpcRejectionSchema.Type>): string => {
  if (Option.isSome(parsed)) {
    if (parsed.value.reason !== undefined && parsed.value.reason.trim().length > 0) {
      return parsed.value.reason.trim();
    }

    if (parsed.value.message !== undefined && parsed.value.message.trim().length > 0) {
      return parsed.value.message.trim();
    }

    if (parsed.value._tag !== undefined && parsed.value._tag.trim().length > 0) {
      return parsed.value._tag.trim();
    }
  }

  return "Action was rejected by the server.";
};

const statusForRpcTag = (tag: string | undefined): number => {
  if (tag === undefined) {
    return 400;
  }

  if (tag === "NotSignedIn" || tag === "Unauthorized") {
    return 401;
  }

  if (tag === "Forbidden" || tag === "HumanSessionRequired") {
    return 403;
  }

  if (tag === "NotFound" || tag.endsWith("NotFound")) {
    return 404;
  }

  if (tag === "Conflict" || tag === "WorkspaceNotActive" || tag.endsWith("AlreadyExists")) {
    return 409;
  }

  if (tag.startsWith("RateLimit")) {
    return 429;
  }

  return 400;
};

const runRpc = <A, E>(
  effect: Effect.Effect<A, E, PealRpcClientService>,
): Promise<RemoteResult<A>> => {
  if (!isLiveBrowserSession()) {
    return Promise.resolve({
      error: "Offline non-browser environment",
      ok: false,
      status: 0,
    });
  }

  const program = effect.pipe(
    Effect.map((data) => ({ data, ok: true as const })),
    Effect.catch((err) => {
      const parsed = Schema.decodeUnknownOption(RpcRejectionSchema)(err);
      const tag = Option.isSome(parsed) ? parsed.value._tag?.trim() : undefined;

      return Effect.succeed({
        error: formatRpcError(parsed),
        ok: false as const,
        status: statusForRpcTag(tag),
      });
    }),
  );

  return getSharedRpcRuntime().runPromise(program);
};

const runWorkspaceRpc = <A, E>(
  workspaceId: string,
  operation: (
    client: Api.ClientOf<typeof PealApi>,
    wsId: WorkspaceId,
    headers: ReturnType<typeof defaultApiHeaders>,
  ) => Effect.Effect<A, E>,
): Promise<RemoteResult<A>> => {
  const headers = defaultApiHeaders(workspaceId);
  const wsId = WorkspaceId.make(workspaceId);

  return runRpc(
    Effect.gen(function* () {
      const client = yield* PealApi.Client;
      const result = yield* operation(client, wsId, headers);

      return result;
    }),
  );
};

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const DAY_TO_MON_ZERO: Readonly<Record<SamplePost["dayOfWeek"], number>> = {
  Fri: 4,
  Mon: 0,
  Sat: 5,
  Sun: 6,
  Thu: 3,
  Tue: 1,
  Wed: 2,
};

const formatDateTimeShort = (dt: DateTime.Utc | null): string => {
  if (dt === null) {
    return "Draft";
  }

  const parts = DateTime.toPartsUtc(dt);
  const weekday = WEEKDAY_NAMES[parts.weekDay] ?? "Mon";
  const month = MONTH_ABBRS[parts.month - 1] ?? "Jan";
  const hh = String(parts.hour).padStart(2, "0");
  const mm = String(parts.minute).padStart(2, "0");

  return `${weekday}, ${month} ${String(parts.day)} · ${hh}:${mm}`;
};

const dayOfWeekFromDateTime = (dt: DateTime.Utc | null): SamplePost["dayOfWeek"] => {
  if (dt === null) {
    return "Mon";
  }

  const parts = DateTime.toPartsUtc(dt);

  return WEEKDAY_NAMES[parts.weekDay] ?? "Mon";
};

const normalizePostStatus = (raw: string): PostStatus => {
  if (
    raw === "draft" ||
    raw === "inReview" ||
    raw === "scheduled" ||
    raw === "published" ||
    raw === "failed"
  ) {
    return raw;
  }

  if (raw === "approved" || raw === "publishing") {
    return "scheduled";
  }

  if (raw === "partialFailure" || raw === "unconfirmed") {
    return "failed";
  }

  return "draft";
};

const mapConnectionHealth = (status: string): ConnectionHealth => {
  if (status === "expiringSoon") {
    return "expiringSoon";
  }

  if (status === "needsReconnect" || status === "disconnected") {
    return "reconnectRequired";
  }

  return "connected";
};

interface ParsedHourMinute {
  readonly hour: number;
  readonly minute: number;
}

const parseHourMinuteFromLabel = (label: string): ParsedHourMinute => {
  const match = /(\d{1,2}):(\d{2})/u.exec(label);
  if (match === null) {
    return { hour: 10, minute: 0 };
  }

  const hour = Math.min(23, Math.max(0, Number(match[1])));
  const minute = Math.min(59, Math.max(0, Number(match[2])));

  return { hour, minute };
};

const computeFutureUtcForDayOfWeek = (
  dayOfWeek: SamplePost["dayOfWeek"],
  scheduledAtLabel: string,
): DateTime.Utc => {
  const nowMs = Effect.runSync(Clock.currentTimeMillis);
  const nowParts = DateTime.toPartsUtc(DateTime.makeUnsafe(nowMs));
  const currentMonZero = (nowParts.weekDay + 6) % 7;
  const targetMonZero = DAY_TO_MON_ZERO[dayOfWeek];
  let dayDelta = (targetMonZero - currentMonZero + 7) % 7;
  const { hour, minute } = parseHourMinuteFromLabel(scheduledAtLabel);
  if (
    dayDelta === 0 &&
    (hour < nowParts.hour || (hour === nowParts.hour && minute <= nowParts.minute))
  ) {
    dayDelta = 7;
  }

  const targetDayMs = nowMs + dayDelta * 24 * 60 * 60 * 1000;
  const targetParts = DateTime.toPartsUtc(DateTime.makeUnsafe(targetDayMs));

  return DateTime.makeUnsafe({
    day: targetParts.day,
    hours: hour,
    minutes: minute,
    month: targetParts.month,
    seconds: 0,
    year: targetParts.year,
  });
};

type DomainPostSummaryEntry = {
  readonly parts?: ReadonlyArray<{
    readonly mediaIds: readonly string[];
    readonly text: string;
  }>;
  readonly previewText: string;
  readonly scheduledAt: DateTime.Utc | null;
  readonly status: string;
  readonly targets?: ReadonlyArray<{
    readonly options?: {
      readonly deliveryMode?: string;
      readonly format?: string;
      readonly platform: string;
    };
    readonly overrideParts?: ReadonlyArray<{ readonly text: string }>;
    readonly platform: SamplePost["platforms"][number];
  }>;
};

type DomainPostsViewRecord = Readonly<Record<string, DomainPostSummaryEntry>>;

const resolveInstagramFormat = (
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  existing: SamplePost | undefined,
): SamplePost["instagramFormat"] => {
  const igTarget = targets.find((target) => target.platform === "instagram");
  if (igTarget?.options?.platform === "instagram") {
    if (igTarget.options.format === "story") {
      return "story";
    }
    if (existing?.instagramFormat !== "reel") {
      return "feed";
    }
  }
  return existing?.instagramFormat ?? "feed";
};

const resolveTiktokDeliveryMode = (
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  existing: SamplePost | undefined,
): SamplePost["tiktokMode"] => {
  const tiktokTarget = targets.find((target) => target.platform === "tiktok");
  if (
    tiktokTarget?.options?.platform === "tiktok" &&
    tiktokTarget.options.deliveryMode === "draftInbox"
  ) {
    return "draftInbox";
  }
  return existing?.tiktokMode ?? "directPost";
};

const resolveXOverrides = (
  targets: NonNullable<DomainPostSummaryEntry["targets"]>,
  existing: SamplePost | undefined,
) => {
  const xTarget = targets.find((target) => target.platform === "x");
  const xOverrideText = xTarget?.overrideParts?.[0]?.text ?? existing?.xOverrideText ?? "";
  const xThreadFollowUpOverride =
    xTarget?.overrideParts?.[1]?.text ?? existing?.xThreadFollowUpOverride;
  return { xOverrideText, xThreadFollowUpOverride };
};

const resolvePostCopy = (summary: DomainPostSummaryEntry, existing: SamplePost | undefined) => {
  const parts = summary.parts ?? [];
  const firstPart = parts[0];
  const followPart = parts[1];
  const text = firstPart?.text ?? summary.previewText;
  const derivedTitle =
    existing?.title ?? (text.split("\n")[0]?.slice(0, 64).trim() || "Untitled post");
  const mediaIds = firstPart !== undefined ? [...firstPart.mediaIds] : (existing?.mediaIds ?? []);
  const threadFollowUp = followPart?.text ?? existing?.threadFollowUp ?? "";
  return { derivedTitle, mediaIds, text, threadFollowUp };
};

const resolvePostSchedule = (
  summary: DomainPostSummaryEntry,
  existing: SamplePost | undefined,
  idx: number,
) => ({
  dayOfWeek:
    summary.scheduledAt !== null
      ? dayOfWeekFromDateTime(summary.scheduledAt)
      : (existing?.dayOfWeek ?? "Mon"),
  scheduledAtLabel:
    summary.scheduledAt !== null
      ? formatDateTimeShort(summary.scheduledAt)
      : (existing?.scheduledAtLabel ?? "Draft"),
  sortOrder: existing?.sortOrder ?? idx + 1,
});

const mapDomainPostEntry = (
  id: string,
  summary: DomainPostSummaryEntry,
  idx: number,
  existing: SamplePost | undefined,
): SamplePost => {
  const targets = summary.targets ?? [];
  const platforms = Array.from(new Set(targets.map((target) => target.platform)));
  const copy = resolvePostCopy(summary, existing);
  const schedule = resolvePostSchedule(summary, existing, idx);
  const xOverrides = resolveXOverrides(targets, existing);

  return {
    dayOfWeek: schedule.dayOfWeek,
    draftPreservedOnFailure: existing?.draftPreservedOnFailure ?? true,
    failureReason: existing?.failureReason ?? null,
    firstComment: existing?.firstComment ?? "",
    id,
    instagramFormat: resolveInstagramFormat(targets, existing),
    linkedAdCampaignId: existing?.linkedAdCampaignId ?? null,
    liveVerified: existing?.liveVerified ?? summary.status === "published",
    liveVerifiedNote: existing?.liveVerifiedNote ?? null,
    mediaIds: copy.mediaIds,
    platforms: platforms.length > 0 ? platforms : (existing?.platforms ?? []),
    scheduledAtLabel: schedule.scheduledAtLabel,
    sortOrder: schedule.sortOrder,
    status: normalizePostStatus(summary.status),
    text: copy.text,
    threadFollowUp: copy.threadFollowUp,
    tiktokMode: resolveTiktokDeliveryMode(targets, existing),
    title: copy.derivedTitle,
    xOverrideText: xOverrides.xOverrideText,
    ...(xOverrides.xThreadFollowUpOverride !== undefined
      ? { xThreadFollowUpOverride: xOverrides.xThreadFollowUpOverride }
      : {}),
  };
};

export const mapDomainPostsViewToSamplePosts = (
  postsById: DomainPostsViewRecord,
  existingPosts: readonly SamplePost[] = [],
): SamplePost[] => {
  const existingPostsById = new Map(existingPosts.map((post) => [post.id, post]));

  return Object.entries(postsById)
    .filter(([, summary]) => summary.status !== "cancelled")
    .map(([id, summary], idx) => mapDomainPostEntry(id, summary, idx, existingPostsById.get(id)));
};

export const hydrateLiveWorkspace = async (
  workspaceId: string,
  baseWorkspace: SampleWorkspace,
  sessionUser: BrowserSessionState["user"],
): Promise<SampleWorkspace> => {
  if (!isLiveBrowserSession() || workspaceId.length === 0) {
    return baseWorkspace;
  }

  const headers = defaultApiHeaders(workspaceId);
  const wsId = WorkspaceId.make(workspaceId);
  const nowMs = Effect.runSync(Clock.currentTimeMillis);

  const viewsProgram = Effect.gen(function* () {
    const client = yield* PealApi.Client;
    const [
      membersView,
      keysView,
      connectionsView,
      postsView,
      reviewsView,
      adsView,
      analyticsView,
      entitlementsView,
    ] = yield* Effect.all(
      [
        client.WorkspaceMembers.get(wsId, { headers }).pipe(Effect.orElseSucceed(() => null)),
        client.WorkspaceKeys.get(wsId, { headers }).pipe(Effect.orElseSucceed(() => null)),
        client.WorkspaceConnections.get(wsId, { headers }).pipe(Effect.orElseSucceed(() => null)),
        client.WorkspacePosts.get(wsId, { headers }).pipe(Effect.orElseSucceed(() => null)),
        client.WorkspaceReviews.get(wsId, { headers }).pipe(Effect.orElseSucceed(() => null)),
        client.WorkspaceAds.get(wsId, { headers }).pipe(Effect.orElseSucceed(() => null)),
        client.WorkspaceAnalytics.get(wsId, { headers }).pipe(Effect.orElseSucceed(() => null)),
        client.WorkspaceEntitlements.get(wsId, { headers }).pipe(Effect.orElseSucceed(() => null)),
      ],
      { concurrency: 8 },
    );

    return {
      adsView,
      analyticsView,
      connectionsView,
      entitlementsView,
      keysView,
      membersView,
      postsView,
      reviewsView,
    };
  });

  const [views, enterpriseState, byoXApp, remoteMedia] = await Promise.all([
    getSharedRpcRuntime()
      .runPromise(viewsProgram)
      .catch(() => ({
        adsView: null,
        analyticsView: null,
        connectionsView: null,
        entitlementsView: null,
        keysView: null,
        membersView: null,
        postsView: null,
        reviewsView: null,
      })),
    fetchEnterpriseState(workspaceId),
    getByoXAppRemote(workspaceId),
    fetchWorkspaceMediaRemote(workspaceId),
  ]);

  let next = { ...baseWorkspace };

  if (views.membersView !== null) {
    const existingById = new Map(baseWorkspace.members.map((item) => [item.id, item]));
    const members: SampleTeamMember[] = Object.entries(views.membersView.members).map(
      ([userId, role]) => {
        const existing = existingById.get(userId);
        const isCurrentUser = sessionUser !== null && sessionUser.id === userId;

        return {
          email: isCurrentUser ? sessionUser.email : (existing?.email ?? `${userId}@member.local`),
          id: userId,
          mfaEnabled: isCurrentUser
            ? sessionUser.twoFactorEnabled
            : (existing?.mfaEnabled ?? false),
          name: isCurrentUser ? sessionUser.name : (existing?.name ?? userId),
          role,
        };
      },
    );

    const invitations: SampleInvitation[] = Object.entries(views.membersView.invitations).map(
      ([inviteId, inv]) => ({
        email: inv.email,
        id: inviteId,
        role: inv.role,
        sentAt: "Pending",
      }),
    );

    const hydratedName = views.membersView.name ?? next.name;
    const hydratedInitials = initialsOf(hydratedName) || next.logoInitials;

    next = {
      ...next,
      invitations,
      logoInitials: hydratedInitials,
      members,
      name: hydratedName,
      slug: views.membersView.slug ?? next.slug,
      timezone: views.membersView.timeZone ?? next.timezone,
    };
  }

  if (views.connectionsView !== null) {
    const connections: SampleConnection[] = Object.entries(views.connectionsView.connections).map(
      ([id, conn]) => {
        const expiresInDays =
          conn.tokenExpiresAt !== null
            ? Math.max(
                0,
                Math.round((DateTime.toEpochMillis(conn.tokenExpiresAt) - nowMs) / 86_400_000),
              )
            : null;

        return {
          expiresInDays,
          handle: conn.handle,
          health: mapConnectionHealth(conn.status),
          id,
          ...(conn.loginKind !== undefined ? { loginKind: conn.loginKind } : {}),
          name: conn.displayName,
          platform: conn.platform,
          xAnalyticsOptIn: conn.xAnalyticsOptIn,
        };
      },
    );

    const connectLinks = Object.entries(views.connectionsView.connectLinks).map(([id, link]) => ({
      expiresAtLabel: formatDateTimeShort(link.expiresAt),
      id,
      label: link.label,
      maxUses: link.maxUses,
      uses: link.uses,
    }));

    next = {
      ...next,
      connectLinks,
      connections,
    };
  }

  if (views.reviewsView !== null) {
    const reviewBatches = Object.entries(views.reviewsView.batches).map(([id, batch]) => ({
      decidedCount: batch.decidedCount,
      expiresAtLabel: formatDateTimeShort(batch.expiresAt),
      id,
      postCount: batch.postCount,
      status: batch.status,
      title: batch.title,
    }));

    next = {
      ...next,
      reviewBatches,
    };
  }

  if (views.keysView !== null && next.apiKeys.length === 0) {
    const domainKeys = Object.entries(views.keysView.apiKeys).map(([id, key]) => ({
      createdAt: "Synced",
      id,
      lastUsedAt: "Active",
      name: key.label,
      prefix: key.prefix,
      scopes: [...key.scopes],
    }));

    if (domainKeys.length > 0) {
      next = {
        ...next,
        apiKeys: domainKeys,
      };
    }
  }

  if (views.postsView !== null) {
    next = {
      ...next,
      posts: mapDomainPostsViewToSamplePosts(views.postsView.posts, baseWorkspace.posts),
    };
  }

  if (views.adsView !== null) {
    const adAccounts: SampleAdAccount[] = Object.entries(views.adsView.accounts)
      .filter(([, account]) => account.status !== "disconnected")
      .map(([id, account]) => ({
        currency: "USD" as const,
        currentMonthSpendCents: account.currentMonthSpendCents,
        dailyBudgetCapCents: account.ceiling.dailyBudgetCapCents,
        id,
        monthlySpendCeilingCents: account.ceiling.monthlySpendCeilingCents,
        name: account.displayName,
        network: account.network,
        status: account.status,
      }));

    const existingPropsById = new Map(baseWorkspace.changeProposals.map((prop) => [prop.id, prop]));
    const changeProposals: SampleChangeProposal[] = Object.entries(views.adsView.proposals).map(
      ([id, prop]) => {
        const existing = existingPropsById.get(id);

        return {
          adAccountId: prop.adAccountId,
          campaignId: existing?.campaignId ?? null,
          currentValue: prop.currentValue,
          estimatedDailySpendDeltaCents: prop.estimatedDailySpendDeltaCents ?? 0,
          field: prop.field,
          id,
          kind: prop.kind,
          linkedPostId: existing?.linkedPostId ?? null,
          network: prop.network,
          proposedByKind: existing?.proposedByKind ?? "member",
          proposedByLabel: existing?.proposedByLabel ?? sessionUser?.name ?? "Workspace member",
          proposedDailyBudgetCents: prop.proposedDailyBudgetCents ?? 0,
          proposedValue: prop.proposedValue,
          rationale: prop.rationale,
          status: prop.status,
          targetRef: prop.targetRef ?? id,
          verificationNote: prop.liveVerifiedValue ?? existing?.verificationNote ?? null,
        };
      },
    );

    next = {
      ...next,
      adAccounts,
      changeProposals,
    };
  }

  if (views.analyticsView !== null) {
    const postTitleById = new Map(next.posts.map((post) => [post.id, post.title]));
    const organicMetrics: SampleOrganicMetric[] = Object.entries(
      views.analyticsView.organicPosts,
    ).map(([id, row]) => {
      const lookupId = row.postId ?? id;

      return {
        clicks: row.views,
        comments: row.comments,
        impressions: row.impressions,
        likes: row.likes,
        origin: row.source,
        platform: row.platform,
        postId: lookupId,
        postTitle: postTitleById.get(lookupId) ?? lookupId,
        publishedDate: "Synced",
        shares: row.shares,
      };
    });

    const adCampaigns: SampleAdCampaign[] = Object.values(views.analyticsView.paidCampaigns).map(
      (row) => ({
        adAccountId: row.adAccountId,
        attributionWindow: row.attributionWindow,
        clicks: row.clicks,
        conversionAction: row.conversionAction,
        conversions: row.conversions,
        dailyBudgetCents: row.spendCents,
        id: row.campaignId,
        impressions: row.impressions,
        linkedPostId: row.linkedPostId,
        name: row.campaignId,
        network: row.network,
        spendCents: row.spendCents,
        status: "active",
      }),
    );

    next = {
      ...next,
      ...(adCampaigns.length > 0 ? { adCampaigns } : {}),
      organicMetrics,
    };
  }

  if (views.entitlementsView !== null) {
    next = {
      ...next,
      billingCancelled: views.entitlementsView.cancelAtPeriodEnd,
      byoXAppConfigured: views.entitlementsView.byoXAppConfigured ?? next.byoXAppConfigured,
      cardOnFile: views.entitlementsView.hasPaymentMethod
        ? (next.cardOnFile ?? "Card on file")
        : null,
      planTier: views.entitlementsView.billingEnabled ? views.entitlementsView.tier : "selfHosted",
      xBillingMode: views.entitlementsView.xBillingMode,
      xMonthlyCapCents: views.entitlementsView.xMonthlyCapCents,
      xPostsUsedThisMonth: views.entitlementsView.xStandardPostsUsed,
    };
  }

  if (byoXApp !== null) {
    next = {
      ...next,
      byoXAppClientId: byoXApp.clientId ?? null,
      byoXAppConfigured: byoXApp.configured,
    };
  }

  if (enterpriseState !== null) {
    const remoteApiKeys = enterpriseState.apiKeys;

    next = {
      ...next,
      apiKeys:
        remoteApiKeys !== undefined
          ? remoteApiKeys.map((key) => ({
              createdAt: key.createdAtIso,
              id: key.id,
              lastUsedAt: key.lastUsedAtIso ?? "Never",
              name: key.name,
              prefix: key.prefix,
              scopes: [...key.scopes],
            }))
          : next.apiKeys,
      auditLogs: enterpriseState.auditLogs.map((item) => ({
        action: item.action,
        actor: item.actorLabel,
        actorKind: item.actorKind,
        category: item.category,
        id: item.id,
        ip: item.ipAddress,
        target: item.targetId,
        timestamp: item.createdAtIso,
      })),
      developerLogs: enterpriseState.developerLogs.map((log) => ({
        endpoint: log.endpoint,
        id: log.id,
        kind: log.kind,
        latencyMs: log.latencyMs,
        method: log.method,
        requestSummary: log.requestSummary,
        responseSummary: log.responseSummary,
        statusCode: log.statusCode,
        timestamp: log.createdAtIso,
      })),
      oauthApps: enterpriseState.oauthApps.map((app) => ({
        clientId: app.clientId,
        createdAt: app.createdAtIso,
        id: app.id,
        name: app.name,
        redirectUri: app.redirectUri,
        scopes: [...app.scopes],
        status: app.status,
      })),
      samlSso: {
        acsUrl: enterpriseState.saml.acsUrl || next.samlSso.acsUrl,
        certificate: enterpriseState.saml.certificate ?? "",
        domain: enterpriseState.saml.domain,
        domainVerified: enterpriseState.saml.domainVerified,
        enabled: enterpriseState.saml.enabled,
        entityId: enterpriseState.saml.entityId || next.samlSso.entityId,
        entryPoint: enterpriseState.saml.entryPoint ?? "",
        issuer: enterpriseState.saml.issuer ?? "",
        metadataUrl: enterpriseState.saml.metadataUrl,
        verificationToken: enterpriseState.saml.verificationToken ?? "",
      },
      scim: {
        enabled: enterpriseState.scim.enabled,
        endpointUrl: enterpriseState.scim.endpointUrl || next.scim.endpointUrl,
        lastSyncAt: enterpriseState.scim.lastSyncedAt || next.scim.lastSyncAt,
        syncedGroups: enterpriseState.scim.syncedMembersCount,
        tokenPrefix: enterpriseState.scim.tokenPrefix,
      },
    };
  }

  if (remoteMedia !== null) {
    const mediaAssets: SampleMediaAsset[] = remoteMedia.map((item) => {
      const parsedType = Schema.decodeUnknownOption(MediaType)(item.contentType);
      const contentType: MediaType = Option.isSome(parsedType) ? parsedType.value : "image/jpeg";
      const resolvedUrl = item.publicUrl.startsWith("/") ? apiUrl(item.publicUrl) : item.publicUrl;

      return {
        altText: item.fileName,
        byteSize: item.byteSize,
        contentType,
        dimensions: dimensionsForMediaType(contentType),
        durationLabel: null,
        filename: item.fileName,
        id: item.id,
        publicUrl: resolvedUrl,
        zeroRecompression: true,
      };
    });

    next = {
      ...next,
      mediaAssets,
      mediaSynced: true,
    };
  }

  return next;
};

/**
 * Lightweight secondary-workspace hydration for workspace switcher display (name/slug/timezone)
 * without fetching full posts, analytics, ads, and enterprise logs until the user switches into it.
 */
export const hydrateLiveWorkspaceSummary = async (
  workspaceId: string,
  baseWorkspace: SampleWorkspace,
): Promise<SampleWorkspace> => {
  if (!isLiveBrowserSession() || workspaceId.length === 0) {
    return baseWorkspace;
  }

  const headers = defaultApiHeaders(workspaceId);
  const wsId = WorkspaceId.make(workspaceId);
  const membersView = await getSharedRpcRuntime()
    .runPromise(
      Effect.gen(function* () {
        const client = yield* PealApi.Client;

        return yield* client.WorkspaceMembers.get(wsId, { headers }).pipe(
          Effect.orElseSucceed(() => null),
        );
      }),
    )
    .catch(() => null);

  if (membersView === null) {
    return baseWorkspace;
  }

  const hydratedName = membersView.name ?? baseWorkspace.name;
  const hydratedInitials = initialsOf(hydratedName) || baseWorkspace.logoInitials;

  return {
    ...baseWorkspace,
    logoInitials: hydratedInitials,
    name: hydratedName,
    slug: membersView.slug ?? baseWorkspace.slug,
    timezone: membersView.timeZone ?? baseWorkspace.timezone,
  };
};

const buildPostPartsAndTargets = (input: {
  readonly connections: readonly SampleConnection[];
  readonly instagramFormat: "feed" | "reel" | "story";
  readonly mediaIds: readonly string[];
  readonly platforms: readonly SocialPlatform[];
  readonly text: string;
  readonly threadFollowUp: string;
  readonly tiktokMode: "directPost" | "draftInbox";
  readonly xOverrideText: string;
  readonly xThreadFollowUpOverride: string | null;
}) => {
  const safeMediaIds = input.mediaIds.map((id) => MediaAssetId.make(id));
  const parts = [
    {
      mediaIds: safeMediaIds,
      text: input.text,
    },
    ...(input.threadFollowUp.trim().length > 0
      ? [
          {
            mediaIds: [] as MediaAssetId[],
            text: input.threadFollowUp.trim(),
          },
        ]
      : []),
  ];

  const targets = input.platforms.flatMap((platform, idx) => {
    const connection = input.connections.find((item) => item.platform === platform);
    if (connection === undefined) {
      return [];
    }

    const xMainText = input.xOverrideText.trim().length > 0 ? input.xOverrideText : input.text;
    const xFollowUp =
      input.xThreadFollowUpOverride !== null ? input.xThreadFollowUpOverride : input.threadFollowUp;
    const hasXOverride =
      platform === "x" &&
      (input.xOverrideText.trim().length > 0 || input.xThreadFollowUpOverride !== null);

    const overrideParts = hasXOverride
      ? [
          {
            mediaIds: safeMediaIds,
            text: xMainText,
          },
          ...(xFollowUp.trim().length > 0
            ? [
                {
                  mediaIds: [] as MediaAssetId[],
                  text: xFollowUp.trim(),
                },
              ]
            : []),
        ]
      : undefined;

    let options:
      | { readonly format?: "feed" | "story"; readonly platform: "instagram" }
      | { readonly deliveryMode?: "directPost" | "draftInbox"; readonly platform: "tiktok" }
      | undefined;

    if (platform === "instagram") {
      options = {
        format: input.instagramFormat === "story" ? "story" : "feed",
        platform: "instagram",
      };
    } else if (platform === "tiktok") {
      options = {
        deliveryMode: input.tiktokMode,
        platform: "tiktok",
      };
    }

    return [
      {
        ...(options !== undefined ? { options } : {}),
        ...(overrideParts !== undefined ? { overrideParts } : {}),
        platform,
        socialAccountId: SocialAccountId.make(connection.id),
        targetId: PostTargetId.make(`tgt_${platform}_${String(idx + 1)}`),
      },
    ];
  });

  return { parts, targets };
};

export const savePostRpc = (input: {
  readonly connections: readonly SampleConnection[];
  readonly dayOfWeek: SamplePost["dayOfWeek"];
  readonly editingPostId: string | null;
  readonly instagramFormat: "feed" | "reel" | "story";
  readonly mediaIds: readonly string[];
  readonly mode: "draft" | "review" | "schedule";
  readonly platforms: readonly SocialPlatform[];
  readonly scheduledAtLabel: string;
  readonly text: string;
  readonly threadFollowUp: string;
  readonly tiktokMode: "directPost" | "draftInbox";
  readonly timeZone: string;
  readonly workspaceId: string;
  readonly xOverrideText: string;
  readonly xThreadFollowUpOverride: string | null;
}): Promise<RemoteResult<{ readonly postId: string }>> => {
  const { parts, targets } = buildPostPartsAndTargets(input);
  if (targets.length === 0) {
    return Promise.resolve({
      error: "Connect at least one selected platform before saving or scheduling a post.",
      ok: false,
      status: 400,
    });
  }

  const postId = PostId.make(input.editingPostId ?? nextOpaqueId("post"));
  const resolvedTz = TimeZone.make(input.timeZone || "UTC");

  return runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.gen(function* () {
      if (input.editingPostId === null) {
        yield* client.CreatePost(
          new CreatePost({
            idempotencyKey: `idem_${postId}`,
            parts,
            postId,
            targets,
            workspaceId: wsId,
          }),
          { headers },
        );
      } else {
        yield* client.UpdatePost(
          new UpdatePost({
            parts,
            postId,
            targets,
            workspaceId: wsId,
          }),
          { headers },
        );
      }

      if (input.mode === "review") {
        yield* client.SubmitPostForReview(
          new SubmitPostForReview({
            postId,
            workspaceId: wsId,
          }),
          { headers },
        );
      } else if (input.mode === "schedule") {
        yield* client.SchedulePost(
          new SchedulePost({
            postId,
            scheduledAt: computeFutureUtcForDayOfWeek(input.dayOfWeek, input.scheduledAtLabel),
            timeZone: resolvedTz,
            workspaceId: wsId,
          }),
          { headers },
        );
      }

      return { postId: String(postId) };
    }),
  );
};

export const cancelPostRpc = (workspaceId: string, postId: string): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.CancelPost(
        new CancelPost({
          postId: PostId.make(postId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const disconnectSocialAccountRpc = (
  workspaceId: string,
  socialAccountId: string,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.DisconnectSocialAccount(
        new DisconnectSocialAccount({
          socialAccountId: SocialAccountId.make(socialAccountId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const setXAnalyticsOptInRpc = (
  workspaceId: string,
  socialAccountId: string,
  enabled: boolean,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.SetXAnalyticsOptIn(
        new SetXAnalyticsOptIn({
          enabled,
          socialAccountId: SocialAccountId.make(socialAccountId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const proposeAdChangeRpc = (input: {
  readonly adAccountId: string;
  readonly campaignId: string | null;
  readonly currentValue: string;
  readonly estimatedDailySpendDeltaCents: number;
  readonly field: string;
  readonly kind: AdChangeKind;
  readonly linkedPostId: string | null;
  readonly network: AdNetwork;
  readonly proposedDailyBudgetCents: number;
  readonly proposedValue: string;
  readonly rationale: string;
  readonly targetRef: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<{ readonly proposalId: string }>> => {
  const proposalId = AdChangeProposalId.make(nextOpaqueId("prop"));

  return runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.as(
      client.ProposeAdChange(
        new ProposeAdChange({
          adAccountId: AdAccountId.make(input.adAccountId),
          campaignId: input.campaignId !== null ? AdCampaignId.make(input.campaignId) : null,
          currentValue: input.currentValue,
          estimatedDailySpendDeltaCents: Math.trunc(input.estimatedDailySpendDeltaCents),
          field: input.field,
          kind: input.kind,
          linkedPostId: input.linkedPostId !== null ? PostId.make(input.linkedPostId) : null,
          network: input.network,
          proposalId,
          proposedDailyBudgetCents: Math.max(0, Math.trunc(input.proposedDailyBudgetCents)),
          proposedValue: input.proposedValue,
          rationale: input.rationale,
          targetRef: input.targetRef,
          workspaceId: wsId,
        }),
        { headers },
      ),
      { proposalId: String(proposalId) },
    ),
  );
};

export const approveAdChangeRpc = (input: {
  readonly adAccountId: string;
  readonly proposalId: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.ApproveAdChange(
        new ApproveAdChange({
          adAccountId: AdAccountId.make(input.adAccountId),
          proposalId: AdChangeProposalId.make(input.proposalId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const rejectAdChangeRpc = (input: {
  readonly proposalId: string;
  readonly reason: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.RejectAdChange(
        new RejectAdChange({
          proposalId: AdChangeProposalId.make(input.proposalId),
          reason: input.reason,
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const rollbackAdChangeRpc = (input: {
  readonly proposalId: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.RollbackAdChange(
        new RollbackAdChange({
          proposalId: AdChangeProposalId.make(input.proposalId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const configureAdAccountWritesRpc = (input: {
  readonly adAccountId: string;
  readonly dailyBudgetCapCents: number;
  readonly enableWrites: boolean;
  readonly monthlySpendCeilingCents: number;
  readonly workspaceId: string;
}): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.ConfigureAdAccountWrites(
        new ConfigureAdAccountWrites({
          adAccountId: AdAccountId.make(input.adAccountId),
          dailyBudgetCapCents: Math.max(0, Math.trunc(input.dailyBudgetCapCents)),
          enableWrites: input.enableWrites,
          monthlySpendCeilingCents: Math.max(0, Math.trunc(input.monthlySpendCeilingCents)),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const disconnectAdAccountRpc = (
  workspaceId: string,
  adAccountId: string,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.DisconnectAdAccount(
        new DisconnectAdAccount({
          adAccountId: AdAccountId.make(adAccountId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const cancelSubscriptionRpc = (
  workspaceId: string,
  cancelImmediately: boolean,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.CancelSubscription(
        new CancelSubscription({
          cancelImmediately,
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const removePaymentMethodRpc = (workspaceId: string): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.RemovePaymentMethod(
        new RemovePaymentMethod({
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const configureXGuardrailRpc = (
  workspaceId: string,
  mode: XBillingMode,
  monthlyCapCents: number,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.ConfigureXGuardrail(
        new ConfigureXGuardrail({
          mode,
          monthlyCapCents: Math.max(0, Math.trunc(monthlyCapCents)),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const renameWorkspaceRpc = (
  workspaceId: string,
  name: string,
  timeZone: string,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.RenameWorkspace(
        new RenameWorkspace({
          name: name.trim(),
          timeZone: TimeZone.make(timeZone || "UTC"),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const inviteMemberRpc = (input: {
  readonly email: string;
  readonly role: WorkspaceRole;
  readonly workspaceId: string;
}): Promise<RemoteResult<{ readonly invitationId: string }>> => {
  const invitationId = InvitationId.make(nextOpaqueId("inv"));

  return runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.as(
      client.InviteMember(
        new InviteMember({
          email: input.email.trim(),
          invitationId,
          role: input.role,
          workspaceId: wsId,
        }),
        { headers },
      ),
      { invitationId: String(invitationId) },
    ),
  );
};

export const acceptInvitationRpc = (input: {
  readonly email: string;
  readonly invitationId: string;
  readonly userId: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.AcceptInvitation(
        new AcceptInvitation({
          email: input.email.trim(),
          invitationId: InvitationId.make(input.invitationId),
          userId: UserId.make(input.userId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const revokeInvitationRpc = (
  workspaceId: string,
  invitationId: string,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.RevokeInvitation(
        new RevokeInvitation({
          invitationId: InvitationId.make(invitationId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const changeMemberRoleRpc = (
  workspaceId: string,
  userId: string,
  role: WorkspaceRole,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.ChangeMemberRole(
        new ChangeMemberRole({
          role,
          userId: UserId.make(userId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const removeMemberRpc = (workspaceId: string, userId: string): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.RemoveMember(
        new RemoveMember({
          userId: UserId.make(userId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const eraseWorkspaceRpc = (workspaceId: string): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.EraseWorkspace(
        new EraseWorkspace({
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const registerWebhookEndpointRpc = (input: {
  readonly events: readonly SubscribableEventType[];
  readonly url: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<{ readonly endpointId: string; readonly secret: string }>> => {
  const endpointId = WebhookEndpointId.make(nextOpaqueId("wh"));
  const secret = generateClientWebhookSecret();

  return runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.as(
      client.RegisterWebhookEndpoint(
        new RegisterWebhookEndpoint({
          endpointId,
          events: [...input.events],
          secret: Redacted.make(secret),
          url: input.url.trim(),
          workspaceId: wsId,
        }),
        { headers },
      ),
      { endpointId: String(endpointId), secret },
    ),
  );
};

export const revokeWebhookEndpointRpc = (
  workspaceId: string,
  endpointId: string,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.RevokeWebhookEndpoint(
        new RevokeWebhookEndpoint({
          endpointId: WebhookEndpointId.make(endpointId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const rotateWebhookEndpointRpc = (input: {
  readonly events: readonly SubscribableEventType[];
  readonly oldEndpointId: string;
  readonly url: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<{ readonly endpointId: string; readonly secret: string }>> => {
  const nextEndpointId = WebhookEndpointId.make(nextOpaqueId("wh"));
  const nextSecret = generateClientWebhookSecret();

  return runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.gen(function* () {
      yield* client.RegisterWebhookEndpoint(
        new RegisterWebhookEndpoint({
          endpointId: nextEndpointId,
          events: [...input.events],
          secret: Redacted.make(nextSecret),
          url: input.url,
          workspaceId: wsId,
        }),
        { headers },
      );
      yield* client
        .RevokeWebhookEndpoint(
          new RevokeWebhookEndpoint({
            endpointId: WebhookEndpointId.make(input.oldEndpointId),
            workspaceId: wsId,
          }),
          { headers },
        )
        .pipe(Effect.ignore);

      return { endpointId: nextEndpointId, secret: nextSecret };
    }),
  );
};

const normalizeMediaType = (mimeType: string): MediaType => {
  const decoded = Schema.decodeUnknownOption(MediaType)(mimeType);

  return Option.isSome(decoded) ? decoded.value : "image/png";
};

export const recordUploadedMediaRpc = (input: {
  readonly byteSize: number;
  readonly contentType: string;
  readonly durationMs: number | null;
  readonly fileName: string;
  readonly height: number | null;
  readonly mediaId: string;
  readonly storageKey: string;
  readonly width: number | null;
  readonly workspaceId: string;
}): Promise<RemoteResult<void>> => {
  const mediaId = MediaAssetId.make(input.mediaId);
  const safeBytes = Math.max(0, Math.trunc(input.byteSize));

  return runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.gen(function* () {
      yield* client.ReserveMediaUpload(
        new ReserveMediaUpload({
          byteSize: safeBytes,
          contentType: normalizeMediaType(input.contentType),
          fileName: input.fileName,
          mediaId,
          storageKey: input.storageKey,
          workspaceId: wsId,
        }),
        { headers },
      );
      yield* client.MarkMediaReady(
        new MarkMediaReady({
          byteSize: safeBytes,
          durationMs: input.durationMs !== null ? Math.max(0, Math.trunc(input.durationMs)) : null,
          height: input.height !== null ? Math.max(0, Math.trunc(input.height)) : null,
          mediaId,
          sha256: `upload_${input.mediaId}_${String(safeBytes)}`,
          width: input.width !== null ? Math.max(0, Math.trunc(input.width)) : null,
          workspaceId: wsId,
        }),
        { headers },
      );

      return undefined;
    }),
  );
};

export const deleteMediaAssetRpc = (
  workspaceId: string,
  mediaId: string,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.DeleteMediaAsset(
        new DeleteMediaAsset({
          mediaId: MediaAssetId.make(mediaId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const reviewPostRpc = (input: {
  readonly comment: string | null;
  readonly decision: "approved" | "changesRequested";
  readonly postId: string;
  readonly reviewerName: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.ReviewPost(
        new ReviewPost({
          comment: input.comment,
          decision: input.decision,
          postId: PostId.make(input.postId),
          reviewerName: input.reviewerName.trim() || "Workspace Reviewer",
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const configureQueueSlotsRpc = (input: {
  readonly slots: readonly { readonly dayOfWeek: number; readonly time: string }[];
  readonly timeZone: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(input.workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.ConfigureQueueSlots(
        new ConfigureQueueSlots({
          slots: input.slots.map((slot) => ({
            dayOfWeek: Math.min(6, Math.max(0, Math.trunc(slot.dayOfWeek))),
            time: LocalTime.make(parseHourMinuteFromLabel(slot.time)),
          })),
          timeZone: TimeZone.make(input.timeZone || "UTC"),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const revokeConnectLinkRpc = (
  workspaceId: string,
  connectLinkId: string,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.RevokeConnectLink(
        new RevokeConnectLink({
          connectLinkId: ConnectLinkId.make(connectLinkId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );

export const revokeReviewBatchRpc = (
  workspaceId: string,
  reviewBatchId: string,
): Promise<RemoteResult<void>> =>
  runWorkspaceRpc(workspaceId, (client, wsId, headers) =>
    Effect.asVoid(
      client.RevokeReviewBatch(
        new RevokeReviewBatch({
          reviewBatchId: ReviewBatchId.make(reviewBatchId),
          workspaceId: wsId,
        }),
        { headers },
      ),
    ),
  );
