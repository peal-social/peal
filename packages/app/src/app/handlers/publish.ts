import { maxPostTitleLength, maxReviewBatchPosts } from "@peal/domain";
import { platformRules } from "@peal/shared/PostText";
import { isXLinkPostBlocked, isXPostingUnavailableOnPlan } from "@peal/shared/Pricing";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import { Command } from "effect/ui";
import type { ComposerDraft } from "../../features/composer/ComposerView.ts";
import {
  COMPOSER_MEDIA_PAGE_SIZE,
  evaluateComposerDraft,
  makeDefaultComposerDraft,
  targetAccountChanges,
} from "../../features/composer/ComposerView.ts";
import {
  compareScheduledOrder,
  defaultPublishDisplayProps,
  PUBLISH_PAGE_SIZE,
} from "../../features/publish/PublishView.ts";
import {
  copyTargetIds,
  resolveTargetAccountsForPlatform,
  targetIdFor,
  withSavedAccounts,
} from "../../state/TargetAccounts.ts";
import { adoptShownSettings, targetOptionsToSave } from "../../state/TargetSettings.ts";
import { workspaceAddressOf } from "../../state/WorkspaceAddress.ts";
import type {
  SampleMediaAsset,
  SamplePost,
  SampleQueueSlot,
  SampleReviewDecision,
  SampleWorkspace,
} from "../../state/WorkspaceData.ts";
import { activeConnections } from "../../state/WorkspaceData.ts";
import { captureAppEvent } from "../../telemetry/PostHogClient.ts";
import {
  CancelPostCommand,
  ChangeQueueSlotsCommand,
  CreateReviewBatchCommand,
  RetryPostCommand,
  ReviewPostCommand,
  RevokeReviewBatchCommand,
  SavePostCommand,
  SearchThreadsPlacesCommand,
  SubmitPublicReviewDecisionCommand,
} from "../AppCommands.ts";
import {
  activeWorkspaceOf,
  appendToast,
  AppNavigation,
  copyTextSafely,
  derivePostTitle,
  editedAltTextOf,
  formatTodayUtcLabel,
  postToDraft,
  reviewTokenOf,
  stripXLinksForCloud,
  stripXLinksToReply,
  toggleDisplayProp,
  updateActiveWorkspace,
  updateWorkspaceById,
  withLibraryAltText,
} from "../AppHelpers.ts";
import {
  dayOfWeekInZone,
  formatDateTimeInZone,
  nextOpenQueueSlot,
  parseLocalDateTimeInput,
  scheduledEpochMsOf,
  scheduleForDateInZone,
  utcToLocalDateTimeInput,
  validateScheduleForPublish,
} from "../ScheduleTime.ts";
import type { AppMsg, AppUpdate } from "./shared.ts";
import {
  allocateWorkspaceHydration,
  AppMessage,
  hasWorkspaceId,
  isComposerContentDirty,
  isComposerDraftDirty,
  isLiveMutating,
  isTargetWorkspaceActive,
  loadPublicReviewCmd,
  makeHydrateWorkspaceCmd,
  mapRemoteAction,
  persistTargetWorkspaceIfLive,
  draftAccountId,
  prepareTikTokCreatorInfoForDraft,
  resetThreadsPlacesPatch,
  resolveActiveTikTokCreatorInfo,
  resolveMatchingActiveTikTokAccountId,
  threadsPlaceSearch,
} from "./shared.ts";

const buildPublicReviewDecisionCommand = (input: {
  readonly comment: string;
  readonly contentDigest: string;
  readonly decision: "approved" | "changesRequested";
  readonly postId: string;
  readonly previousDecision: SampleReviewDecision | null;
  readonly previousPostStatus: SamplePost["status"] | null;
  readonly reviewerName: string;
  readonly token: string;
}) =>
  SubmitPublicReviewDecisionCommand.make({
    comment: input.comment.trim().length > 0 ? input.comment.trim() : null,
    contentDigest: input.contentDigest,
    decision: input.decision,
    postId: input.postId,
    reviewerName: input.reviewerName,
    token: input.token,
  }).pipe(
    Command.map((res) =>
      AppMessage.PublicReviewDecisionCompleted({
        ...(!res.ok && res.status === 409 ? { contentChanged: true } : {}),
        error: res.ok ? null : res.error,
        ok: res.ok,
        postId: input.postId,
        previousDecision: input.previousDecision,
        previousPostStatus: input.previousPostStatus,
        token: input.token,
      }),
    ),
  );

const upsertReviewDecision = (
  decisions: readonly SampleReviewDecision[],
  nextDecision: SampleReviewDecision,
): SampleReviewDecision[] =>
  decisions.some((item) => item.postId === nextDecision.postId)
    ? decisions.map((item) => (item.postId === nextDecision.postId ? nextDecision : item))
    : [...decisions, nextDecision];

const applyApprovedReviewPostStatus = (
  posts: readonly SamplePost[],
  postId: string,
  decision: SampleReviewDecision["decision"],
): SamplePost[] => {
  if (decision !== "approved") {
    return [...posts];
  }

  return posts.map((post) => {
    if (post.id !== postId || post.status !== "inReview") {
      return post;
    }

    const scheduledAtLabel =
      post.scheduledAt !== undefined && post.scheduledAt !== null
        ? post.scheduledAtLabel
        : "Not scheduled";

    return { ...post, scheduledAtLabel, status: "approved" as const };
  });
};

const rpcModeForStatus = (status: "draft" | "inReview" | "scheduled") => {
  if (status === "inReview") {
    return "review" as const;
  }

  return status === "scheduled" ? ("schedule" as const) : ("draft" as const);
};

const isYouTubeFirstCommentEnabled = (
  oauthProviders: AppUpdate<"SavedComposerPost">["model"]["oauthProviders"],
): boolean => oauthProviders?.social.youtube.firstCommentEnabled ?? false;

const resolveSingleMediaAltText = (
  mediaId: string,
  assetsById: ReadonlyMap<string, SampleMediaAsset>,
  own?: Readonly<Record<string, string>>,
  fallback?: Readonly<Record<string, string>>,
): string | undefined => {
  const ownAlt = own?.[mediaId]?.trim();
  if (ownAlt !== undefined) {
    return ownAlt.length > 0 ? ownAlt : undefined;
  }

  const asset = assetsById.get(mediaId);
  if (asset !== undefined) {
    const assetAlt = asset.altText.trim();
    if (assetAlt.length === 0) {
      return undefined;
    }

    if (assetAlt !== asset.filename.trim()) {
      return assetAlt;
    }
  }

  const fallbackAlt = fallback?.[mediaId]?.trim() ?? "";

  return fallbackAlt.length > 0 ? fallbackAlt : undefined;
};

const filterTargetFirstCommentsForPlatforms = (
  platforms: readonly SamplePost["platforms"][number][],
  targetFirstComments: SamplePost["targetFirstComments"],
): SamplePost["targetFirstComments"] => {
  if (targetFirstComments === undefined || targetFirstComments.length === 0) {
    return undefined;
  }

  const selectedPlatforms = new Set(platforms);
  const filtered = targetFirstComments.filter(
    (entry) => selectedPlatforms.has(entry.platform) && entry.firstComment.trim().length > 0,
  );

  return filtered.length > 0 ? filtered : undefined;
};

/** The accounts a draft was opened with, by the ID of their target. */
const openedTargetIds = (draft: ComposerDraft, post: SamplePost | undefined) =>
  draft.targetIdByKey ?? post?.targetIdByKey;

const collectTargetIdByKeyForSavedPost = (
  platforms: readonly SamplePost["platforms"][number][],
  connections: readonly SampleWorkspace["connections"][number][],
  existing?: Readonly<Record<string, string>>,
  targetFirstComments?: SamplePost["targetFirstComments"],
): Readonly<Record<string, string>> | undefined => {
  const result: Record<string, string> = {};
  for (const platform of platforms) {
    const { accountIds } = resolveTargetAccountsForPlatform(
      platform,
      connections,
      existing,
      targetFirstComments,
    );
    for (const accountId of accountIds) {
      result[`${platform}:${accountId}`] = targetIdFor(platform, accountId, existing);
    }
  }

  return Object.keys(result).length > 0 ? result : existing;
};

/**
 * The draft with all that a save works out spelled out: the accounts it goes to, what each of them
 * keeps, and the alt text of every file. The composer goes on from here once the save succeeds.
 */
const resolveDraftToSave = (
  draft: ComposerDraft,
  workspace: SampleWorkspace,
  editingPost: SamplePost | undefined,
): ComposerDraft => {
  const targetIdByKey = openedTargetIds(draft, editingPost);
  const savedTargetIdByKey = collectTargetIdByKeyForSavedPost(
    draft.platforms,
    activeConnections(workspace),
    targetIdByKey,
    draft.targetFirstComments,
  );
  const altText = collectPostAltTextByMediaId(
    draft.mediaIds,
    workspace.mediaAssets,
    draft.altTextByMediaId,
    editingPost?.altTextByMediaId,
  );

  return {
    ...withSavedAccounts(
      { ...draft, ...(targetIdByKey !== undefined ? { targetIdByKey } : {}) },
      draft.platforms,
      savedTargetIdByKey ?? {},
    ),
    altTextByMediaId: Object.fromEntries(draft.mediaIds.map((id) => [id, altText?.[id] ?? ""])),
  };
};

/** The open draft after a save of `saved`, with what was typed since, in the media library too. */
const continueFromSaved = (
  current: ComposerDraft,
  saved: ComposerDraft,
  editedAltText: Readonly<Record<string, string>>,
): ComposerDraft => ({
  ...withSavedAccounts(current, saved.platforms, saved.targetIdByKey ?? {}),
  altTextByMediaId: {
    ...current.altTextByMediaId,
    ...Record.filter(saved.altTextByMediaId ?? {}, (_altText, id) => current.mediaIds.includes(id)),
    ...editedAltText,
  },
});

/** The settings each account was saved with, for a post that opens before the server's copy is back. */
const collectTargetOptionsForSavedPost = (
  draft: ComposerDraft,
  connections: readonly SampleWorkspace["connections"][number][],
  existing: SamplePost | undefined,
): Pick<SamplePost, "targetOptionsByKey"> => {
  const loaded = draft.loadedSettings;
  if (loaded === undefined) {
    return {};
  }

  return {
    targetOptionsByKey: Object.fromEntries(
      draft.platforms.flatMap((platform) => {
        const { accountIds, targetedIds, usedFallbackConnection } =
          resolveTargetAccountsForPlatform(
            platform,
            connections,
            openedTargetIds(draft, existing),
            draft.targetFirstComments,
          );

        return accountIds.map((accountId) => [
          `${platform}:${accountId}`,
          targetOptionsToSave({
            accountId,
            loaded,
            platform,
            settings: draft,
            targetedIds,
            usedFallbackConnection,
          }) ?? { platform },
        ]);
      }),
    ),
  };
};

