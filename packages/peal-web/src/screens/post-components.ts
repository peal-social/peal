import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Maximize2, Trash2 } from "lucide";
import { RequestId } from "peal-domain-publishing/Approval/Request.id";
import { type Listed, type PostRow } from "peal-domain-publishing/Post/PostIndex";
import type { PostState, Written } from "peal-domain-publishing/Post/PostState";
import type { Status as TargetStatus } from "peal-domain-publishing/Post/Target";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { TimeZone, zoneOf } from "peal-domain-shared/TimeZone";
import { LocalDate, LocalTime } from "peal-domain-shared/WallClock";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { Platform } from "peal-domain-social-accounts/Platform";
import type { CollectionIcon } from "#collection/icons";
import { parseFilters, type FacetSpec, type FilterRule } from "#collection/model";
import { evaluatePostGuidance } from "#editor/composer-rules";
import { ComposerDialogShell } from "#editor/ComposerDialogShell";
import { ComposerMediaPicker, ComposerMediaStrip } from "#editor/ComposerMediaPicker";
import { ComposerPillPicker } from "#editor/ComposerPillPicker";
import { ComposerRulesPopover, type ComposerRuleItem } from "#editor/ComposerRulesPopover";
import { LazyRichEditor } from "#editor/lazy";
import { ScheduleDateTimePicker } from "#editor/ScheduleDateTimePicker";
import { ChannelMark } from "#lib/brand-logos";
import { pad2 } from "#lib/calendar";
import { cn } from "#lib/cn";
import { t, type MessageKey } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatDateTime, formatShortDate } from "#lib/intl-cache";
import { channelSummaryOf, shortEntityCode } from "#lib/platforms";
import { PostPreviewProvider, PublishingUI } from "#sync/domain";
import {
  DenialTagSchema,
  extractDenialTagFromFailure,
  extractQueryDenialTag,
  isRejectionQueryCause,
} from "#sync/refusals";
import { Alert } from "#ui/alert";
import { Badge, BadgeDot } from "#ui/badge";
import { Button } from "#ui/button";
import { Separator } from "#ui/separator";
import { Switch } from "#ui/switch";
import { Textarea } from "#ui/textarea";

export const statusOrder: ReadonlyArray<Listed> = [
  "pendingApproval",
  "scheduled",
  "draft",
  "publishing",
  "finished",
  "cancelled",
];

export interface StatusDisplay {
  readonly label: string;
  readonly color: string;
}

export const statusMeta: Readonly<Record<Listed, StatusDisplay>> = {
  pendingApproval: { label: t("posts.status.approval"), color: "#e5a93c" },
  scheduled: { label: t("posts.status.scheduled"), color: "#5874ff" },
  draft: { label: t("posts.status.draft"), color: "#9699a3" },
  publishing: { label: t("posts.status.publishing"), color: "#5874ff" },
  finished: { label: t("posts.status.published"), color: "#36b37e" },
  cancelled: { label: t("posts.status.cancelled"), color: "#9699a3" },
};

export const targetStatusKey: Readonly<Record<TargetStatus["_tag"], MessageKey>> = {
  Pending: "posts.targetStatus.Pending",
  Publishing: "posts.targetStatus.Publishing",
  Published: "posts.targetStatus.Published",
  Failed: "posts.targetStatus.Failed",
  Unconfirmed: "posts.targetStatus.Unconfirmed",
  Cancelled: "posts.targetStatus.Cancelled",
};

const finishedStatusDisplay = (result: string | null | undefined): StatusDisplay => {
  if (result === "failed" || result === "unconfirmed") {
    return { label: t("posts.status.failed"), color: "#e5484d" };
  }
  if (result === "published") {
    return { label: t("posts.status.published"), color: "#36b37e" };
  }
  return { label: t("posts.status.finished"), color: "#36b37e" };
};

export const displayStatusOf = (row: PostRow): StatusDisplay =>
  row.status === "finished" ? finishedStatusDisplay(row.result) : statusMeta[row.status];

export const displayStatusOfWritten = (status: Written["status"]): StatusDisplay =>
  Match.valueTags(status, {
    PendingApproval: () => statusMeta.pendingApproval,
    Scheduled: () => statusMeta.scheduled,
    Draft: () => statusMeta.draft,
    Publishing: () => statusMeta.publishing,
    Finished: ({ result }) => finishedStatusDisplay(result),
    Cancelled: () => statusMeta.cancelled,
  });

export const titleOfRow = (row: PostRow): string => {
  const first = (row.firstLine ?? "").trim();
  return first === "" ? t("posts.untitled") : first;
};

const PostRejectionTagSchema = Schema.Literals([
  "MissingPermission",
  "InvalidTransition",
  "ApprovalChanged",
  "NoSocialAccounts",
  "ScheduleInPast",
  "EmptyPart",
]);
type PostRejectionTag = typeof PostRejectionTagSchema.Type;

const PostFailureSchema = Schema.Union([
  Schema.TaggedStruct("Denied", {}),
  Schema.TaggedStruct("Rejected", {
    rejection: Schema.Struct({ _tag: PostRejectionTagSchema }),
  }),
]);

const decodePostFailure = Schema.decodeUnknownOption(PostFailureSchema);

const postRejectionMessages = {
  MissingPermission: t("posts.error.permission"),
  InvalidTransition: t("posts.error.invalidTransition"),
  ApprovalChanged: t("posts.error.invalidTransition"),
  NoSocialAccounts: t("posts.composer.missingChannels"),
  ScheduleInPast: t("posts.composer.invalidSchedule"),
  EmptyPart: t("posts.composer.emptyBody"),
} satisfies Record<PostRejectionTag, string>;

export const formatPostDomainError = <E>(failure: E): string => {
  const decoded = decodePostFailure(failure);
  if (Option.isNone(decoded)) {
    return t("posts.error.action");
  }
  return Match.valueTags(decoded.value, {
    Denied: () => t("posts.error.permission"),
    Rejected: ({ rejection }) => postRejectionMessages[rejection._tag],
  });
};

export const detectBrowserTimeZone = (): TimeZone => {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const decoded = Schema.decodeOption(TimeZone)(resolved);
    if (Option.isSome(decoded)) {
      return decoded.value;
    }
  } catch {
    // Fall back to UTC below.
  }
  return TimeZone.make("UTC");
};

const BLOG_ONLY_PLATFORMS: ReadonlySet<string> = new Set([
  "wordpress",
  "wordpressCom",
  "devto",
  "hashnode",
]);

