import {
  CreatePost,
  MarkMediaReady,
  PealApi,
  RegisterWebhookEndpoint,
  ReserveMediaUpload,
  RevokeWebhookEndpoint,
  SchedulePost,
  SubmitPostForReview,
  UpdatePost,
} from "@peal/domain";
import {
  MediaAssetId,
  PostId,
  PostTargetId,
  SocialAccountId,
  WebhookEndpointId,
  WorkspaceId,
} from "@peal/shared/Ids";
import type { SocialPlatform } from "@peal/shared/Platforms";
import { MediaType } from "@peal/shared/Platforms";
import { TimeZone } from "@peal/shared/TimeZone";
import type { SubscribableEventType } from "@peal/shared/WebhookEvents";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { mergeEnterpriseStateIntoWorkspace } from "../app/AppHelpers.ts";
import type {
  ConnectionHealth,
  PostStatus,
  SampleAdAccount,
  SampleAdCampaign,
  SampleChangeProposal,
  SampleConnection,
  SampleInvitation,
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
  getByoXAppRemote,
  isLiveBrowserSession,
} from "./PealBackendClient.ts";

let rpcIdCounter = 0;

export const nextOpaqueId = (prefix: string): string => {
  rpcIdCounter += 1;
  const nowMs = Effect.runSync(Clock.currentTimeMillis);

  return `${prefix}_${String(nowMs)}_${String(rpcIdCounter)}`;
};

export const generateClientWebhookSecret = (): string => {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

  return `whsec_${hex}`;
};

const makeRpcClientLayer = (url: string) =>
  PealApi.layerClientHttp(url).pipe(Layer.provide(BrowserApiHttpLayer));

type PealRpcClientService = Layer.Success<ReturnType<typeof makeRpcClientLayer>>;

let cachedRpcRuntime: {
  readonly runtime: ManagedRuntime.ManagedRuntime<PealRpcClientService, never>;
  readonly url: string;
} | null = null;

const getSharedRpcRuntime = (): ManagedRuntime.ManagedRuntime<PealRpcClientService, never> => {
  const url = apiUrl("/rpc");
  if (cachedRpcRuntime === null || cachedRpcRuntime.url !== url) {
    cachedRpcRuntime = {
      runtime: ManagedRuntime.make(makeRpcClientLayer(url)),
      url,
    };
  }

  return cachedRpcRuntime.runtime;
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

export interface DomainUiFailureShape {
  readonly _tag: "Rejected" | "Denied" | "Unknown" | "TimedOut";
  readonly error?: { readonly _tag?: string; readonly message?: string; readonly reason?: string };
  readonly rejection?: {
    readonly _tag?: string;
    readonly message?: string;
    readonly reason?: string;
  };
}

/** Formats typed `@alchemy.run/domain/EffectUI` failures (`Rejected | Denied | Unknown | TimedOut`) for UI toasts. */
export const formatDomainUiFailure = (failure: DomainUiFailureShape): string => {
  if (failure._tag === "Rejected" && failure.rejection !== undefined) {
    return formatRpcError(Schema.decodeOption(RpcRejectionSchema)(failure.rejection));
  }

  if (failure._tag === "Denied" && failure.error !== undefined) {
    return formatRpcError(Schema.decodeOption(RpcRejectionSchema)(failure.error));
  }

  if (failure._tag === "TimedOut") {
    return "The server accepted your change, but synchronization timed out. Refresh to check status.";
  }

  return "Could not complete request. Please try again.";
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
    Effect.catch((err) =>
      Effect.succeed({
        error: formatRpcError(Schema.decodeUnknownOption(RpcRejectionSchema)(err)),
        ok: false as const,
        status: 400,
      }),
    ),
  );

  return getSharedRpcRuntime().runPromise(program);
};

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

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
  const month = MONTH_NAMES[parts.month - 1] ?? "Jan";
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