/**
 * The revision to schedule when nothing changed since it was approved. The composer can't show
 * everything a post may hold, so its copy is saved only when there is something new in it.
 */
const unchangedApprovedRevision = (
  draft: ComposerDraft,
  baseline: ComposerDraft,
  connections: readonly SampleWorkspace["connections"][number][],
): number | undefined => {
  const live = new Set(connections.map((item) => `${item.platform}:${item.id}`));

  return !isComposerContentDirty(draft, baseline) &&
    Object.keys(draft.targetIdByKey ?? {}).every((key) => live.has(key))
    ? draft.approvedRevision
    : undefined;
};

const withoutApproval = ({ approvedRevision: _approvedRevision, ...draft }: ComposerDraft) => draft;

/** `own` is the alt text the post has. A file that isn't in it takes the library's. */
const collectPostAltTextByMediaId = (
  mediaIds: readonly string[],
  mediaAssets: readonly SampleMediaAsset[],
  own?: Readonly<Record<string, string>>,
  fallback?: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> | undefined => {
  if (mediaIds.length === 0) {
    return undefined;
  }

  const assetsById = new Map(mediaAssets.map((asset) => [asset.id, asset]));
  const result: Record<string, string> = {};

  for (const mediaId of mediaIds) {
    const resolved = resolveSingleMediaAltText(mediaId, assetsById, own, fallback);
    if (resolved !== undefined) {
      result[mediaId] = resolved;
    }
  }

  return Object.keys(result).length > 0 ? result : undefined;
};

const hasOwnXFollowUp = (draft: ComposerDraft): boolean =>
  draft.xThreadFollowUpOverride !== undefined && draft.xThreadFollowUpOverride !== null;

const hasOtherThreadPlatform = (draft: ComposerDraft): boolean =>
  draft.platforms.some(
    (platform) =>
      platform !== "x" &&
      (platformRules[platform].followUps?.kind === "thread" || platform === "threads"),
  );

/** The draft after a change to a network's settings, which accounts without their own now follow. */
const withSettings = (
  draft: ComposerDraft,
  platform: SamplePost["platforms"][number],
  change: Partial<ComposerDraft>,
): ComposerDraft => ({
  ...draft,
  ...change,
  ...(draft.loadedSettings !== undefined
    ? { loadedSettings: adoptShownSettings(platform, draft.loadedSettings) }
    : {}),
});

/** The options a draft has for single networks. One that isn't set is left out. */
const networkOptionsOf = (
  draft: Pick<ComposerDraft, "threadsOptions" | "tiktokOptions" | "youtubeOptions">,
) => ({
  ...(draft.threadsOptions !== undefined ? { threadsOptions: draft.threadsOptions } : {}),
  ...(draft.tiktokOptions !== undefined ? { tiktokOptions: draft.tiktokOptions } : {}),
  ...(draft.youtubeOptions !== undefined ? { youtubeOptions: draft.youtubeOptions } : {}),
});

const buildSavePostCommandArgs = (input: {
  readonly altTextByMediaId?: Readonly<Record<string, string>> | undefined;
  readonly approvedRevision?: number | undefined;
  readonly connections: readonly SampleWorkspace["connections"][number][];
  readonly editingPostId: string | null;
  readonly existingTargetIdByKey?: Readonly<Record<string, string>> | undefined;
  readonly firstComment: string;
  readonly instagramFormat: "feed" | "reel" | "story";
  readonly loadedSettings?: ComposerDraft["loadedSettings"];
  readonly mediaIds: readonly string[];
  readonly mode: "draft" | "review" | "schedule";
  readonly pendingPostId?: string | null | undefined;
  readonly platforms: readonly SamplePost["platforms"][number][];
  readonly preservedParts?: SamplePost["preservedParts"];
  readonly scheduledAt: string | null;
  readonly targetFirstComments?: SamplePost["targetFirstComments"] | undefined;
  readonly text: string;
  readonly threadFollowUp: string;
  readonly threadsOptions?: SamplePost["threadsOptions"] | undefined;
  readonly tiktokMode: "directPost" | "draftInbox";
  readonly tiktokOptions?: SamplePost["tiktokOptions"] | undefined;
  readonly timeZone: string;
  readonly title?: string | undefined;
  readonly workspaceId: string;
  readonly xOverrideText: string;
  readonly xThreadFollowUpOverride: string | null;
  readonly youtubeOptions?: SamplePost["youtubeOptions"] | undefined;
}) => {
  const trimmedFirstComment = input.firstComment.trim();
  const activeTargetFirstComments = filterTargetFirstCommentsForPlatforms(
    input.platforms,
    input.targetFirstComments,
  );

  return {
    ...(input.altTextByMediaId !== undefined ? { altTextByMediaId: input.altTextByMediaId } : {}),
    ...(input.approvedRevision !== undefined ? { approvedRevision: input.approvedRevision } : {}),
    connections: [...input.connections],
    editingPostId: input.editingPostId,
    ...(input.existingTargetIdByKey !== undefined
      ? { existingTargetIdByKey: input.existingTargetIdByKey }
      : {}),
    ...(trimmedFirstComment.length > 0 ? { firstComment: trimmedFirstComment } : {}),
    instagramFormat: input.instagramFormat,
    ...(input.loadedSettings !== undefined ? { loadedSettings: input.loadedSettings } : {}),
    mediaIds: [...input.mediaIds],
    mode: input.mode,
    ...(input.pendingPostId !== undefined && input.pendingPostId !== null
      ? { pendingPostId: input.pendingPostId }
      : {}),
    platforms: [...input.platforms],
    ...(input.preservedParts !== undefined ? { preservedParts: input.preservedParts } : {}),
    scheduledAt: input.scheduledAt,
    ...(activeTargetFirstComments !== undefined
      ? { targetFirstComments: [...activeTargetFirstComments] }
      : {}),
    text: input.text,
    threadFollowUp: input.threadFollowUp,
    tiktokMode: input.tiktokMode,
    ...networkOptionsOf(input),
    timeZone: input.timeZone,
    ...(input.title !== undefined ? { title: input.title } : {}),
    workspaceId: input.workspaceId,
    xOverrideText: input.xOverrideText,
    xThreadFollowUpOverride: input.xThreadFollowUpOverride,
  };
};

const allocateLivePostDraft = (
  draft: AppUpdate<"SavedComposerPost">["model"]["composerDraft"],
  seq: number,
) => {
  if (draft.editingPostId !== null) {
    return { allocated: false, draft, pendingPostId: null };
  }

  const existingPendingId =
    draft.pendingPostId !== undefined &&
    draft.pendingPostId !== null &&
    draft.pendingPostId.trim().length > 0
      ? draft.pendingPostId.trim()
      : null;

  if (existingPendingId !== null) {
    return {
      allocated: false,
      draft: { ...draft, pendingPostId: existingPendingId },
      pendingPostId: existingPendingId,
    };
  }

  const pendingPostId = `post_${String(Effect.runSync(Clock.currentTimeMillis))}_${String(seq)}`;

  return {
    allocated: true,
    draft: { ...draft, pendingPostId },
    pendingPostId,
  };
};

const commitQueueSlots = (
  $: AppUpdate<"AddedQueueSlot"> | AppUpdate<"RemovedQueueSlot">,
  nextSlots: readonly SampleQueueSlot[],
  change: {
    readonly add: readonly SampleQueueSlot[];
    readonly remove: readonly SampleQueueSlot[];
  },
  toastTitle: string,
  tone: "success" | "info",
) => {
  const workspace = activeWorkspaceOf($.model.snapshot);
  const seq = $.model.nextSeq;
  const nextSnapshot = updateActiveWorkspace($.model.snapshot, (ws) => ({
    ...ws,
    queueSlots: [...nextSlots],
  }));
  const next = $.evolve({
    nextSeq: seq + 1,
    snapshot: nextSnapshot,
    toasts: appendToast($.model.toasts, seq, toastTitle, tone),
  });

  return isLiveMutating($.model)
    ? next.run(
        ChangeQueueSlotsCommand.make({
          add: [...change.add],
          remove: [...change.remove],
          timeZone: workspace.timezone,
          workspaceId: workspace.id,
        }).pipe(Command.map((res) => mapRemoteAction(res))),
      )
    : next;
};

const resolveSavedPostSchedule = (
  status: "draft" | "inReview" | "scheduled",
  draft: AppMsg<"PostSavedRemote">["draft"],
  existingPost: SamplePost | undefined,
  targetTimeZone: string,
  seq: number,
) => {
  const scheduledAt =
    status === "scheduled" ? (draft.scheduledAt ?? null) : (existingPost?.scheduledAt ?? null);
  const scheduledMs = scheduledEpochMsOf(scheduledAt);
  const dayOfWeek =
    scheduledAt !== null
      ? dayOfWeekInZone(scheduledAt, targetTimeZone, draft.dayOfWeek)
      : (existingPost?.dayOfWeek ?? draft.dayOfWeek);
  const scheduledAtLabel =
    scheduledAt !== null ? formatDateTimeInZone(scheduledAt, targetTimeZone) : "Draft";
  const sortOrder = scheduledMs ?? existingPost?.sortOrder ?? 202612181000 + seq;

  return { dayOfWeek, scheduledAt, scheduledAtLabel, sortOrder };
};

const optionalSavedPostFields = (
  altTextByMediaId: Readonly<Record<string, string>> | undefined,
  targetFirstComments: SamplePost["targetFirstComments"],
  targetIdByKey: Readonly<Record<string, string>> | undefined,
  xThreadFollowUpOverride: string | null | undefined,
) => ({
  ...(altTextByMediaId !== undefined ? { altTextByMediaId } : {}),
  ...(targetFirstComments !== undefined ? { targetFirstComments: [...targetFirstComments] } : {}),
  ...(targetIdByKey !== undefined ? { targetIdByKey } : {}),
  ...(xThreadFollowUpOverride !== undefined && xThreadFollowUpOverride !== null
    ? { xThreadFollowUpOverride }
    : {}),
});

const resolveSaveCommandTitle = (
  draft: { readonly editingPostId: string | null; readonly title: string },
  editingPost: SamplePost | undefined,
): string | undefined => {
  const trimmedTitle = draft.title.trim();
  if (
    draft.editingPostId === null ||
    trimmedTitle.length > 0 ||
    editingPost?.titleSynced === true
  ) {
    return trimmedTitle;
  }

  return undefined;
};

const resolveSavedPostTitleFields = (
  draft: { readonly editingPostId: string | null; readonly text: string; readonly title: string },
  existingPost: SamplePost | undefined,
  includeSyncedFlag: boolean,
) => {
  const trimmedTitle = draft.title.trim();
  const hasExplicitTitle = trimmedTitle.length > 0;
  const titleSynced =
    includeSyncedFlag &&
    (draft.editingPostId === null || hasExplicitTitle || existingPost?.titleSynced === true);

  return {
    title: hasExplicitTitle
      ? trimmedTitle.slice(0, maxPostTitleLength)
      : derivePostTitle(draft.text),
    titleDerived: !hasExplicitTitle,
    ...(titleSynced ? { titleSynced: true } : {}),
  };
};

const buildSavedPostRecord = (input: {
  readonly draft: AppMsg<"PostSavedRemote">["draft"];
  readonly existingPost: SamplePost | undefined;
  readonly postId: string;
  readonly seq: number;
  readonly status: "draft" | "inReview" | "scheduled";
  readonly targetWorkspace: SampleWorkspace | undefined;
}): SamplePost => {
  const { draft, existingPost, postId, seq, status, targetWorkspace } = input;
  const targetTimeZone = targetWorkspace?.timezone ?? "UTC";
  const altTextByMediaId = collectPostAltTextByMediaId(
    draft.mediaIds,
    targetWorkspace?.mediaAssets ?? [],
    draft.altTextByMediaId,
    existingPost?.altTextByMediaId,
  );
  const targetFirstComments = filterTargetFirstCommentsForPlatforms(
    draft.platforms,
    draft.targetFirstComments,
  );
  const targetIdByKey = collectTargetIdByKeyForSavedPost(
    draft.platforms,
    targetWorkspace === undefined ? [] : activeConnections(targetWorkspace),
    openedTargetIds(draft, existingPost),
    targetFirstComments,
  );
  const schedule = resolveSavedPostSchedule(status, draft, existingPost, targetTimeZone, seq);

  return {
    ...optionalSavedPostFields(
      altTextByMediaId,
      targetFirstComments,
      targetIdByKey,
      draft.xThreadFollowUpOverride,
    ),
    canRetry: true,
    ...schedule,
    draftPreservedOnFailure: false,
    failureReason: null,
    firstComment: targetFirstComments?.[0]?.firstComment ?? draft.firstComment,
    id: postId,
    instagramFormat: draft.instagramFormat,
    linkedAdCampaignId: existingPost?.linkedAdCampaignId ?? null,
    liveVerified: existingPost?.liveVerified ?? false,
    liveVerifiedNote: existingPost?.liveVerifiedNote ?? null,
    mediaIds: [...draft.mediaIds],
    platforms: [...draft.platforms],
    ...(draft.preservedParts !== undefined ? { preservedParts: draft.preservedParts } : {}),
    ...collectTargetOptionsForSavedPost(
      draft,
      targetWorkspace === undefined ? [] : activeConnections(targetWorkspace),
      existingPost,
    ),
    status,
    text: draft.text,
    threadFollowUp: draft.threadFollowUp,
    tiktokMode: draft.tiktokMode,
    ...networkOptionsOf(draft),
    ...resolveSavedPostTitleFields(draft, existingPost, true),
    xOverrideText: draft.xOverrideText,
  };
};

export const dismissComposerOrWarn = (
  $:
    | AppUpdate<"ClosedOverlays">
    | AppUpdate<"PressedEscape">
    | AppUpdate<"RequestedComposerDismiss">,
) => {
  const workspace = activeWorkspaceOf($.model.snapshot);
  if (isComposerDraftDirty($.model.composerDraft, $.model.composerBaselineDraft)) {
    const seq = $.model.nextSeq;

    return $.evolve({
      nextSeq: seq + 1,
      toasts: appendToast(
        $.model.toasts,
        seq,
        "Unsaved changes",
        "warning",
        "Save your draft or use the close button to discard changes.",
      ),
    });
  }

  const freshDraft = makeDefaultComposerDraft(activeConnections(workspace), workspace.timezone);

  return $.evolve({
    composerBaselineDraft: freshDraft,
    composerDraft: freshDraft,
    composerMediaVisibleCount: COMPOSER_MEDIA_PAGE_SIZE,
    composerPreviewPlatform: null,
    composerSavedNotice: null,
  }).run(
    AppNavigation.Publish.push({
      params: { workspace: workspaceAddressOf($.model.snapshot, workspace) },
      search: { view: $.model.publishViewMode },
    }).pipe(Command.asNoop),
  );
};

const isCurrentComposerDraftForPost = (
  model: AppUpdate<"PostSavedRemote">["model"],
  postId: string,
): boolean => {
  const inComposer = model.route._tag === "PublishNew" || model.route._tag === "PublishPost";

  return (
    inComposer &&
    (model.composerDraft.pendingPostId === postId || model.composerDraft.editingPostId === postId)
  );
};

const applyComposerScheduledAt = (
  draft: ComposerDraft,
  value: string,
  timeZone: string,
): ComposerDraft => {
  const parsedUtc = parseLocalDateTimeInput(value, timeZone);

  return {
    ...draft,
    dayOfWeek: parsedUtc !== null ? dayOfWeekInZone(parsedUtc, timeZone) : draft.dayOfWeek,
    scheduledAt: parsedUtc !== null ? DateTime.formatIso(parsedUtc) : null,
    scheduledAtLabel:
      parsedUtc !== null ? formatDateTimeInZone(parsedUtc, timeZone) : "Not scheduled",
    scheduledAtLocal: value,
  };
};

const resolveBlockedComposerToastTitle = (
  evaluation: { readonly xLinkBlocked: boolean; readonly xPlanBlocked: boolean },
  xLinkPostsBlockedOnCloud: boolean,
): string => {
  if (evaluation.xPlanBlocked) {
    return "The Free plan doesn't include X posts";
  }

  if (evaluation.xLinkBlocked && xLinkPostsBlockedOnCloud) {
    return "X link posts are blocked on Peal Cloud";
  }

  return "Resolve validation checks before scheduling";
};

export const publishHandlers = {
  AddedQueueSlot: ($: AppUpdate<"AddedQueueSlot">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const dayOfWeek = Math.min(6, Math.max(0, Math.trunc($.model.queueSlotDayDraft)));
    const time = $.model.queueSlotTimeDraft.trim();
    if (!/^\d{2}:\d{2}$/u.test(time)) {
      return $.model;
    }

    const existing = workspace.queueSlots ?? [];
    if (existing.some((slot) => slot.dayOfWeek === dayOfWeek && slot.time === time)) {
      const seq = $.model.nextSeq;

      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast($.model.toasts, seq, `Queue slot already exists (${time})`, "warning"),
      });
    }

    const nextSlots = [...existing, { dayOfWeek, time }].toSorted((a, b) =>
      a.dayOfWeek !== b.dayOfWeek ? a.dayOfWeek - b.dayOfWeek : a.time.localeCompare(b.time),
    );

    return commitQueueSlots(
      $,
      nextSlots,
      { add: [{ dayOfWeek, time }], remove: [] },
      `Added queue slot (${time})`,
      "success",
    );
  },

  AttachedMediaToComposer: (
    $: AppUpdate<"AttachedMediaToComposer">,
    { assetId }: AppMsg<"AttachedMediaToComposer">,
  ) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const startingFresh = $.model.composerDraft.editingPostId !== null;
    const baseDraft = startingFresh
      ? makeDefaultComposerDraft(activeConnections(workspace), workspace.timezone)
      : $.model.composerDraft;
    const exists = baseDraft.mediaIds.includes(assetId);
    const nextMediaIds = exists ? baseDraft.mediaIds : [...baseDraft.mediaIds, assetId];
    const nextDraft = { ...baseDraft, mediaIds: nextMediaIds };
    const tiktokLoad = prepareTikTokCreatorInfoForDraft($.model, workspace, nextDraft);
    const navCmd = AppNavigation.PublishNew.push({
      params: { workspace: workspaceAddressOf($.model.snapshot, workspace) },
    }).pipe(Command.asNoop);

    const nextState = $.evolve({
      ...(startingFresh ? { composerBaselineDraft: baseDraft } : {}),
      composerDraft: nextDraft,
      composerMediaVisibleCount: COMPOSER_MEDIA_PAGE_SIZE,
      composerSavedNotice: null,
      ...tiktokLoad.patch,
    });

    return tiktokLoad.cmd !== null ? nextState.run(navCmd, tiktokLoad.cmd) : nextState.run(navCmd);
  },

  ChangedCalendarRange: (
    $: AppUpdate<"ChangedCalendarRange">,
    { range }: AppMsg<"ChangedCalendarRange">,
  ) => $.evolve({ calendarPeriodOffset: 0, calendarRange: range }),

  ChangedComposerFirstComment: (
    $: AppUpdate<"ChangedComposerFirstComment">,
    { value }: AppMsg<"ChangedComposerFirstComment">,
  ) => {
    const { targetFirstComments: _clearedTargetComments, ...restDraft } = $.model.composerDraft;

    return $.evolve({
      composerDraft: { ...restDraft, firstComment: value },
      composerSavedNotice: null,
    });
  },

  ChangedComposerInstagramFormat: (
    $: AppUpdate<"ChangedComposerInstagramFormat">,
    { format }: AppMsg<"ChangedComposerInstagramFormat">,
  ) =>
    $.evolve({
      composerDraft: withSettings($.model.composerDraft, "instagram", { instagramFormat: format }),
      composerSavedNotice: null,
    }),

  ChangedComposerScheduledAt: (
    $: AppUpdate<"ChangedComposerScheduledAt">,
    { value }: AppMsg<"ChangedComposerScheduledAt">,
  ) => {
    const workspace = activeWorkspaceOf($.model.snapshot);

    return $.evolve({
      composerDraft: applyComposerScheduledAt($.model.composerDraft, value, workspace.timezone),
      composerSavedNotice: null,
    });
  },

  ChangedComposerText: (
    $: AppUpdate<"ChangedComposerText">,
    { value }: AppMsg<"ChangedComposerText">,
  ) =>
    $.evolve({
      composerDraft: { ...$.model.composerDraft, text: value },
      composerSavedNotice: null,
    }),

  ChangedComposerThreadFollowUp: (
    $: AppUpdate<"ChangedComposerThreadFollowUp">,
    { value }: AppMsg<"ChangedComposerThreadFollowUp">,
  ) =>
    $.evolve({
      composerDraft: {
        ...$.model.composerDraft,
        threadFollowUp: value,
        xThreadFollowUpOverride: null,
      },
      composerSavedNotice: null,
    }),

  ChangedComposerThreadsOptions: (
    $: AppUpdate<"ChangedComposerThreadsOptions">,
    { options }: AppMsg<"ChangedComposerThreadsOptions">,
  ) =>
    $.evolve({
      ...resetThreadsPlacesPatch,
      composerDraft: withSettings($.model.composerDraft, "threads", { threadsOptions: options }),
      composerSavedNotice: null,
    }),

  ChangedThreadsPlaceQuery: (
    $: AppUpdate<"ChangedThreadsPlaceQuery">,
    { value }: AppMsg<"ChangedThreadsPlaceQuery">,
  ) =>
    $.evolve({
      ...resetThreadsPlacesPatch,
      composerThreadsPlaceQuery: value,
      composerThreadsPlacesFor: $.model.composerDraft.editingPostId,
    }),

  SearchedThreadsPlaces: ($: AppUpdate<"SearchedThreadsPlaces">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const query = threadsPlaceSearch($.model).query.trim();
    const socialAccountId = draftAccountId("threads", workspace, $.model.composerDraft);
    if (query.length === 0 || socialAccountId === null || !isLiveMutating($.model)) {
      return $.model;
    }

    return $.evolve({
      composerThreadsPlaces: [],
      composerThreadsPlacesError: null,
      composerThreadsPlacesStatus: "loading" as const,
    }).run(
      SearchThreadsPlacesCommand.make({ query, socialAccountId, workspaceId: workspace.id }).pipe(
        Command.map((res) =>
          AppMessage.ThreadsPlacesLoaded({
            error: res.ok ? null : res.error,
            places: res.ok ? res.data.places : [],
            query,
            workspaceId: workspace.id,
          }),
        ),
      ),
    );
  },

  ThreadsPlacesLoaded: (
    $: AppUpdate<"ThreadsPlacesLoaded">,
    { error, places, query, workspaceId }: AppMsg<"ThreadsPlacesLoaded">,
  ) => {
    const search = threadsPlaceSearch($.model);

    // An answer to an earlier search, or for the workspace left since, is dropped.
    return search.status === "loading" &&
      search.query.trim() === query &&
      isTargetWorkspaceActive($.model, workspaceId)
      ? $.evolve({
          composerThreadsPlaces: places,
          composerThreadsPlacesError: error,
          composerThreadsPlacesStatus: error === null ? ("loaded" as const) : ("error" as const),
        })
      : $.model;
  },

  ChangedComposerTiktokMode: (
    $: AppUpdate<"ChangedComposerTiktokMode">,
    { mode }: AppMsg<"ChangedComposerTiktokMode">,
  ) =>
    $.evolve({
      composerDraft: withSettings($.model.composerDraft, "tiktok", { tiktokMode: mode }),
      composerSavedNotice: null,
    }),

  ChangedComposerTiktokOptions: (
    $: AppUpdate<"ChangedComposerTiktokOptions">,
    { options }: AppMsg<"ChangedComposerTiktokOptions">,
  ) =>
    $.evolve({
      composerDraft: withSettings($.model.composerDraft, "tiktok", { tiktokOptions: options }),
      composerSavedNotice: null,
    }),

  ChangedComposerTitle: (
    $: AppUpdate<"ChangedComposerTitle">,
    { value }: AppMsg<"ChangedComposerTitle">,
  ) =>
    $.evolve({
      composerDraft: { ...$.model.composerDraft, title: value },
      composerSavedNotice: null,
    }),

  ChangedComposerXOverride: (
    $: AppUpdate<"ChangedComposerXOverride">,
    { value }: AppMsg<"ChangedComposerXOverride">,
  ) =>
    $.evolve({
      composerDraft: { ...$.model.composerDraft, xOverrideText: value },
      composerSavedNotice: null,
    }),

  ChangedComposerYoutubeOptions: (
    $: AppUpdate<"ChangedComposerYoutubeOptions">,
    { options }: AppMsg<"ChangedComposerYoutubeOptions">,
  ) =>
    $.evolve({
      composerDraft: withSettings($.model.composerDraft, "youtube", { youtubeOptions: options }),
      composerSavedNotice: null,
    }),

  ChangedPreviewPlatform: (
    $: AppUpdate<"ChangedPreviewPlatform">,
    { platform }: AppMsg<"ChangedPreviewPlatform">,
  ) => $.evolve({ composerPreviewPlatform: platform }),

  ChangedPublishDensity: (
    $: AppUpdate<"ChangedPublishDensity">,
    { density }: AppMsg<"ChangedPublishDensity">,
  ) => {
    if ($.model.publishViewMode !== "list") {
      const workspace = activeWorkspaceOf($.model.snapshot);

      return $.evolve({ publishDensity: density, publishViewMode: "list" as const }).run(
        AppNavigation.Publish.replace({
          params: { workspace: workspaceAddressOf($.model.snapshot, workspace) },
          search: { view: "list" },
        }).pipe(Command.asNoop),
      );
    }

    return $.evolve({ publishDensity: density });
  },

  ChangedPublishPlatformFilter: (
    $: AppUpdate<"ChangedPublishPlatformFilter">,
    { filter }: AppMsg<"ChangedPublishPlatformFilter">,
  ) =>
    $.evolve({
      activeFilterCategory: null,
      filterPopoverQuery: "",
      openFilterBarMenu: null,
      pinnedPublishPostId: null,
      publishPlatformFilter: filter,
      publishVisibleCount: PUBLISH_PAGE_SIZE,
    }),

  ChangedPublishSearchQuery: (
    $: AppUpdate<"ChangedPublishSearchQuery">,
    { query }: AppMsg<"ChangedPublishSearchQuery">,
  ) =>
    $.evolve({
      pinnedPublishPostId: null,
      publishSearchQuery: query,
      publishVisibleCount: PUBLISH_PAGE_SIZE,
    }),

  ChangedPublishSort: (
    $: AppUpdate<"ChangedPublishSort">,
    { sort }: AppMsg<"ChangedPublishSort">,
  ) =>
    $.evolve({
      pinnedPublishPostId: null,
      publishSort: sort,
      publishVisibleCount: PUBLISH_PAGE_SIZE,
    }),

  ChangedPublishStatusFilter: (
    $: AppUpdate<"ChangedPublishStatusFilter">,
    { filter }: AppMsg<"ChangedPublishStatusFilter">,
  ) =>
    $.evolve({
      activeFilterCategory: null,
      filterPopoverQuery: "",
      openFilterBarMenu: null,
      pinnedPublishPostId: null,
      publishStatusFilter: filter,
      publishVisibleCount: PUBLISH_PAGE_SIZE,
    }),

  ChangedPublishViewMode: (
    $: AppUpdate<"ChangedPublishViewMode">,
    { view }: AppMsg<"ChangedPublishViewMode">,
  ) => {
    const workspace = activeWorkspaceOf($.model.snapshot);

    return $.evolve({ openFilterBarMenu: null, openRowMenuId: null, publishViewMode: view }).run(
      AppNavigation.Publish.replace({
        params: { workspace: workspaceAddressOf($.model.snapshot, workspace) },
        search: { view },
      }).pipe(Command.asNoop),
    );
  },

  ChangedQueueSlotDay: (
    $: AppUpdate<"ChangedQueueSlotDay">,
    { dayOfWeek }: AppMsg<"ChangedQueueSlotDay">,
  ) => $.evolve({ queueSlotDayDraft: dayOfWeek }),

  ChangedQueueSlotTime: (
    $: AppUpdate<"ChangedQueueSlotTime">,
    { time }: AppMsg<"ChangedQueueSlotTime">,
  ) => $.evolve({ queueSlotTimeDraft: time }),

  ChangedReviewComment: (
    $: AppUpdate<"ChangedReviewComment">,
    { comment, postId }: AppMsg<"ChangedReviewComment">,
  ) =>
    $.evolve({
      reviewCommentDrafts: { ...$.model.reviewCommentDrafts, [postId]: comment },
    }),

  ChangedReviewerName: (
    $: AppUpdate<"ChangedReviewerName">,
    { name }: AppMsg<"ChangedReviewerName">,
  ) => $.evolve({ reviewerName: name }),

  ClearedPublishFilters: ($: AppUpdate<"ClearedPublishFilters">) =>
    $.evolve({
      activeFilterCategory: null,
      filterPopoverQuery: "",
      openFilterBarMenu: null,
      pinnedPublishPostId: null,
      publishPlatformFilter: "all" as const,
      publishSearchQuery: "",
      publishShowPublished: true,
      publishStatusFilter: "all" as const,
      publishVisibleCount: PUBLISH_PAGE_SIZE,
    }),

  ClosedComposer: ($: AppUpdate<"ClosedComposer">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const freshDraft = makeDefaultComposerDraft(activeConnections(workspace), workspace.timezone);

    return $.evolve({
      composerBaselineDraft: freshDraft,
      composerDraft: freshDraft,
      composerMediaVisibleCount: COMPOSER_MEDIA_PAGE_SIZE,
      composerPreviewPlatform: null,
      composerSavedNotice: null,
    }).run(
      AppNavigation.Publish.push({
        params: { workspace: workspaceAddressOf($.model.snapshot, workspace) },
        search: { view: $.model.publishViewMode },
      }).pipe(Command.asNoop),
    );
  },

  DeletedPost: ($: AppUpdate<"DeletedPost">, { postId }: AppMsg<"DeletedPost">) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);

    const next = $.evolve({
      nextSeq: seq + 1,
      openRowMenuId: null,
      ...($.model.pinnedPublishPostId === postId ? { pinnedPublishPostId: null } : {}),
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        posts: ws.posts.filter((post) => post.id !== postId),
      })),
      toasts: appendToast($.model.toasts, seq, "Post deleted", "info"),
    });

    if (isLiveMutating($.model)) {
      return next.run(
        CancelPostCommand.make({ postId, workspaceId: workspace.id }).pipe(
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

  DuplicatedPost: ($: AppUpdate<"DuplicatedPost">, { postId }: AppMsg<"DuplicatedPost">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const source = workspace.posts.find((item) => item.id === postId);

    if (source === undefined) {
      return $.evolve({ openRowMenuId: null });
    }

    const seq = $.model.nextSeq;
    const {
      canRetry: _canRetry,
      firstCommentSynced: _firstCommentSynced,
      partsSynced: _partsSynced,
      targetIdByKey,
      titleDerived: _titleDerived,
      titleSynced: _titleSynced,
      ...sourceRest
    } = source;
    const opened = postToDraft(source, workspace.timezone, workspace.mediaAssets);
    const copyTitle = `${source.title.slice(0, maxPostTitleLength - 7)} (Copy)`;
    const copiedTargetIds = copyTargetIds(targetIdByKey);
    const accountChanges = targetAccountChanges({
      connections: activeConnections(workspace),
      platforms: source.platforms,
      targetFirstComments: source.targetFirstComments,
      targetIdByKey,
    });
    const copy: SamplePost = {
      ...sourceRest,
      ...(opened.altTextByMediaId !== undefined
        ? { altTextByMediaId: opened.altTextByMediaId }
        : {}),
      ...(copiedTargetIds !== undefined ? { targetIdByKey: copiedTargetIds } : {}),
      failureReason: null,
      id: `post_copy_${String(seq)}`,
      linkedAdCampaignId: null,
      liveVerified: false,
      liveVerifiedNote: null,
      scheduledAt: null,
      scheduledAtLabel: "Draft",
      sortOrder: source.sortOrder + 1,
      status: "draft",
      title: copyTitle,
    };

    const next = $.evolve({
      nextSeq: seq + 1,
      openRowMenuId: null,
      pinnedPublishPostId: copy.id,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        posts: [copy, ...ws.posts],
      })),
      toasts: appendToast(
        $.model.toasts,
        seq,
        `Duplicated "${source.title}" as draft`,
        accountChanges === undefined ? "success" : "warning",
        accountChanges,
      ),
    });

    if (isLiveMutating($.model)) {
      const altTextByMediaId = collectPostAltTextByMediaId(
        copy.mediaIds,
        workspace.mediaAssets,
        opened.altTextByMediaId,
      );

      return next.run(
        SavePostCommand.make(
          buildSavePostCommandArgs({
            altTextByMediaId,
            connections: activeConnections(workspace),
            editingPostId: null,
            existingTargetIdByKey: copy.targetIdByKey,
            firstComment: copy.firstComment,
            instagramFormat: copy.instagramFormat,
            loadedSettings: opened.loadedSettings,
            mediaIds: copy.mediaIds,
            mode: "draft",
            platforms: copy.platforms,
            preservedParts: copy.preservedParts,
            scheduledAt: null,
            targetFirstComments: copy.targetFirstComments,
            text: copy.text,
            threadFollowUp: copy.threadFollowUp,
            threadsOptions: copy.threadsOptions,
            tiktokMode: copy.tiktokMode,
            tiktokOptions: copy.tiktokOptions,
            timeZone: workspace.timezone,
            title: copy.title,
            workspaceId: workspace.id,
            xOverrideText: copy.xOverrideText,
            xThreadFollowUpOverride: copy.xThreadFollowUpOverride ?? null,
            youtubeOptions: copy.youtubeOptions,
          }),
        ).pipe(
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

  MovedXLinkToSelfReply: ($: AppUpdate<"MovedXLinkToSelfReply">) => {
    const draft = $.model.composerDraft;
    const moved = stripXLinksToReply(draft);
    const keepSharedFollowUp = hasOwnXFollowUp(draft) || hasOtherThreadPlatform(draft);

    return $.evolve({
      composerDraft: {
        ...draft,
        ...(keepSharedFollowUp
          ? { xThreadFollowUpOverride: moved.replyText }
          : { threadFollowUp: moved.replyText, xThreadFollowUpOverride: null }),
        xLinkCapConfirmed: false,
        xOverrideText: moved.cleanedText,
      },
    });
  },

  LoadedMoreComposerMedia: ($: AppUpdate<"LoadedMoreComposerMedia">) =>
    $.evolve({
      composerMediaVisibleCount: $.model.composerMediaVisibleCount + COMPOSER_MEDIA_PAGE_SIZE,
    }),

  LoadedMorePublishPosts: ($: AppUpdate<"LoadedMorePublishPosts">) =>
    $.evolve({
      publishVisibleCount: $.model.publishVisibleCount + PUBLISH_PAGE_SIZE,
    }),

  OpenedNewPost: ($: AppUpdate<"OpenedNewPost">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const freshDraft = makeDefaultComposerDraft(activeConnections(workspace), workspace.timezone);
    const tiktokLoad = prepareTikTokCreatorInfoForDraft($.model, workspace, freshDraft);
    const navCmd = AppNavigation.PublishNew.push({
      params: { workspace: workspaceAddressOf($.model.snapshot, workspace) },
    }).pipe(Command.asNoop);

    const nextState = $.evolve({
      activeModal: "none" as const,
      commandPaletteOpen: false,
      commandQuery: "",
      composerBaselineDraft: freshDraft,
      composerDraft: freshDraft,
      composerMediaVisibleCount: COMPOSER_MEDIA_PAGE_SIZE,
      composerPreviewPlatform: activeConnections(workspace)[0]?.platform ?? null,
      composerSavedNotice: null,
      ...tiktokLoad.patch,
    });

    return tiktokLoad.cmd !== null ? nextState.run(navCmd, tiktokLoad.cmd) : nextState.run(navCmd);
  },

  OpenedNewPostForDate: (
    $: AppUpdate<"OpenedNewPostForDate">,
    { date }: AppMsg<"OpenedNewPostForDate">,
  ) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const base = makeDefaultComposerDraft(activeConnections(workspace), workspace.timezone);
    const schedule = scheduleForDateInZone(date, workspace.timezone);
    const nextDraft = {
      ...base,
      dayOfWeek: schedule.dayOfWeek,
      scheduledAt: schedule.scheduledAt,
      scheduledAtLabel: schedule.scheduledAtLabel,
      scheduledAtLocal: schedule.scheduledAtLocal,
    };
    const tiktokLoad = prepareTikTokCreatorInfoForDraft($.model, workspace, nextDraft);
    const navCmd = AppNavigation.PublishNew.push({
      params: { workspace: workspaceAddressOf($.model.snapshot, workspace) },
    }).pipe(Command.asNoop);

    const nextState = $.evolve({
      commandPaletteOpen: false,
      composerBaselineDraft: nextDraft,
      composerDraft: nextDraft,
      composerMediaVisibleCount: COMPOSER_MEDIA_PAGE_SIZE,
      composerPreviewPlatform: base.platforms[0] ?? null,
      composerSavedNotice: null,
      ...tiktokLoad.patch,
    });

    return tiktokLoad.cmd !== null ? nextState.run(navCmd, tiktokLoad.cmd) : nextState.run(navCmd);
  },

  OpenedPostInComposer: (
    $: AppUpdate<"OpenedPostInComposer">,
    { postId }: AppMsg<"OpenedPostInComposer">,
  ) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const found = workspace.posts.find((post) => post.id === postId);

    if (found === undefined) {
      return $.model;
    }

    const nextDraft = postToDraft(found, workspace.timezone, workspace.mediaAssets);
    const tiktokLoad = prepareTikTokCreatorInfoForDraft($.model, workspace, nextDraft, {
      forceReload: true,
    });

    const navCmd = AppNavigation.PublishPost.push({
      params: { postId: found.id, workspace: workspaceAddressOf($.model.snapshot, workspace) },
    }).pipe(Command.asNoop);

    const nextState = $.evolve({
      commandPaletteOpen: false,
      commandQuery: "",
      composerBaselineDraft: nextDraft,
      composerDraft: nextDraft,
      composerMediaVisibleCount: COMPOSER_MEDIA_PAGE_SIZE,
      composerPreviewPlatform: found.platforms[0] ?? null,
      composerSavedNotice: null,
      ...tiktokLoad.patch,
      openRowMenuId: null,
    });

    return tiktokLoad.cmd !== null ? nextState.run(navCmd, tiktokLoad.cmd) : nextState.run(navCmd);
  },

  OpenedReviewBatchPreview: ($: AppUpdate<"OpenedReviewBatchPreview">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);

    if (isLiveMutating($.model)) {
      const seq = $.model.nextSeq;
      const shareable = (["inReview", "draft"] as const).flatMap((status) =>
        workspace.posts
          .filter((post) => post.status === status)
          .toSorted((left, right) => compareScheduledOrder(left, right, "asc")),
      );
      const postIds = shareable.slice(0, maxReviewBatchPosts).map((post) => post.id);
      if (postIds.length === 0) {
        return $.evolve({
          commandPaletteOpen: false,
          commandQuery: "",
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            "Create or submit at least one post before sharing a review link",
            "info",
          ),
        });
      }

      return $.evolve({
        commandPaletteOpen: false,
        commandQuery: "",
        ...(postIds.length < shareable.length
          ? {
              nextSeq: seq + 1,
              toasts: appendToast(
                $.model.toasts,
                seq,
                `Sharing ${String(postIds.length)} of ${String(shareable.length)} posts`,
                "info",
                `A review link holds up to ${String(maxReviewBatchPosts)} posts: posts in review first, then drafts by date.`,
              ),
            }
          : {}),
      }).run(
        CreateReviewBatchCommand.make({
          postIds,
          title: `${workspace.name} Review Batch`,
          workspaceId: workspace.id,
        }).pipe(
          Command.map((res) =>
            AppMessage.ReviewBatchCreated({
              error: res.ok ? null : res.error,
              ok: res.ok,
              reviewUrl: res.ok ? res.data.reviewUrl : "",
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    const token = reviewTokenOf(workspace.reviewShareLink);
    if (token.length === 0) {
      const seq = $.model.nextSeq;

      return $.evolve({
        commandPaletteOpen: false,
        commandQuery: "",
        nextSeq: seq + 1,
        toasts: appendToast($.model.toasts, seq, "No review link available yet", "info"),
      });
    }

    return $.evolve({ commandPaletteOpen: false, commandQuery: "" }).run(
      AppNavigation.Review.push({
        params: { token },
      }).pipe(Command.asNoop),
    );
  },

  PickedNextQueueSlot: ($: AppUpdate<"PickedNextQueueSlot">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const editingPostId = $.model.composerDraft.editingPostId;
    const takenAt = workspace.posts
      .filter((post) => post.status === "scheduled" && post.id !== editingPostId)
      .map((post) => post.scheduledAt);
    const nextLocal = nextOpenQueueSlot(
      workspace.queueSlots ?? [],
      workspace.timezone,
      takenAt,
      Effect.runSync(Clock.currentTimeMillis),
    );
    if (nextLocal === null) {
      const seq = $.model.nextSeq;

      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast($.model.toasts, seq, "No open queue slot available", "info"),
      });
    }

    return $.evolve({
      composerDraft: applyComposerScheduledAt($.model.composerDraft, nextLocal, workspace.timezone),
      composerSavedNotice: null,
    });
  },

  PostSavedRemote: (
    $: AppUpdate<"PostSavedRemote">,
    { draft, error, ok, postId, status, workspaceId }: AppMsg<"PostSavedRemote">,
  ) => {
    const clearSaving =
      $.model.savingComposerWorkspaceId === workspaceId ? { savingComposerWorkspaceId: null } : {};
    if (!hasWorkspaceId($.model.snapshot, workspaceId)) {
      return Object.keys(clearSaving).length > 0 ? $.evolve(clearSaving) : $.model;
    }

    const isTargetActive = isTargetWorkspaceActive($.model, workspaceId);
    const seq = $.model.nextSeq;
    if (!ok || postId.length === 0) {
      if (!isTargetActive) {
        return Object.keys(clearSaving).length > 0 ? $.evolve(clearSaving) : $.model;
      }

      return $.evolve({
        ...clearSaving,
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Could not save post",
          "danger",
          error ?? "Server rejected this post.",
        ),
      });
    }

    const targetWorkspace = $.model.snapshot.workspaces.find((ws) => ws.id === workspaceId);
    const existingPost = targetWorkspace?.posts.find((item) => item.id === postId);
    const nextPost = buildSavedPostRecord({
      draft,
      existingPost,
      postId,
      seq,
      status,
      targetWorkspace,
    });

    if (status === "scheduled") {
      captureAppEvent("post_scheduled", {
        platformCount: draft.platforms.length,
        status,
      });
    }

    const nextSnapshot = updateWorkspaceById($.model.snapshot, workspaceId, (ws) => {
      const exists = ws.posts.some((item) => item.id === postId);
      const posts = exists
        ? ws.posts.map((item) => (item.id === postId ? nextPost : item))
        : [nextPost, ...ws.posts];

      return { ...ws, posts };
    });
    persistTargetWorkspaceIfLive($.model, nextSnapshot, workspaceId);

    const savedStatusLabel: Readonly<Record<"draft" | "inReview" | "scheduled", string>> = {
      draft: "Draft saved",
      inReview: "Sent for client review",
      scheduled: "Post scheduled",
    };
    const statusPhrase = savedStatusLabel[status];

    if (!isTargetActive) {
      return $.evolve({
        ...clearSaving,
        nextSeq: seq + 1,
        snapshot: nextSnapshot,
      });
    }

    const updatedTarget = nextSnapshot.workspaces.find((ws) => ws.id === workspaceId);
    const hydration =
      updatedTarget !== undefined && updatedTarget.id.length > 0
        ? allocateWorkspaceHydration($.model, updatedTarget.id)
        : undefined;
    const matchesCurrentDraft = isCurrentComposerDraftForPost($.model, postId);

    const nextState = $.evolve({
      ...clearSaving,
      pinnedPublishPostId: postId,
      ...(matchesCurrentDraft
        ? {
            composerBaselineDraft: {
              ...withoutApproval(draft),
              editingPostId: postId,
              pendingPostId: null,
            },
            composerDraft: {
              ...withoutApproval(
                continueFromSaved(
                  $.model.composerDraft,
                  draft,
                  editedAltTextOf(nextPost, targetWorkspace?.mediaAssets ?? []),
                ),
              ),
              editingPostId: postId,
              pendingPostId: null,
            },
            composerSavedNotice: `${statusPhrase}: "${nextPost.title}".`,
          }
        : {}),
      nextSeq: seq + 1,
      snapshot: nextSnapshot,
      toasts: appendToast($.model.toasts, seq, statusPhrase, "success", nextPost.title),
      ...(hydration !== undefined
        ? { workspaceHydrationSeq: hydration.workspaceHydrationSeq }
        : {}),
    });

    const cmds = [];
    if (
      matchesCurrentDraft &&
      $.model.route._tag === "PublishNew" &&
      targetWorkspace !== undefined
    ) {
      cmds.push(
        AppNavigation.PublishPost.replace({
          params: { postId, workspace: workspaceAddressOf($.model.snapshot, targetWorkspace) },
        }).pipe(Command.asNoop),
      );
    }
    if (updatedTarget !== undefined && hydration !== undefined) {
      cmds.push(makeHydrateWorkspaceCmd($.model, updatedTarget, hydration.hydrationSeq, false));
    }

    return cmds.length > 0 ? nextState.run(...cmds) : nextState;
  },

  PublicReviewDecisionCompleted: (
    $: AppUpdate<"PublicReviewDecisionCompleted">,
    {
      contentChanged,
      error,
      ok,
      postId,
      previousDecision,
      previousPostStatus,
      token,
    }: AppMsg<"PublicReviewDecisionCompleted">,
  ) => {
    const seq = $.model.nextSeq;

    if (ok) {
      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast($.model.toasts, seq, "Review decision recorded", "success"),
      });
    }

    const rolledBackPublicReview =
      $.model.publicReview !== null && $.model.publicReview.token === token
        ? {
            ...$.model.publicReview,
            decisions:
              previousDecision !== null
                ? $.model.publicReview.decisions.map((item) =>
                    item.postId === postId ? previousDecision : item,
                  )
                : $.model.publicReview.decisions.filter((item) => item.postId !== postId),
          }
        : $.model.publicReview;

    const rolledBackSnapshot = updateActiveWorkspace($.model.snapshot, (workspace) => ({
      ...workspace,
      posts:
        previousPostStatus !== undefined && previousPostStatus !== null
          ? workspace.posts.map((post) =>
              post.id === postId ? { ...post, status: previousPostStatus } : post,
            )
          : workspace.posts,
      reviewDecisions:
        previousDecision !== null
          ? workspace.reviewDecisions.map((item) =>
              item.postId === postId ? previousDecision : item,
            )
          : workspace.reviewDecisions.filter((item) => item.postId !== postId),
    }));

    const rolledBack = $.evolve({
      nextSeq: seq + 1,
      publicReview: rolledBackPublicReview,
      snapshot: rolledBackSnapshot,
      toasts: appendToast(
        $.model.toasts,
        seq,
        contentChanged === true ? "Not recorded" : "Action failed",
        "danger",
        error ?? "Could not record review decision.",
      ),
    });

    return contentChanged === true ? rolledBack.run(loadPublicReviewCmd(token)) : rolledBack;
  },

  PublicReviewLoaded: (
    $: AppUpdate<"PublicReviewLoaded">,
    { error, ok, posts, reviewBatchId, title, token }: AppMsg<"PublicReviewLoaded">,
  ) => {
    if ($.model.route._tag !== "Review" || $.model.route.params.token !== token) {
      return $.model;
    }

    const previous = $.model.publicReview?.token === token ? $.model.publicReview : null;
    const digestBefore = new Map(previous?.posts.map((post) => [post.id, post.contentDigest]));
    const digestNow = new Map(posts.map((post) => [post.id, post.contentDigest]));

    return $.evolve({
      publicReview: {
        // When the page loads again, a decision stays only on a post that is still the same.
        decisions: (previous?.decisions ?? []).filter(({ postId }) => {
          const digest = digestNow.get(postId);

          return digest !== undefined && digest === digestBefore.get(postId);
        }),
        error: ok ? null : (error ?? "Review link is invalid or expired."),
        loading: false,
        posts: [...posts],
        reviewBatchId,
        title,
        token,
      },
    });
  },

  RecordedReviewDecision: (
    $: AppUpdate<"RecordedReviewDecision">,
    { decision, postId }: AppMsg<"RecordedReviewDecision">,
  ) => {
    const reviewer = $.model.reviewerName.trim();
    const comment = $.model.reviewCommentDrafts[postId] ?? "";
    const activeWorkspace = activeWorkspaceOf($.model.snapshot);
    const previousDecision =
      ($.model.publicReview?.decisions ?? activeWorkspace.reviewDecisions).find(
        (item) => item.postId === postId,
      ) ?? null;
    const previousPostStatus =
      activeWorkspace.posts.find((post) => post.id === postId)?.status ?? null;
    const contentDigest = $.model.publicReview?.posts.find(
      (post) => post.id === postId,
    )?.contentDigest;
    const publicToken =
      isLiveMutating($.model) && $.model.route._tag === "Review"
        ? $.model.route.params.token
        : undefined;

    // The page shows no content for this post, so there is nothing to decide on.
    if (publicToken !== undefined && contentDigest === undefined) {
      return $.model;
    }

    if (decision === "approved") {
      captureAppEvent("review_batch_approved", { postId });
    }

    const nextDecision: SampleReviewDecision = {
      comment,
      decidedAt: isLiveMutating($.model) ? formatTodayUtcLabel() : "Dec 16, 2026",
      decision,
      postId,
      reviewerName: reviewer,
    };

    const nextPublicReview =
      $.model.publicReview !== null
        ? {
            ...$.model.publicReview,
            decisions: upsertReviewDecision($.model.publicReview.decisions, nextDecision),
          }
        : null;

    const next = $.evolve({
      publicReview: nextPublicReview,
      snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
        ...workspace,
        posts: applyApprovedReviewPostStatus(workspace.posts, postId, decision),
        reviewDecisions: upsertReviewDecision(workspace.reviewDecisions, nextDecision),
      })),
    });

    if (publicToken !== undefined && contentDigest !== undefined) {
      return next.run(
        buildPublicReviewDecisionCommand({
          comment,
          contentDigest,
          decision,
          postId,
          previousDecision,
          previousPostStatus,
          reviewerName: reviewer,
          token: publicToken,
        }),
      );
    }

    return next;
  },

  RemovedXLinksForCloud: ($: AppUpdate<"RemovedXLinksForCloud">) => {
    const draft = $.model.composerDraft;
    const stripped = stripXLinksForCloud(draft);
    const seq = $.model.nextSeq;
    const keepSharedFollowUp = hasOwnXFollowUp(draft) || hasOtherThreadPlatform(draft);

    return $.evolve({
      composerDraft: {
        ...draft,
        // Preserve shared threadFollowUp when X already has its own reply override or another thread platform is selected.
        ...(keepSharedFollowUp
          ? { xThreadFollowUpOverride: stripped.replyText }
          : { threadFollowUp: stripped.replyText, xThreadFollowUpOverride: null }),
        xLinkCapConfirmed: false,
        xOverrideText: stripped.cleanedText,
      },
      nextSeq: seq + 1,
      toasts: appendToast(
        $.model.toasts,
        seq,
        "Removed outbound links from X copy",
        "info",
        "Links remain intact on your other selected connections.",
      ),
    });
  },

  RequestedComposerDismiss: ($: AppUpdate<"RequestedComposerDismiss">) => dismissComposerOrWarn($),

  ResetPublishDisplay: ($: AppUpdate<"ResetPublishDisplay">) => {
    const next = $.evolve({
      pinnedPublishPostId: null,
      publishDensity: "cards" as const,
      publishDisplayProps: [...defaultPublishDisplayProps],
      publishShowPublished: true,
      publishSort: "soonest" as const,
      publishViewMode: "list" as const,
      publishVisibleCount: PUBLISH_PAGE_SIZE,
    });

    if ($.model.publishViewMode !== "list") {
      const workspace = activeWorkspaceOf($.model.snapshot);

      return next.run(
        AppNavigation.Publish.replace({
          params: { workspace: workspaceAddressOf($.model.snapshot, workspace) },
          search: { view: "list" },
        }).pipe(Command.asNoop),
      );
    }

    return next;
  },

  RetriedFailedPost: (
    $: AppUpdate<"RetriedFailedPost">,
    { postId }: AppMsg<"RetriedFailedPost">,
  ) => {
    const seq = $.model.nextSeq;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const target = workspace.posts.find((item) => item.id === postId);
    if (target?.canRetry === false) {
      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Delivery unconfirmed",
          "warning",
          "Check the platform before reposting to avoid duplicates.",
        ),
      });
    }
    const nowMs = Effect.runSync(Clock.currentTimeMillis);
    const nowUtc = DateTime.makeUnsafe(nowMs);
    const nowIso = DateTime.formatIso(nowUtc);

    const next = $.evolve({
      nextSeq: seq + 1,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        posts: ws.posts.map((post) =>
          post.id === postId
            ? {
                ...post,
                dayOfWeek: dayOfWeekInZone(nowUtc, ws.timezone),
                draftPreservedOnFailure: false,
                failureReason: null,
                scheduledAt: nowIso,
                scheduledAtLabel: formatDateTimeInZone(nowUtc, ws.timezone),
                sortOrder: nowMs,
                status: "scheduled" as const,
              }
            : post,
        ),
      })),
      toasts: appendToast($.model.toasts, seq, "Post re-queued for publishing", "success"),
    });

    if (isLiveMutating($.model) && target !== undefined) {
      return next.run(
        RetryPostCommand.make({
          postId: target.id,
          timeZone: workspace.timezone,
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

  ReviewBatchCreated: (
    $: AppUpdate<"ReviewBatchCreated">,
    { error, ok, reviewUrl, workspaceId }: AppMsg<"ReviewBatchCreated">,
  ) => {
    if (!hasWorkspaceId($.model.snapshot, workspaceId)) {
      return $.model;
    }

    const isTargetActive = isTargetWorkspaceActive($.model, workspaceId);
    const seq = $.model.nextSeq;
    if (!ok || reviewUrl.length === 0) {
      if (!isTargetActive) {
        return $.model;
      }

      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Could not create review link",
          "danger",
          error ?? "Server rejected review batch creation.",
        ),
      });
    }

    const nextSnap = updateWorkspaceById($.model.snapshot, workspaceId, (ws) => ({
      ...ws,
      reviewShareLink: reviewUrl,
    }));
    persistTargetWorkspaceIfLive($.model, nextSnap, workspaceId);

    if (isTargetActive) {
      copyTextSafely(reviewUrl);
    }

    return $.evolve({
      ...(isTargetActive
        ? {
            nextSeq: seq + 1,
            toasts: appendToast(
              $.model.toasts,
              seq,
              "Review link created & copied",
              "success",
              reviewUrl,
            ),
          }
        : {}),
      snapshot: nextSnap,
    });
  },

  SavedComposerPost: (
    $: AppUpdate<"SavedComposerPost">,
    { status }: AppMsg<"SavedComposerPost">,
  ) => {
    const draft = $.model.composerDraft;
    const workspace = activeWorkspaceOf($.model.snapshot);
    const xBilling = {
      billingEnabled: $.model.serverBillingEnabled ?? workspace.planTier !== "selfHosted",
      tier: workspace.planTier,
      xBillingMode: workspace.xBillingMode,
    };
    const xLinkPostsBlockedOnCloud = isXLinkPostBlocked(xBilling);

    if (status !== "draft") {
      const activeTikTok = resolveActiveTikTokCreatorInfo($.model, workspace, draft);
      const evaluation = evaluateComposerDraft(
        draft,
        workspace.mediaAssets,
        xLinkPostsBlockedOnCloud,
        activeConnections(workspace),
        isYouTubeFirstCommentEnabled($.model.oauthProviders),
        isXPostingUnavailableOnPlan(xBilling),
        activeTikTok.creatorInfo,
        {
          isLiveMode: isLiveMutating($.model),
          tiktokCreatorInfoError: activeTikTok.creatorInfoError,
          tiktokCreatorInfoStatus: activeTikTok.creatorInfoStatus,
        },
      );

      if (evaluation.hasBlockingIssues) {
        const seq = $.model.nextSeq;

        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast(
            $.model.toasts,
            seq,
            resolveBlockedComposerToastTitle(evaluation, xLinkPostsBlockedOnCloud),
            "danger",
          ),
        });
      }
    }

    let validatedScheduleIso: string | null = null;
    let normalizedDraft = draft;
    if (status === "scheduled") {
      const scheduleValidation = validateScheduleForPublish({
        scheduledAt: draft.scheduledAt,
        ...(draft.scheduledAtLocal !== undefined
          ? { scheduledAtLocal: draft.scheduledAtLocal }
          : {}),
        timeZone: workspace.timezone,
      });

      if (!scheduleValidation.ok) {
        const seq = $.model.nextSeq;

        return $.evolve({
          nextSeq: seq + 1,
          toasts: appendToast($.model.toasts, seq, scheduleValidation.message, "danger"),
        });
      }

      validatedScheduleIso = scheduleValidation.isoUtc;
      normalizedDraft = {
        ...draft,
        dayOfWeek: dayOfWeekInZone(scheduleValidation.utc, workspace.timezone),
        scheduledAt: validatedScheduleIso,
        scheduledAtLabel: formatDateTimeInZone(scheduleValidation.utc, workspace.timezone),
        scheduledAtLocal: utcToLocalDateTimeInput(scheduleValidation.utc, workspace.timezone),
      };
    }

    if (isLiveMutating($.model)) {
      if ($.model.savingComposerWorkspaceId === workspace.id) {
        return $.model;
      }

      const rpcMode = rpcModeForStatus(status);
      const {
        allocated,
        draft: draftWithPendingId,
        pendingPostId,
      } = allocateLivePostDraft(normalizedDraft, $.model.nextSeq);
      const editingPost = workspace.posts.find(
        (item) => item.id === draftWithPendingId.editingPostId,
      );
      const draftToSave = resolveDraftToSave(draftWithPendingId, workspace, editingPost);
      const altTextByMediaId = collectPostAltTextByMediaId(
        draftToSave.mediaIds,
        workspace.mediaAssets,
        draftToSave.altTextByMediaId,
      );
      const title = resolveSaveCommandTitle(draftWithPendingId, editingPost);

      return $.evolve({
        composerDraft: draftWithPendingId,
        composerSavedNotice: null,
        ...(allocated ? { nextSeq: $.model.nextSeq + 1 } : {}),
        savingComposerWorkspaceId: workspace.id,
      }).run(
        SavePostCommand.make(
          buildSavePostCommandArgs({
            altTextByMediaId,
            approvedRevision:
              rpcMode === "schedule"
                ? unchangedApprovedRevision(
                    draftWithPendingId,
                    $.model.composerBaselineDraft,
                    activeConnections(workspace),
                  )
                : undefined,
            connections: activeConnections(workspace),
            editingPostId: draftWithPendingId.editingPostId,
            existingTargetIdByKey: openedTargetIds(draftWithPendingId, editingPost),
            firstComment: draftWithPendingId.firstComment,
            instagramFormat: draftWithPendingId.instagramFormat,
            loadedSettings: draftWithPendingId.loadedSettings,
            mediaIds: draftWithPendingId.mediaIds,
            mode: rpcMode,
            pendingPostId,
            platforms: draftWithPendingId.platforms,
            preservedParts: draftWithPendingId.preservedParts,
            scheduledAt: status === "scheduled" ? validatedScheduleIso : null,
            targetFirstComments: draftWithPendingId.targetFirstComments,
            text: draftWithPendingId.text,
            threadFollowUp: draftWithPendingId.threadFollowUp,
            threadsOptions: draftWithPendingId.threadsOptions,
            tiktokMode: draftWithPendingId.tiktokMode,
            tiktokOptions: draftWithPendingId.tiktokOptions,
            timeZone: workspace.timezone,
            title,
            workspaceId: workspace.id,
            xOverrideText: draftWithPendingId.xOverrideText,
            xThreadFollowUpOverride: draftWithPendingId.xThreadFollowUpOverride ?? null,
            youtubeOptions: draftWithPendingId.youtubeOptions,
          }),
        ).pipe(
          Command.map((res) =>
            AppMessage.PostSavedRemote({
              draft: draftToSave,
              error: res.ok ? null : res.error,
              ok: res.ok,
              postId: res.ok ? res.data.postId : "",
              status,
              workspaceId: workspace.id,
            }),
          ),
        ),
      );
    }

    const seq = $.model.nextSeq;
    const postId = normalizedDraft.editingPostId ?? `post_custom_${String(seq)}`;
    const existingPost = workspace.posts.find((item) => item.id === postId);
    const nextAltTextByMediaId = collectPostAltTextByMediaId(
      normalizedDraft.mediaIds,
      workspace.mediaAssets,
      normalizedDraft.altTextByMediaId,
      existingPost?.altTextByMediaId,
    );
    const nextScheduledAt =
      status === "scheduled" ? validatedScheduleIso : (existingPost?.scheduledAt ?? null);
    const nextScheduledMs = scheduledEpochMsOf(nextScheduledAt);

    const nextTargetFirstComments = filterTargetFirstCommentsForPlatforms(
      normalizedDraft.platforms,
      normalizedDraft.targetFirstComments,
    );

    // Preserve existing metadata (`linkedAdCampaignId`, `liveVerified`, `liveVerifiedNote`) on edit!
    const nextPost: SamplePost = {
      ...(nextAltTextByMediaId !== undefined ? { altTextByMediaId: nextAltTextByMediaId } : {}),
      dayOfWeek:
        nextScheduledAt !== null
          ? dayOfWeekInZone(nextScheduledAt, workspace.timezone, normalizedDraft.dayOfWeek)
          : (existingPost?.dayOfWeek ?? normalizedDraft.dayOfWeek),
      draftPreservedOnFailure: false,
      failureReason: null,
      firstComment: nextTargetFirstComments?.[0]?.firstComment ?? normalizedDraft.firstComment,
      id: postId,
      instagramFormat: normalizedDraft.instagramFormat,
      linkedAdCampaignId: existingPost?.linkedAdCampaignId ?? null,
      liveVerified: existingPost?.liveVerified ?? false,
      liveVerifiedNote: existingPost?.liveVerifiedNote ?? null,
      mediaIds: [...normalizedDraft.mediaIds],
      platforms: [...normalizedDraft.platforms],
      ...(normalizedDraft.preservedParts !== undefined
        ? { preservedParts: normalizedDraft.preservedParts }
        : {}),
      scheduledAt: nextScheduledAt,
      scheduledAtLabel:
        nextScheduledAt !== null
          ? formatDateTimeInZone(nextScheduledAt, workspace.timezone)
          : "Draft",
      sortOrder: nextScheduledMs ?? existingPost?.sortOrder ?? 202612181000 + seq,
      status,
      ...(nextTargetFirstComments !== undefined
        ? { targetFirstComments: [...nextTargetFirstComments] }
        : {}),
      text: normalizedDraft.text,
      threadFollowUp: normalizedDraft.threadFollowUp,
      tiktokMode: normalizedDraft.tiktokMode,
      ...networkOptionsOf(normalizedDraft),
      ...resolveSavedPostTitleFields(normalizedDraft, existingPost, false),
      xOverrideText: normalizedDraft.xOverrideText,
      ...(normalizedDraft.xThreadFollowUpOverride !== undefined &&
      normalizedDraft.xThreadFollowUpOverride !== null
        ? { xThreadFollowUpOverride: normalizedDraft.xThreadFollowUpOverride }
        : {}),
    };

    if (status === "scheduled") {
      captureAppEvent("post_scheduled", {
        platformCount: normalizedDraft.platforms.length,
        status,
      });
    }

    const nextSnapshot = updateActiveWorkspace($.model.snapshot, (ws) => {
      const exists = ws.posts.some((item) => item.id === postId);
      const posts = exists
        ? ws.posts.map((item) => (item.id === postId ? nextPost : item))
        : [nextPost, ...ws.posts];

      return { ...ws, posts };
    });

    const savedStatusLabel: Readonly<Record<"draft" | "inReview" | "scheduled", string>> = {
      draft: "Draft saved",
      inReview: "Sent for client review",
      scheduled: "Post scheduled",
    };
    const statusPhrase = savedStatusLabel[status];

    const savedDraft = { ...normalizedDraft, editingPostId: postId };
    const nextState = $.evolve({
      composerBaselineDraft: savedDraft,
      composerDraft: savedDraft,
      composerSavedNotice: `${statusPhrase}: "${nextPost.title}".`,
      nextSeq: seq + 1,
      pinnedPublishPostId: postId,
      snapshot: nextSnapshot,
      toasts: appendToast($.model.toasts, seq, statusPhrase, "success", nextPost.title),
    });

    return $.model.route._tag === "PublishNew"
      ? nextState.run(
          AppNavigation.PublishPost.replace({
            params: { postId, workspace: workspaceAddressOf($.model.snapshot, workspace) },
          }).pipe(Command.asNoop),
        )
      : nextState;
  },

  SteppedCalendarPeriod: (
    $: AppUpdate<"SteppedCalendarPeriod">,
    { delta }: AppMsg<"SteppedCalendarPeriod">,
  ) =>
    $.evolve({
      calendarPeriodOffset: delta === 0 ? 0 : $.model.calendarPeriodOffset + delta,
    }),

  ToggledComposerMedia: (
    $: AppUpdate<"ToggledComposerMedia">,
    { mediaId }: AppMsg<"ToggledComposerMedia">,
  ) => {
    const current = $.model.composerDraft.mediaIds;
    const nextMediaIds = current.includes(mediaId)
      ? current.filter((item) => item !== mediaId)
      : [...current, mediaId];

    return $.evolve({
      composerDraft: {
        ...withLibraryAltText($.model.composerDraft, mediaId),
        mediaIds: nextMediaIds,
      },
      composerSavedNotice: null,
    });
  },

  RetriedTikTokCreatorInfo: ($: AppUpdate<"RetriedTikTokCreatorInfo">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const tiktokLoad = prepareTikTokCreatorInfoForDraft($.model, workspace, $.model.composerDraft, {
      forceReload: true,
    });
    const nextState = $.evolve(tiktokLoad.patch);

    return tiktokLoad.cmd !== null ? nextState.run(tiktokLoad.cmd) : nextState;
  },

  TikTokCreatorInfoLoaded: (
    $: AppUpdate<"TikTokCreatorInfoLoaded">,
    { creatorInfo, error, ok, socialAccountId, workspaceId }: AppMsg<"TikTokCreatorInfoLoaded">,
  ) => {
    const activeTikTokId = resolveMatchingActiveTikTokAccountId(
      $.model,
      workspaceId,
      socialAccountId,
    );
    if (activeTikTokId === null) {
      return $.model;
    }

    const failed = ok === false;

    return $.evolve({
      composerTikTokCreatorInfo: creatorInfo,
      composerTikTokCreatorInfoAccountId: activeTikTokId,
      composerTikTokCreatorInfoError: failed
        ? (error ?? "Unable to load TikTok creator info")
        : null,
      composerTikTokCreatorInfoStatus: failed ? ("error" as const) : ("loaded" as const),
    });
  },

  ToggledComposerPlatform: (
    $: AppUpdate<"ToggledComposerPlatform">,
    { platform }: AppMsg<"ToggledComposerPlatform">,
  ) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const current = $.model.composerDraft.platforms;
    const isSelected = current.includes(platform);

    // Guard unconnected platform toggle-on
    if (!isSelected && !activeConnections(workspace).some((item) => item.platform === platform)) {
      const seq = $.model.nextSeq;

      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          `Connect ${platform} first in Settings → Connections`,
          "info",
        ),
      });
    }

    const nextPlatforms = isSelected
      ? current.filter((item) => item !== platform)
      : [...current, platform];
    const nextDraft = { ...$.model.composerDraft, platforms: nextPlatforms };
    const tiktokLoad =
      platform === "tiktok"
        ? prepareTikTokCreatorInfoForDraft($.model, workspace, nextDraft, {
            forceReload: !isSelected,
          })
        : { cmd: null, patch: {} };

    const nextState = $.evolve({
      composerDraft: nextDraft,
      composerSavedNotice: null,
      ...tiktokLoad.patch,
    });

    return tiktokLoad.cmd !== null ? nextState.run(tiktokLoad.cmd) : nextState;
  },

  ToggledComposerXLinkCap: (
    $: AppUpdate<"ToggledComposerXLinkCap">,
    { confirmed }: AppMsg<"ToggledComposerXLinkCap">,
  ) =>
    $.evolve({
      composerDraft: { ...$.model.composerDraft, xLinkCapConfirmed: confirmed },
    }),

  ToggledPublishDisplayProp: (
    $: AppUpdate<"ToggledPublishDisplayProp">,
    { propId }: AppMsg<"ToggledPublishDisplayProp">,
  ) => $.evolve({ publishDisplayProps: toggleDisplayProp($.model.publishDisplayProps, propId) }),

  ToggledPublishShowPublished: (
    $: AppUpdate<"ToggledPublishShowPublished">,
    { show }: AppMsg<"ToggledPublishShowPublished">,
  ) =>
    $.evolve({
      pinnedPublishPostId: null,
      publishShowPublished: show,
      publishVisibleCount: PUBLISH_PAGE_SIZE,
    }),

  RemovedQueueSlot: (
    $: AppUpdate<"RemovedQueueSlot">,
    { dayOfWeek, time }: AppMsg<"RemovedQueueSlot">,
  ) => {
    const nextSlots = (activeWorkspaceOf($.model.snapshot).queueSlots ?? []).filter(
      (slot) => !(slot.dayOfWeek === dayOfWeek && slot.time === time),
    );

    return commitQueueSlots(
      $,
      nextSlots,
      { add: [], remove: [{ dayOfWeek, time }] },
      `Removed queue slot (${time})`,
      "info",
    );
  },

  ReviewedPost: ($: AppUpdate<"ReviewedPost">, { decision, postId }: AppMsg<"ReviewedPost">) => {
    const workspace = activeWorkspaceOf($.model.snapshot);
    const reviewerName = $.model.snapshot.account.name || "Workspace Reviewer";
    const seq = $.model.nextSeq;
    const revision = workspace.posts.find((post) => post.id === postId)?.reviewContent?.revision;

    if (isLiveMutating($.model) && revision === undefined) {
      return $.evolve({
        nextSeq: seq + 1,
        toasts: appendToast(
          $.model.toasts,
          seq,
          "Not recorded",
          "danger",
          "The latest version of this post isn't loaded yet. Reload the page, then decide.",
        ),
      });
    }
    const nextStatus = decision === "approved" ? ("approved" as const) : ("draft" as const);
    const fallbackLabel = nextStatus === "approved" ? "Not scheduled" : "Draft";
    const toastTitle =
      decision === "approved" ? "Post approved for scheduling" : "Returned post to draft";

    const next = $.evolve({
      nextSeq: seq + 1,
      openRowMenuId: null,
      snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
        ...ws,
        posts: ws.posts.map((post) =>
          post.id === postId
            ? {
                ...post,
                scheduledAtLabel:
                  post.scheduledAt !== undefined && post.scheduledAt !== null
                    ? post.scheduledAtLabel
                    : fallbackLabel,
                status: nextStatus,
              }
            : post,
        ),
      })),
      toasts: appendToast($.model.toasts, seq, toastTitle, "success"),
    });

    return isLiveMutating($.model) && revision !== undefined
      ? next.run(
          ReviewPostCommand.make({
            comment: null,
            decision,
            postId,
            reviewerName,
            revision,
            workspaceId: workspace.id,
          }).pipe(Command.map((res) => mapRemoteAction(res))),
        )
      : next;
  },

  RevokedReviewBatch: (
    $: AppUpdate<"RevokedReviewBatch">,
    { reviewBatchId }: AppMsg<"RevokedReviewBatch">,
  ) => {
    const workspaceId = activeWorkspaceOf($.model.snapshot).id;
    const nextSnapshot = updateActiveWorkspace($.model.snapshot, (ws) => ({
      ...ws,
      reviewBatches: (ws.reviewBatches ?? []).map((batch) =>
        batch.id === reviewBatchId ? { ...batch, status: "revoked" as const } : batch,
      ),
    }));
    const next = $.evolve({
      nextSeq: $.model.nextSeq + 1,
      snapshot: nextSnapshot,
      toasts: appendToast($.model.toasts, $.model.nextSeq, "Review batch link revoked", "info"),
    });

    return isLiveMutating($.model)
      ? next.run(
          RevokeReviewBatchCommand.make({ reviewBatchId, workspaceId }).pipe(
            Command.map((res) => mapRemoteAction(res)),
          ),
        )
      : next;
  },
};