export const activeChannelsOfRoster = (
  roster: Readonly<Record<string, RosterEntry>>,
): ReadonlyArray<{
  readonly id: SocialAccountId;
  readonly label: string;
  readonly color: string;
  readonly platform: Platform | null;
}> =>
  Object.entries(roster)
    .filter(
      ([, entry]) =>
        entry.status !== "disabled" &&
        entry.status !== "pending" &&
        !BLOG_ONLY_PLATFORMS.has(entry.platform),
    )
    .map(([id]) => {
      const summary = channelSummaryOf(id, roster);
      return {
        id: SocialAccountId.make(id),
        label: summary.label,
        color: summary.color,
        platform: summary.platform,
      };
    })
    .toSorted((a, b) => a.label.localeCompare(b.label));

export const rosterSummaryMapOf = (
  roster: Readonly<Record<string, RosterEntry>>,
): Readonly<
  Record<
    string,
    { readonly label: string; readonly color: string; readonly platform: Platform | null }
  >
> => Object.fromEntries(Object.keys(roster).map((id) => [id, channelSummaryOf(id, roster)]));

export const channelOptionsOfPosts = (
  rows: ReadonlyArray<PostRow>,
  roster: Readonly<Record<string, RosterEntry>>,
  extraIds: ReadonlyArray<string> = [],
): ReadonlyArray<{ readonly id: string; readonly label: string; readonly color: string }> => {
  const ids = new Set<string>(Object.keys(roster));
  for (const row of rows) {
    for (const id of row.socialAccountIds) {
      ids.add(id);
    }
  }
  for (const id of extraIds) {
    ids.add(id);
  }
  return [...ids]
    .map((id) => {
      const summary = channelSummaryOf(id, roster);
      return { id, label: summary.label, color: summary.color };
    })
    .toSorted((a, b) => a.label.localeCompare(b.label));
};

const statusUrlFacet: FacetSpec<PostRow> & { readonly icon: CollectionIcon } = {
  id: "status",
  label: t("posts.facet.status"),
  icon: "status",
  options: statusOrder.map((key) => ({
    value: key,
    label: statusMeta[key].label,
    color: statusMeta[key].color,
  })),
  extract: (row) => [row.status],
};

export const buildPostFacets = (
  rows: ReadonlyArray<PostRow>,
  roster: Readonly<Record<string, RosterEntry>>,
  rules: ReadonlyArray<FilterRule>,
): ReadonlyArray<FacetSpec<PostRow> & { readonly icon: CollectionIcon }> => {
  const ruleChannelIds = rules
    .filter((rule) => rule.facet === "channel")
    .flatMap((rule) => rule.values);
  const channelOptions = channelOptionsOfPosts(rows, roster, ruleChannelIds).map((opt) => ({
    value: opt.id,
    label: opt.label,
    color: opt.color,
  }));
  return [
    statusUrlFacet,
    ...(channelOptions.length > 0
      ? [
          {
            id: "channel",
            label: t("posts.facet.channel"),
            icon: "channel" as const,
            options: channelOptions,
            extract: (row: PostRow) => row.socialAccountIds,
          },
        ]
      : []),
  ];
};

const safeDecodeSegment = (raw: string): string => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

/**
 * Parses URL `?filter=` preserving both known `status` rules and dynamic
 * `channel:is:<socialAccountId>` / `channel:is_not:<socialAccountId>` rules
 * before `SocialAccountsUI.Roster` finishes loading.
 */
export const parsePostUrlFilters = (raw: string | null | undefined): ReadonlyArray<FilterRule> => {
  if (raw === undefined || raw === null || raw.trim() === "") {
    return [];
  }
  const rules: Array<FilterRule> = [];
  const seenFacets = new Set<string>();
  for (const rawSegment of raw.split(";")) {
    const segment = rawSegment.trim();
    if (segment === "") {
      continue;
    }
    if (segment.startsWith("channel:")) {
      if (seenFacets.has("channel")) {
        continue;
      }
      const pieces = segment.split(":");
      if (pieces.length !== 3) {
        continue;
      }
      const [facet, op, rawValues] = pieces;
      if (facet !== "channel" || (op !== "is" && op !== "is_not") || rawValues === undefined) {
        continue;
      }
      const values = [
        ...new Set(
          rawValues
            .split(",")
            .map((value) => safeDecodeSegment(value.trim()))
            .filter((value) => value !== ""),
        ),
      ];
      if (values.length > 0) {
        seenFacets.add("channel");
        rules.push({ facet: "channel", operator: op, values });
      }
      continue;
    }
    for (const rule of parseFilters(segment, [statusUrlFacet])) {
      if (!seenFacets.has(rule.facet)) {
        seenFacets.add(rule.facet);
        rules.push(rule);
      }
    }
  }
  return rules;
};

export const parseWallClockInput = (
  raw: string,
): { readonly date: LocalDate; readonly time: LocalTime } | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/u.exec(raw.trim());
  if (match === null) {
    return null;
  }
  const date = Schema.decodeOption(LocalDate)({
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  });
  const time = Schema.decodeOption(LocalTime)({
    hour: Number(match[4]),
    minute: Number(match[5]),
  });
  return Option.isSome(date) && Option.isSome(time) ? { date: date.value, time: time.value } : null;
};

export const sameStringSet = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
  a.length === b.length && a.every((item) => b.includes(item));

export const DefaultScheduleSlotCommand = Command.make("peal/posts/DefaultScheduleSlot", {}, () =>
  Effect.map(DateTime.now, (now) => {
    const timeZone = detectBrowserTimeZone();
    const oneHourLater = DateTime.add(now, { hours: 1 });
    const zoned = DateTime.setZone(oneHourLater, zoneOf(timeZone));
    const parts = DateTime.toParts(zoned);
    return {
      dateTimeLocal: `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}T${pad2(parts.hour)}:${pad2(parts.minute)}`,
      timeZone,
    };
  }),
);

export const NewDraftIdentifiersCommand = Command.make(
  "peal/posts/NewDraftIdentifiers",
  { args: { targetCount: Schema.Int } },
  ({ targetCount }) =>
    Effect.sync(() => ({
      postId: PostId.make(SecureRandom.uuidV4Unsafe()),
      targetIds: Array.from({ length: targetCount }, () =>
        PostTargetId.make(SecureRandom.uuidV4Unsafe()),
      ),
      timeZone: detectBrowserTimeZone(),
    })),
);

export const ChannelChoiceSchema = Schema.Struct({
  id: SocialAccountId,
  label: Schema.String,
  color: Schema.String,
  platform: Schema.NullOr(Platform),
});

export const RosterSummarySchema = Schema.Struct({
  label: Schema.String,
  color: Schema.String,
  platform: Schema.NullOr(Platform),
});

const DraftSnapshotSchema = Schema.Struct({
  body: Schema.String,
  channelIds: Schema.Array(SocialAccountId),
  mediaAssetIds: Schema.Array(MediaAssetId),
});