export const computeFutureUtcForDayOfWeek = (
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
    const [membersView, connectionsView, postsView, adsView, analyticsView, entitlementsView] =
      yield* Effect.all(
        [
          client.WorkspaceMembers.get(wsId, { headers }).pipe(Effect.orElseSucceed(() => null)),
          client.WorkspaceConnections.get(wsId, { headers }).pipe(Effect.orElseSucceed(() => null)),
          client.WorkspacePosts.get(wsId, { headers }).pipe(Effect.orElseSucceed(() => null)),
          client.WorkspaceAds.get(wsId, { headers }).pipe(Effect.orElseSucceed(() => null)),
          client.WorkspaceAnalytics.get(wsId, { headers }).pipe(Effect.orElseSucceed(() => null)),
          client.WorkspaceEntitlements.get(wsId, { headers }).pipe(
            Effect.orElseSucceed(() => null),
          ),
        ],
        { concurrency: 6 },
      );

    return {
      adsView,
      analyticsView,
      connectionsView,
      entitlementsView,
      membersView,
      postsView,
    };
  });

  const [views, enterpriseState, byoXApp] = await Promise.all([
    getSharedRpcRuntime()
      .runPromise(viewsProgram)
      .catch(() => ({
        adsView: null,
        analyticsView: null,
        connectionsView: null,
        entitlementsView: null,
        membersView: null,
        postsView: null,
      })),
    fetchEnterpriseState(workspaceId),
    getByoXAppRemote(workspaceId),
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
    const hydratedInitials =
      hydratedName
        .trim()
        .split(/\s+/u)
        .filter((part) => part.length > 0)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? "")
        .join("") || next.logoInitials;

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
          name: conn.displayName,
          platform: conn.platform,
          xAnalyticsOptIn: conn.xAnalyticsOptIn,
        };
      },
    );

    next = {
      ...next,
      connections,
    };
  }

  if (views.postsView !== null) {
    const existingPostsById = new Map(baseWorkspace.posts.map((post) => [post.id, post]));
    const posts: SamplePost[] = Object.entries(views.postsView.posts).map(([id, summary], idx) => {
      const existing = existingPostsById.get(id);
      const parts = summary.parts ?? [];
      const firstPart = parts[0];
      const followPart = parts[1];
      const targets = summary.targets ?? [];
      const platforms = Array.from(new Set(targets.map((target) => target.platform)));
      const xTarget = targets.find((target) => target.platform === "x");
      const xOverrideText = xTarget?.overrideParts?.[0]?.text ?? existing?.xOverrideText ?? "";
      const xThreadFollowUpOverride =
        xTarget?.overrideParts?.[1]?.text ?? existing?.xThreadFollowUpOverride;
      const igTarget = targets.find((target) => target.platform === "instagram");
      const tiktokTarget = targets.find((target) => target.platform === "tiktok");
      let instagramFormat: SamplePost["instagramFormat"] = existing?.instagramFormat ?? "feed";
      if (igTarget?.options?.platform === "instagram") {
        if (igTarget.options.format === "story") {
          instagramFormat = "story";
        } else if (existing?.instagramFormat !== "reel") {
          instagramFormat = "feed";
        }
      }
      const tiktokMode: SamplePost["tiktokMode"] =
        tiktokTarget?.options?.platform === "tiktok" &&
        tiktokTarget.options.deliveryMode === "draftInbox"
          ? "draftInbox"
          : (existing?.tiktokMode ?? "directPost");
      const text = firstPart?.text ?? summary.previewText;
      const derivedTitle =
        existing?.title ?? (text.split("\n")[0]?.slice(0, 64).trim() || "Untitled post");

      return {
        dayOfWeek:
          summary.scheduledAt !== null
            ? dayOfWeekFromDateTime(summary.scheduledAt)
            : (existing?.dayOfWeek ?? "Mon"),
        draftPreservedOnFailure: existing?.draftPreservedOnFailure ?? true,
        failureReason: existing?.failureReason ?? null,
        firstComment: existing?.firstComment ?? "",
        id,
        instagramFormat,
        linkedAdCampaignId: existing?.linkedAdCampaignId ?? null,
        liveVerified: existing?.liveVerified ?? summary.status === "published",
        liveVerifiedNote: existing?.liveVerifiedNote ?? null,
        mediaIds: firstPart !== undefined ? [...firstPart.mediaIds] : (existing?.mediaIds ?? []),
        platforms: platforms.length > 0 ? platforms : (existing?.platforms ?? []),
        scheduledAtLabel:
          summary.scheduledAt !== null
            ? formatDateTimeShort(summary.scheduledAt)
            : (existing?.scheduledAtLabel ?? "Draft"),
        sortOrder: existing?.sortOrder ?? idx + 1,
        status: normalizePostStatus(summary.status),
        text,
        threadFollowUp: followPart?.text ?? existing?.threadFollowUp ?? "",
        tiktokMode,
        title: derivedTitle,
        xOverrideText,
        ...(xThreadFollowUpOverride !== undefined ? { xThreadFollowUpOverride } : {}),
      };
    });

    next = {
      ...next,
      posts,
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
    next = mergeEnterpriseStateIntoWorkspace(next, enterpriseState, { authoritative: true });
  }

  return next;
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

  const headers = defaultApiHeaders(input.workspaceId);
  const wsId = WorkspaceId.make(input.workspaceId);
  const postId = PostId.make(input.editingPostId ?? nextOpaqueId("post"));
  const resolvedTz = TimeZone.make(input.timeZone || "UTC");

  return runRpc(
    Effect.gen(function* () {
      const client = yield* PealApi.Client;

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

export const rotateWebhookEndpointRpc = (input: {
  readonly events: readonly SubscribableEventType[];
  readonly oldEndpointId: string;
  readonly url: string;
  readonly workspaceId: string;
}): Promise<RemoteResult<{ readonly endpointId: string; readonly secret: string }>> => {
  const headers = defaultApiHeaders(input.workspaceId);
  const wsId = WorkspaceId.make(input.workspaceId);
  const nextEndpointId = WebhookEndpointId.make(nextOpaqueId("wh"));
  const nextSecret = generateClientWebhookSecret();

  return runRpc(
    Effect.gen(function* () {
      const client = yield* PealApi.Client;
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
  const headers = defaultApiHeaders(input.workspaceId);
  const wsId = WorkspaceId.make(input.workspaceId);
  const mediaId = MediaAssetId.make(input.mediaId);
  const safeBytes = Math.max(0, Math.trunc(input.byteSize));

  return runRpc(
    Effect.gen(function* () {
      const client = yield* PealApi.Client;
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