const ComposerErrorFieldSchema = Schema.Literals(["body", "channels", "schedule", "general"]);

const QuickPostDialogProps = Schema.Struct({
  open: Schema.Boolean,
  workspaceId: WorkspaceId,
  channels: Schema.Array(ChannelChoiceSchema),
  openSeq: Schema.Finite,
  defaultScheduleAt: Schema.optionalKey(Schema.String),
});

const QuickPostDialogModel = Schema.Struct({
  body: Schema.String,
  expanded: Schema.Boolean,
  platformsOpen: Schema.Boolean,
  mediaPickerOpen: Schema.Boolean,
  schedulePickerOpen: Schema.Boolean,
  rulesOpen: Schema.Boolean,
  selectedChannelIds: Schema.Array(SocialAccountId),
  mediaAssetIds: Schema.Array(MediaAssetId),
  scheduleEnabled: Schema.Boolean,
  scheduleAt: Schema.String,
  timeZone: TimeZone,
  submitting: Schema.Boolean,
  createdPostId: Schema.NullOr(PostId),
  createdSnapshot: Schema.NullOr(DraftSnapshotSchema),
  error: Schema.NullOr(Schema.String),
  errorField: Schema.NullOr(ComposerErrorFieldSchema),
});

const QuickPostDialogMsg = UiSchema.TaggedEnum({
  Closed: {},
  ToggledExpand: {},
  SetPlatformsOpen: { open: Schema.Boolean },
  SetMediaPickerOpen: { open: Schema.Boolean },
  SetSchedulePickerOpen: { open: Schema.Boolean },
  SetRulesOpen: { open: Schema.Boolean },
  BodyChanged: { value: Schema.String },
  ToggledChannel: { id: SocialAccountId },
  ToggledMediaAsset: { assetId: MediaAssetId },
  RemovedMediaAsset: { assetId: MediaAssetId },
  ToggledSchedule: {},
  DefaultScheduleLoaded: { dateTimeLocal: Schema.String, timeZone: TimeZone },
  ScheduleAtChanged: { value: Schema.String },
  Submitted: {},
  PreparedIdentifiers: {
    postId: PostId,
    targetIds: Schema.Array(PostTargetId),
    timeZone: TimeZone,
    editingExisting: Schema.Boolean,
  },
  DraftSavedSucceeded: {
    postId: PostId,
    timeZone: TimeZone,
    body: Schema.String,
    channelIds: Schema.Array(SocialAccountId),
    mediaAssetIds: Schema.Array(MediaAssetId),
  },
  ScheduledSucceeded: { postId: PostId },
  Failed: {
    message: Schema.String,
    field: ComposerErrorFieldSchema,
    denial: Schema.NullOr(DenialTagSchema),
  },
});

const QuickPostDialogEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
  CreatedPost: { postId: PostId },
  DomainDenied: { tag: DenialTagSchema },
});

const emptyQuickPostState = (
  timeZone: TimeZone,
  options?: {
    readonly defaultScheduleAt?: string | undefined;
    readonly canSchedule?: boolean | undefined;
  },
) => {
  const hasPreset =
    options?.defaultScheduleAt !== undefined &&
    options.defaultScheduleAt !== "" &&
    options.canSchedule === true;
  return {
    body: "",
    expanded: false,
    platformsOpen: false,
    mediaPickerOpen: false,
    schedulePickerOpen: false,
    rulesOpen: false,
    selectedChannelIds: [] as Array<SocialAccountId>,
    mediaAssetIds: [] as Array<MediaAssetId>,
    scheduleEnabled: hasPreset,
    scheduleAt: hasPreset ? options.defaultScheduleAt! : "",
    timeZone,
    submitting: false,
    createdPostId: null,
    createdSnapshot: null,
    error: null,
    errorField: null,
  };
};

/**
 * Shared quick-composer dialog used by `PostsScreen` (List, Board, and Calendar views)
 * (optionally pre-filled with a civil date+time slot when opened from a day cell).
 * Built on the shared `ComposerDialogShell` + lazy-loaded `RichEditor`.
 */
export const QuickPostDialog = Html.component({
  name: "QuickPostDialog",
  restore: false,
  props: QuickPostDialogProps,
  model: QuickPostDialogModel,
  message: QuickPostDialogMsg,
  events: QuickPostDialogEvents,
}).make({
  init: ({ props }) =>
    emptyQuickPostState(TimeZone.make("UTC"), {
      defaultScheduleAt: props.defaultScheduleAt,
      canSchedule: props.channels.length > 0,
    }),
  update: {
    Closed: ($) =>
      $.set(emptyQuickPostState($.model.timeZone)).emit(QuickPostDialogEvents.RequestedClose()),

    ToggledExpand: ($) => $.evolve({ expanded: (expanded) => !expanded }),

    SetPlatformsOpen: ($, { open }) =>
      $.evolve({
        platformsOpen: open,
        ...(open ? { mediaPickerOpen: false, schedulePickerOpen: false, rulesOpen: false } : {}),
      }),

    SetMediaPickerOpen: ($, { open }) =>
      $.evolve({
        mediaPickerOpen: open,
        ...(open ? { platformsOpen: false, schedulePickerOpen: false, rulesOpen: false } : {}),
      }),

    SetSchedulePickerOpen: ($, { open }) =>
      $.evolve({
        schedulePickerOpen: open,
        ...(open ? { platformsOpen: false, mediaPickerOpen: false, rulesOpen: false } : {}),
      }),

    SetRulesOpen: ($, { open }) =>
      $.evolve({
        rulesOpen: open,
        ...(open
          ? { platformsOpen: false, mediaPickerOpen: false, schedulePickerOpen: false }
          : {}),
      }),

    BodyChanged: ($, { value }) => $.evolve({ body: value, error: null, errorField: null }),

    ToggledChannel: ($, { id }) =>
      $.evolve({
        selectedChannelIds: (current) =>
          current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
        error: null,
        errorField: null,
      }),

    ToggledMediaAsset: ($, { assetId }) =>
      $.evolve({
        mediaAssetIds: (current) =>
          current.includes(assetId)
            ? current.filter((item) => item !== assetId)
            : [...current, assetId],
        error: null,
        errorField: null,
      }),

    RemovedMediaAsset: ($, { assetId }) =>
      $.evolve({
        mediaAssetIds: (current) => current.filter((item) => item !== assetId),
        error: null,
        errorField: null,
      }),

    ToggledSchedule: ($) => {
      if (!$.model.scheduleEnabled && $.props.channels.length === 0) {
        return $.model;
      }
      const nextEnabled = !$.model.scheduleEnabled;
      const base = $.evolve({ scheduleEnabled: nextEnabled, error: null, errorField: null });
      if (!nextEnabled || $.model.scheduleAt !== "") {
        return base;
      }
      return base.run(
        DefaultScheduleSlotCommand.make({}).pipe(
          Command.map(({ dateTimeLocal, timeZone }) =>
            QuickPostDialogMsg.DefaultScheduleLoaded({ dateTimeLocal, timeZone }),
          ),
        ),
      );
    },

    DefaultScheduleLoaded: ($, { dateTimeLocal, timeZone }) =>
      $.evolve({
        scheduleAt: $.model.scheduleAt === "" ? dateTimeLocal : $.model.scheduleAt,
        timeZone,
      }),

    ScheduleAtChanged: ($, { value }) =>
      $.evolve({ scheduleAt: value, error: null, errorField: null }),

    Submitted: ($) => {
      if ($.model.submitting) {
        return $.model;
      }
      const trimmed = $.model.body.trim();
      if (trimmed === "") {
        return $.evolve({ error: t("posts.composer.emptyBody"), errorField: "body" });
      }
      const activeChannelIds = new Set($.props.channels.map((channel) => channel.id));
      const selectedChannelIds = $.model.selectedChannelIds.filter((id) =>
        activeChannelIds.has(id),
      );
      if ($.model.scheduleEnabled) {
        if (selectedChannelIds.length === 0) {
          return $.evolve({
            selectedChannelIds,
            error: t("posts.composer.missingChannels"),
            errorField: "channels",
          });
        }
        if (parseWallClockInput($.model.scheduleAt) === null) {
          return $.evolve({
            selectedChannelIds,
            error: t("posts.composer.invalidSchedule"),
            errorField: "schedule",
          });
        }
      }

      if ($.model.createdPostId !== null) {
        const existingId = $.model.createdPostId;
        const snapshot = $.model.createdSnapshot;
        const dirty =
          snapshot === null ||
          snapshot.body !== trimmed ||
          !sameStringSet(snapshot.channelIds, selectedChannelIds) ||
          !sameStringSet(snapshot.mediaAssetIds, $.model.mediaAssetIds);

        if (dirty) {
          return $.evolve({
            selectedChannelIds,
            submitting: true,
            error: null,
            errorField: null,
          }).run(
            NewDraftIdentifiersCommand.make({
              targetCount: selectedChannelIds.length,
            }).pipe(
              Command.map(({ targetIds, timeZone }) =>
                QuickPostDialogMsg.PreparedIdentifiers({
                  postId: existingId,
                  targetIds,
                  timeZone,
                  editingExisting: true,
                }),
              ),
            ),
          );
        }

        if (!$.model.scheduleEnabled) {
          return $.set(emptyQuickPostState($.model.timeZone))
            .emit(QuickPostDialogEvents.CreatedPost({ postId: existingId }))
            .emit(QuickPostDialogEvents.RequestedClose());
        }

        const parsed = parseWallClockInput($.model.scheduleAt);
        if (parsed === null) {
          return $.evolve({ error: t("posts.composer.invalidSchedule"), errorField: "schedule" });
        }

        return $.evolve({
          selectedChannelIds,
          submitting: true,
          error: null,
          errorField: null,
        }).run(
          PublishingUI.SchedulePost.make({
            input: {
              postId: existingId,
              workspaceId: $.props.workspaceId,
              when: {
                _tag: "WallClock",
                date: parsed.date,
                time: parsed.time,
                timeZone: $.model.timeZone,
              },
              queueId: null,
            },
          }).pipe(
            Command.match({
              onSuccess: () => QuickPostDialogMsg.ScheduledSucceeded({ postId: existingId }),
              onFailure: (failure) =>
                QuickPostDialogMsg.Failed({
                  message: formatPostDomainError(failure),
                  field:
                    failure._tag === "Rejected" && failure.rejection._tag === "ScheduleInPast"
                      ? "schedule"
                      : "general",
                  denial: extractDenialTagFromFailure(failure),
                }),
            }),
          ),
        );
      }

      return $.evolve({
        selectedChannelIds,
        submitting: true,
        error: null,
        errorField: null,
      }).run(
        NewDraftIdentifiersCommand.make({
          targetCount: selectedChannelIds.length,
        }).pipe(
          Command.map(({ postId, targetIds, timeZone }) =>
            QuickPostDialogMsg.PreparedIdentifiers({
              postId,
              targetIds,
              timeZone,
              editingExisting: false,
            }),
          ),
        ),
      );
    },

    PreparedIdentifiers: ($, { postId, targetIds, timeZone, editingExisting }) => {
      const trimmed = $.model.body.trim();
      const activeChannelIds = new Set($.props.channels.map((channel) => channel.id));
      const channelIds = $.model.selectedChannelIds
        .filter((id) => activeChannelIds.has(id))
        .slice(0, targetIds.length);
      const targets = channelIds.map((socialAccountId, index) => ({
        targetId: targetIds[index]!,
        socialAccountId,
      }));
      const mediaAssetIds = [...$.model.mediaAssetIds];
      const content = {
        parts: [{ text: trimmed, media: mediaAssetIds, delaySeconds: 0 }],
      };

      const cmd = editingExisting
        ? PublishingUI.EditPost.make({ input: { postId, content, targets } }).pipe(
            Command.match({
              onSuccess: () =>
                QuickPostDialogMsg.DraftSavedSucceeded({
                  postId,
                  timeZone,
                  body: trimmed,
                  channelIds,
                  mediaAssetIds,
                }),
              onFailure: (failure) =>
                QuickPostDialogMsg.Failed({
                  message: formatPostDomainError(failure),
                  field: "general",
                  denial: extractDenialTagFromFailure(failure),
                }),
            }),
          )
        : PublishingUI.CreatePost.make({
            input: { postId, workspaceId: $.props.workspaceId, content, targets },
          }).pipe(
            Command.match({
              onSuccess: () =>
                QuickPostDialogMsg.DraftSavedSucceeded({
                  postId,
                  timeZone,
                  body: trimmed,
                  channelIds,
                  mediaAssetIds,
                }),
              onFailure: (failure) =>
                QuickPostDialogMsg.Failed({
                  message: formatPostDomainError(failure),
                  field: "general",
                  denial: extractDenialTagFromFailure(failure),
                }),
            }),
          );

      return $.evolve({ timeZone }).run(cmd);
    },

    DraftSavedSucceeded: ($, { postId, timeZone, body, channelIds, mediaAssetIds }) => {
      if (!$.model.scheduleEnabled) {
        return $.set(emptyQuickPostState(timeZone))
          .emit(QuickPostDialogEvents.CreatedPost({ postId }))
          .emit(QuickPostDialogEvents.RequestedClose());
      }
      const parsed = parseWallClockInput($.model.scheduleAt);
      if (parsed === null) {
        return $.evolve({
          submitting: false,
          createdPostId: postId,
          createdSnapshot: { body, channelIds, mediaAssetIds },
          error: t("posts.composer.invalidSchedule"),
          errorField: "schedule",
        });
      }
      return $.evolve({
        createdPostId: postId,
        createdSnapshot: { body, channelIds, mediaAssetIds },
      }).run(
        PublishingUI.SchedulePost.make({
          input: {
            postId,
            workspaceId: $.props.workspaceId,
            when: {
              _tag: "WallClock",
              date: parsed.date,
              time: parsed.time,
              timeZone,
            },
            queueId: null,
          },
        }).pipe(
          Command.match({
            onSuccess: () => QuickPostDialogMsg.ScheduledSucceeded({ postId }),
            onFailure: (failure) =>
              QuickPostDialogMsg.Failed({
                message: formatPostDomainError(failure),
                field:
                  failure._tag === "Rejected" && failure.rejection._tag === "ScheduleInPast"
                    ? "schedule"
                    : "general",
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      );
    },

    ScheduledSucceeded: ($, { postId }) =>
      $.set(emptyQuickPostState($.model.timeZone))
        .emit(QuickPostDialogEvents.CreatedPost({ postId }))
        .emit(QuickPostDialogEvents.RequestedClose()),

    Failed: ($, { message, field, denial }) => {
      const next = $.evolve({ submitting: false, error: message, errorField: field });
      return denial === null
        ? next
        : next.emit(QuickPostDialogEvents.DomainDenied({ tag: denial }));
    },
  },
  view: (h, model) => {
    const bodyInvalid =
      model.error !== null && (model.errorField === "body" || model.errorField === "general");
    const channelsInvalid = model.error !== null && model.errorField === "channels";
    const scheduleInvalid = model.error !== null && model.errorField === "schedule";
    const hasChannels = h.props.channels.length > 0;

    const selectedChannels = h.props.channels.filter((ch) =>
      model.selectedChannelIds.includes(ch.id),
    );
    let platformsTriggerLabel = t("composer.platforms");
    if (selectedChannels.length === 1 && selectedChannels[0] !== undefined) {
      platformsTriggerLabel = selectedChannels[0].label;
    } else if (selectedChannels.length > 1) {
      platformsTriggerLabel = t("composer.platformsCount", { count: selectedChannels.length });
    }

    const platformOptions = h.props.channels.map((ch) => ({
      id: ch.id,
      label: ch.label,
      color: ch.color,
      platform: ch.platform,
    }));

    const hasMedia = model.mediaAssetIds.length > 0;
    const guidance = evaluatePostGuidance(
      model.body,
      selectedChannels.map((ch) => ch.platform),
      hasMedia,
    );
    const ruleItems: Array<ComposerRuleItem> = guidance.budgets.map((budget) => {
      let itemStatus: "ok" | "warning" | "error" = "ok";
      if (budget.over || budget.issues.some((msg) => msg !== t("composer.rules.mediaNeeded"))) {
        itemStatus = "error";
      } else if (budget.missingMedia || budget.near) {
        itemStatus = "warning";
      }
      let detail: string | undefined;
      if (budget.issues.length > 0) {
        detail = budget.issues.join(" · ");
      } else if (budget.mediaRequired && hasMedia) {
        detail = t("composer.rules.mediaAttached");
      }
      return {
        id: budget.platform,
        platform: budget.platform,
        title: budget.label,
        metric: `${budget.length}/${budget.maximum}`,
        ...(detail !== undefined ? { detail } : {}),
        status: itemStatus,
      };
    });
    let rulesStatus: "ok" | "warning" | "error" = "ok";
    if (ruleItems.some((item) => item.status === "error")) {
      rulesStatus = "error";
    } else if (ruleItems.some((item) => item.status === "warning")) {
      rulesStatus = "warning";
    }

    let tightCountTone = "text-ink-tertiary";
    if (rulesStatus === "error") {
      tightCountTone = "text-danger-text";
    } else if (rulesStatus === "warning") {
      tightCountTone = "text-warning-text";
    }

    return ComposerDialogShell(h, {
      key: `quick-post-dialog-${h.props.openSeq}`,
      props: {
        open: h.props.open,
        openSeq: Math.trunc(h.props.openSeq),
        expanded: model.expanded,
        busy: model.submitting,
        kind: "post",
        title: t("posts.composer.title"),
      },
      onEmit: {
        RequestedClose: () => QuickPostDialogMsg.Closed(),
        ToggledExpand: () => QuickPostDialogMsg.ToggledExpand(),
      },
      slots: {
        headerRightExtra:
          guidance.tightest !== null &&
          ComposerRulesPopover(h, {
            key: "quick-post-rules-popover",
            props: {
              open: model.rulesOpen,
              triggerPlatform: guidance.tightest.platform,
              triggerText: `${guidance.tightest.length}/${guidance.tightest.maximum}`,
              triggerVariant: "icon",
              side: "bottom",
              status: rulesStatus,
              heading: t("composer.rules.postHeading"),
              items: ruleItems,
            },
            onEmit: {
              RequestedOpen: () => QuickPostDialogMsg.SetRulesOpen({ open: true }),
              RequestedClose: () => QuickPostDialogMsg.SetRulesOpen({ open: false }),
            },
          }),
        body: h.div.class("flex flex-1 flex-col gap-2.5").children(
          LazyRichEditor(h, {
            key: `rich-composer-${h.props.openSeq}`,
            props: {
              inputId: "quick-post-body",
              mode: "plain",
              variant: "borderless",
              label: t("posts.composer.bodyLabel"),
              value: model.body,
              placeholder: t("posts.composer.bodyPlaceholder"),
              disabled: model.submitting,
              invalid: bodyInvalid,
              autofocus: true,
              minHeightClass: model.expanded ? "min-h-[360px]" : "min-h-[88px]",
              ...(bodyInvalid ? { describedBy: "quick-post-error" } : {}),
            },
            onEmit: {
              Changed: ({ value }) => QuickPostDialogMsg.BodyChanged({ value }),
              Submitted: () => QuickPostDialogMsg.Submitted(),
            },
            fallback: () =>
              Textarea(h, {
                variant: "embedded",
                value: model.body,
                rows: model.expanded ? 10 : 3,
                placeholder: t("posts.composer.bodyPlaceholder"),
                label: t("posts.composer.bodyLabel"),
                disabled: model.submitting,
                invalid: bodyInvalid,
                onUpdate: ({ value }) => QuickPostDialogMsg.BodyChanged({ value }),
                class: "min-h-[88px] border-0 bg-transparent px-0 text-[15px] leading-[24px]",
              }).attrs({
                id: "quick-post-body",
                name: "quick-post-body",
                autofocus: "",
                "aria-describedby": bodyInvalid ? "quick-post-error" : undefined,
              }),
          }),
          ComposerMediaStrip(h, {
            assetIds: model.mediaAssetIds,
            onRemove: (assetId) => QuickPostDialogMsg.RemovedMediaAsset({ assetId }),
          }),
          model.error !== null &&
            Alert(h, {
              variant: "danger",
              role: "alert",
              class: "rounded-control border-0 px-3 py-2 text-xs break-words",
            })
              .key("quick-post-error")
              .id("quick-post-error")
              .children(model.error),
        ),
        properties: h.div.class("flex flex-wrap items-center gap-1.5").children(
          ComposerPillPicker(h, {
            key: "quick-post-platforms-picker",
            props: {
              open: model.platformsOpen,
              mode: "multi",
              iconKind: "platforms",
              label: t("posts.composer.channelsLabel"),
              triggerLabel: platformsTriggerLabel,
              searchPlaceholder: t("composer.platformsSearch"),
              emptyLabel: hasChannels
                ? t("composer.platformsEmpty")
                : t("posts.composer.noChannels"),
              shortcutHint: "P",
              options: platformOptions,
              selectedIds: [...model.selectedChannelIds],
              disabled: model.submitting,
              invalid: channelsInvalid,
              ...(channelsInvalid ? { describedBy: "quick-post-error" } : {}),
            },
            onEmit: {
              RequestedOpen: () => QuickPostDialogMsg.SetPlatformsOpen({ open: true }),
              RequestedClose: () => QuickPostDialogMsg.SetPlatformsOpen({ open: false }),
              Toggled: ({ id }) =>
                QuickPostDialogMsg.ToggledChannel({ id: SocialAccountId.make(id) }),
              Picked: () => undefined,
              AddedTerm: () => undefined,
            },
          }),
          h.div
            .key("quick-post-schedule-pill")
            .class(
              cn(
                "border-hairline inline-flex h-6 items-center gap-1.5 rounded-full border-[0.5px] px-2 " +
                  "text-[12px] leading-[1.35] font-medium transition-[background-color,color] duration-120",
                model.scheduleEnabled
                  ? "bg-surface-overlay-active text-ink-primary"
                  : "bg-surface-overlay-control text-ink-secondary hover:bg-surface-overlay-active hover:text-ink-primary",
              ),
            )
            .children(
              Switch(h, {
                size: "sm",
                element: h.button
                  .id("quick-post-schedule-toggle")
                  .attr("aria-label", t("posts.composer.scheduleToggle")),
                props: {
                  checked: model.scheduleEnabled,
                  disabled: model.submitting || (!model.scheduleEnabled && !hasChannels),
                },
                onToggle: () => QuickPostDialogMsg.ToggledSchedule(),
              }),
              h.label
                .attrs({ for: "quick-post-schedule-toggle" })
                .class(
                  cn(
                    "inline-flex items-center leading-[1.35] select-none",
                    model.submitting || (!model.scheduleEnabled && !hasChannels)
                      ? "cursor-not-allowed opacity-45"
                      : "cursor-pointer",
                  ),
                )
                .children(t("composer.delivery.schedule")),
            ),
          model.scheduleEnabled &&
            ScheduleDateTimePicker(h, {
              key: "quick-post-schedule-picker",
              props: {
                id: "quick-post-schedule-at",
                open: model.schedulePickerOpen,
                value: model.scheduleAt,
                label: t("posts.composer.scheduleAtLabel"),
                variant: "pill",
                disabled: model.submitting,
                invalid: scheduleInvalid,
                timeZoneLabel: model.timeZone,
                ...(scheduleInvalid ? { describedBy: "quick-post-error" } : {}),
              },
              onEmit: {
                RequestedOpen: () => QuickPostDialogMsg.SetSchedulePickerOpen({ open: true }),
                RequestedClose: () => QuickPostDialogMsg.SetSchedulePickerOpen({ open: false }),
                Changed: ({ value }) => QuickPostDialogMsg.ScheduleAtChanged({ value }),
              },
            }),
        ),
        actions: h.div.class("flex items-center gap-1.5").children(
          guidance.tightest !== null &&
            h.span
              .key("quick-post-tight-count")
              .class(cn("text-[11px] font-medium tabular-nums", tightCountTone))
              .children(`${guidance.tightest.length}/${guidance.tightest.maximum}`),
          ComposerMediaPicker(h, {
            key: "quick-post-media-picker",
            props: {
              open: model.mediaPickerOpen,
              workspaceId: h.props.workspaceId,
              mode: "multi",
              triggerVariant: "icon",
              selectedIds: [...model.mediaAssetIds],
              disabled: model.submitting,
            },
            onEmit: {
              RequestedOpen: () => QuickPostDialogMsg.SetMediaPickerOpen({ open: true }),
              RequestedClose: () => QuickPostDialogMsg.SetMediaPickerOpen({ open: false }),
              Toggled: ({ assetId }) => QuickPostDialogMsg.ToggledMediaAsset({ assetId }),
              Picked: () => undefined,
              Cleared: () => undefined,
            },
          }),
          Button(h, {
            variant: "default",
            size: "pill-compact",
            class: "rounded-full px-3",
            loading: model.submitting,
            props: { disabled: model.submitting },
            onPress: QuickPostDialogMsg.Submitted(),
          }).children(
            model.scheduleEnabled
              ? t("posts.composer.scheduleButton")
              : t("posts.composer.saveDraft"),
          ),
        ),
      },
    });
  },
});

const InspectorActionSchema = Schema.Literals([
  "approve",
  "reject",
  "unschedule",
  "cancel",
  "delete",
]);

export const PendingPostActionSchema = Schema.Struct({
  postId: PostId,
  action: InspectorActionSchema,
  seq: Schema.Finite,
});

const InspectorPanelProps = Schema.Struct({
  postId: PostId,
  roster: Schema.Record(
    Schema.String,
    Schema.Struct({
      label: Schema.String,
      color: Schema.String,
      platform: Schema.NullOr(Platform),
    }),
  ),
  pendingAction: Schema.NullOr(InspectorActionSchema),
});

const InspectorPanelMsg = UiSchema.TaggedEnum({
  ClickedOpenEditor: {},
  ClickedApprove: { requestId: RequestId, subjectHash: Schema.String },
  ClickedReject: { requestId: RequestId, subjectHash: Schema.String },
  ClickedUnschedule: {},
  ClickedCancel: {},
  ClickedDelete: {},
  DetailsDenied: { tag: DenialTagSchema },
});

const InspectorPanelEvents = UiSchema.TaggedEnum({
  RequestedOpenEditor: { postId: PostId },
  RequestedApprove: { postId: PostId, requestId: RequestId, subjectHash: Schema.String },
  RequestedReject: { postId: PostId, requestId: RequestId, subjectHash: Schema.String },
  RequestedUnschedule: { postId: PostId },
  RequestedCancel: { postId: PostId },
  RequestedDelete: { postId: PostId },
  DomainDenied: { tag: DenialTagSchema },
});

/**
 * Live post inspector body combining instant frame-0 metadata from
 * `PostPreviewProvider` with live streaming `PublishingUI.Details` content,
 * per-target delivery statuses, and domain-valid mutation controls.
 *
 * Mutations are emitted to the parent screen (`PostsScreen`)
 * so optimistic list/period removals never unmount the panel mid-flight.
 */
export const PostInspectorPanel = Html.component({
  name: "PostInspectorPanel",
  restore: false,
  props: InspectorPanelProps,
  model: Schema.Null,
  message: InspectorPanelMsg,
  events: InspectorPanelEvents,
  reads: {
    preview: { provider: PostPreviewProvider, optional: true },
  },
  queries: {
    details: {
      query: PublishingUI.Details,
      args: ({ props }) => ({ key: props.postId }),
      restore: false,
      onChange: (result) => {
        if (!AsyncResult.isFailure(result)) {
          return undefined;
        }
        const denial = extractQueryDenialTag(result.cause);
        return denial === null ? undefined : InspectorPanelMsg.DetailsDenied({ tag: denial });
      },
    },
  },
}).make({
  init: () => null,
  update: {
    ClickedOpenEditor: ($) =>
      $.emit(InspectorPanelEvents.RequestedOpenEditor({ postId: $.props.postId })),

    ClickedApprove: ($, { requestId, subjectHash }) =>
      $.props.pendingAction !== null
        ? $.model
        : $.emit(
            InspectorPanelEvents.RequestedApprove({
              postId: $.props.postId,
              requestId,
              subjectHash,
            }),
          ),

    ClickedReject: ($, { requestId, subjectHash }) =>
      $.props.pendingAction !== null
        ? $.model
        : $.emit(
            InspectorPanelEvents.RequestedReject({
              postId: $.props.postId,
              requestId,
              subjectHash,
            }),
          ),

    ClickedUnschedule: ($) =>
      $.props.pendingAction !== null
        ? $.model
        : $.emit(InspectorPanelEvents.RequestedUnschedule({ postId: $.props.postId })),

    ClickedCancel: ($) =>
      $.props.pendingAction !== null
        ? $.model
        : $.emit(InspectorPanelEvents.RequestedCancel({ postId: $.props.postId })),

    ClickedDelete: ($) =>
      $.props.pendingAction !== null
        ? $.model
        : $.emit(InspectorPanelEvents.RequestedDelete({ postId: $.props.postId })),

    DetailsDenied: ($, { tag }) => $.emit(InspectorPanelEvents.DomainDenied({ tag })),
  },
  view: (h) => {
    const preview =
      h.reads.preview !== undefined && h.reads.preview?.postId === h.props.postId
        ? h.reads.preview
        : null;
    const detailsRes = h.queries.details;
    const detailsSnapshot = Option.getOrUndefined(AsyncResult.value(detailsRes));
    const detailState: PostState | undefined =
      detailsSnapshot === undefined ? undefined : Option.getOrUndefined(detailsSnapshot.state);

    // Check authoritative `PostNotFound` rejection FIRST so stale cached `Created`
    // snapshots never mask a post that has been deleted on the server.
    const detailsNotFound =
      (AsyncResult.isFailure(detailsRes) &&
        isRejectionQueryCause(detailsRes.cause, "PostNotFound")) ||
      (detailsSnapshot !== undefined &&
        (Option.isNone(detailsSnapshot.state) || detailsSnapshot.state.value._tag !== "Created"));
    if (detailsNotFound) {
      return h.p
        .class("m-0 py-8 text-center text-xs text-ink-tertiary")
        .children(t("posts.inspector.deleted"));
    }

    const written =
      detailState !== undefined && detailState._tag === "Created" ? detailState : null;
    const detailsFailedWithoutState =
      AsyncResult.isFailure(detailsRes) && detailState === undefined;

    let statusBadge: StatusDisplay | null = null;
    if (written !== null) {
      statusBadge = displayStatusOfWritten(written.status);
    } else if (preview !== null) {
      statusBadge = displayStatusOf(preview);
    }

    let scheduleInfo: {
      readonly at: DateTime.Utc;
      readonly timeZone?: string | undefined;
    } | null = null;
    if (written !== null) {
      scheduleInfo = Match.valueTags(written.status, {
        Draft: () => null,
        Cancelled: ({ schedule }) =>
          schedule === null ? null : { at: schedule.at, timeZone: schedule.timeZone },
        PendingApproval: ({ schedule }) => ({ at: schedule.at, timeZone: schedule.timeZone }),
        Scheduled: ({ schedule }) => ({ at: schedule.at, timeZone: schedule.timeZone }),
        Publishing: ({ schedule }) => ({ at: schedule.at, timeZone: schedule.timeZone }),
        Finished: ({ schedule }) => ({ at: schedule.at, timeZone: schedule.timeZone }),
      });
    } else if (preview?.scheduledAt !== null && preview?.scheduledAt !== undefined) {
      scheduleInfo = { at: preview.scheduledAt };
    }

    const canApprove = written !== null && written.status._tag === "PendingApproval";
    const canUnschedule =
      written !== null &&
      (written.status._tag === "Scheduled" || written.status._tag === "PendingApproval");
    const canCancel =
      written !== null &&
      (written.status._tag === "Draft" ||
        written.status._tag === "Scheduled" ||
        written.status._tag === "PendingApproval" ||
        written.status._tag === "Publishing");
    const canDelete =
      written !== null &&
      (written.status._tag === "Draft" ||
        written.status._tag === "Cancelled" ||
        written.status._tag === "Finished");

    let partTexts: ReadonlyArray<string> = [];
    if (written !== null) {
      partTexts = written.content.parts
        .map((part) => part.text.trim())
        .filter((text) => text !== "");
    } else if (preview !== null) {
      const trimmedFirstLine = (preview.firstLine ?? "").trim();
      if (trimmedFirstLine !== "") {
        partTexts = [trimmedFirstLine];
      }
    }

    const targets =
      written !== null
        ? written.targets.map((target) => ({
            id: target.targetId,
            accountId: target.socialAccountId,
            statusLabel:
              target.status._tag === "Pending" ? null : t(targetStatusKey[target.status._tag]),
          }))
        : (preview?.socialAccountIds ?? []).map((accountId) => ({
            id: accountId,
            accountId,
            statusLabel: null,
          }));

    const anyPending = h.props.pendingAction !== null;

    return h.div.class("flex flex-col gap-3.5 text-[13px]").children(
      h.div.class("flex items-center justify-between gap-2").children(
        h.div
          .class("flex flex-wrap items-center gap-1.5")
          .children(
            statusBadge !== null &&
              Badge(h).children(BadgeDot(h, statusBadge.color), statusBadge.label),
            detailsRes.waiting &&
              h.span
                .attrs({ role: "status", "aria-live": "polite" })
                .class("text-[11px] text-ink-tertiary")
                .children(t("common.loading")),
          ),
        Button(h, {
          variant: "pill",
          size: "pill-compact",
          onPress: InspectorPanelMsg.ClickedOpenEditor(),
        }).children(icon(h, Maximize2, { class: "size-3" }), t("composer.studio.openEditor")),
      ),
      h.div.class("flex flex-col gap-1.5").children(
        h.div
          .attrs({ "aria-live": "assertive", "aria-atomic": "true" })
          .class(detailsFailedWithoutState ? undefined : "sr-only")
          .children(
            detailsFailedWithoutState &&
              h.p
                .attrs({ role: "alert" })
                .class("m-0 text-xs text-danger-text")
                .children(t("posts.error.load")),
          ),
        !detailsFailedWithoutState &&
          (partTexts.length > 0
            ? h.div
                .class("flex flex-col gap-1.5")
                .children(
                  ...partTexts.map((text, index) =>
                    h.p
                      .key(`part-${index}`)
                      .class(
                        "m-0 line-clamp-6 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink-secondary",
                      )
                      .children(text),
                  ),
                )
            : h.p
                .attrs(
                  detailsRes._tag === "Initial" ? { role: "status", "aria-live": "polite" } : {},
                )
                .class("m-0 text-xs text-ink-tertiary")
                .children(
                  detailsRes._tag === "Initial"
                    ? t("posts.inspector.loading")
                    : t("posts.inspector.noContent"),
                )),
      ),
      Separator(h),
      h.dl.class("m-0 grid grid-cols-[88px_minmax(0,1fr)] gap-y-2.5 text-xs").children(
        scheduleInfo !== null &&
          h.dt.class("text-ink-tertiary").children(t("posts.inspector.scheduled")),
        scheduleInfo !== null &&
          h.dd
            .class("m-0 min-w-0 break-words text-ink-primary tabular-nums")
            .children(
              formatDateTime(DateTime.toEpochMillis(scheduleInfo.at), scheduleInfo.timeZone),
            ),
        preview !== null && h.dt.class("text-ink-tertiary").children(t("posts.inspector.created")),
        preview !== null &&
          h.dd
            .class("m-0 min-w-0 text-ink-primary tabular-nums")
            .children(formatShortDate(DateTime.toEpochMillis(preview.createdAt))),
        h.dt.class("text-ink-tertiary").children(t("posts.inspector.targets")),
        h.dd.class("m-0 flex min-w-0 flex-wrap gap-1").children(
          ...(targets.length === 0
            ? [h.span.class("text-ink-tertiary").children("—")]
            : targets.map((target) => {
                const info = h.props.roster[target.accountId] ?? {
                  label: shortEntityCode(target.accountId),
                  color: "#9699a3",
                  platform: null,
                };
                return Badge(h, { class: "max-w-full" })
                  .key(`target-${target.id}`)
                  .children(
                    ChannelMark(h, info),
                    h.span.class("min-w-0 truncate").children(info.label),
                    target.statusLabel !== null &&
                      h.span
                        .class("ml-1 shrink-0 text-[10px] text-ink-tertiary")
                        .children(`· ${target.statusLabel}`),
                  );
              })),
        ),
      ),
      (canApprove || canUnschedule || canCancel || canDelete) && Separator(h),
      (canApprove || canUnschedule || canCancel || canDelete) &&
        h.div.class("flex flex-wrap items-center gap-1.5").children(
          canApprove &&
            written.status._tag === "PendingApproval" &&
            Button(h, {
              variant: "default",
              size: "sm",
              loading: h.props.pendingAction === "approve",
              props: { disabled: anyPending },
              onPress: InspectorPanelMsg.ClickedApprove({
                requestId: written.status.requestId,
                subjectHash: written.status.subjectHash,
              }),
            }).children(t("posts.action.approve")),
          canApprove &&
            written.status._tag === "PendingApproval" &&
            Button(h, {
              variant: "secondary",
              size: "sm",
              loading: h.props.pendingAction === "reject",
              props: { disabled: anyPending },
              onPress: InspectorPanelMsg.ClickedReject({
                requestId: written.status.requestId,
                subjectHash: written.status.subjectHash,
              }),
            }).children(t("posts.action.reject")),
          canUnschedule &&
            Button(h, {
              variant: "secondary",
              size: "sm",
              loading: h.props.pendingAction === "unschedule",
              props: { disabled: anyPending },
              onPress: InspectorPanelMsg.ClickedUnschedule(),
            }).children(t("posts.action.unschedule")),
          canCancel &&
            Button(h, {
              variant: "outline",
              size: "sm",
              loading: h.props.pendingAction === "cancel",
              props: { disabled: anyPending },
              onPress: InspectorPanelMsg.ClickedCancel(),
            }).children(t("posts.action.cancel")),
          canDelete &&
            Button(h, {
              variant: "destructive",
              size: "sm",
              loading: h.props.pendingAction === "delete",
              props: { disabled: anyPending },
              onPress: InspectorPanelMsg.ClickedDelete(),
            }).children(icon(h, Trash2, { class: "size-3" }), t("posts.action.delete")),
        ),
    );
  },
});

const ComposeAutoOpenerEvents = UiSchema.TaggedEnum({
  Triggered: {},
});

/**
 * Tiny headless helper mounted only when `ComposeUiProvider` holds a pending
 * `"New post"` trigger (from sidebar, mobile FAB, or Command Palette), ensuring
 * zero re-renders on unrelated shell chrome changes.
 */
export const ComposeAutoOpener = Html.component({
  name: "ComposeAutoOpener",
  restore: false,
  model: Schema.Null,
  message: Schema.Never,
  events: ComposeAutoOpenerEvents,
}).make({
  init: ($) => $.set(null).emit(ComposeAutoOpenerEvents.Triggered()),
  update: ($) => $.model,
  view: (h) => h.span.attr("aria-hidden", "true").class("hidden"),
});
