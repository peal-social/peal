import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import { Check, Clock, Trash2, X } from "lucide";
import { RequestId } from "peal-domain-publishing/Approval/Request.id";
import { type Listed, type PostRow } from "peal-domain-publishing/Post/PostIndex";
import type { PostState, Written } from "peal-domain-publishing/Post/PostState";
import type { Status as TargetStatus } from "peal-domain-publishing/Post/Target";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { TimeZone, zoneOf } from "peal-domain-shared/TimeZone";
import { LocalDate, LocalTime } from "peal-domain-shared/WallClock";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import type { CollectionIcon } from "#collection/icons";
import { parseFilters, type FacetSpec, type FilterRule } from "#collection/model";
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
import { Badge, BadgeDot } from "#ui/badge";
import { Button } from "#ui/button";
import {
  DialogBackdrop,
  DialogDescription,
  DialogFooter,
  DialogPopup,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";
import { Separator } from "#ui/separator";

export const statusOrder: ReadonlyArray<Listed> = [
  "pendingApproval",
  "scheduled",
  "draft",
  "publishing",
  "finished",
  "cancelled",
];

export const statusMeta: Readonly<
  Record<Listed, { readonly label: string; readonly color: string }>
> = {
  pendingApproval: { label: t("posts.status.approval"), color: "#e5a93c" },
  scheduled: { label: t("posts.status.scheduled"), color: "#5874ff" },
  draft: { label: t("posts.status.draft"), color: "#9699a3" },
  publishing: { label: t("posts.status.publishing"), color: "#5874ff" },
  finished: { label: t("posts.status.published"), color: "#36b37e" },
  cancelled: { label: t("posts.status.cancelled"), color: "#9699a3" },
};

const targetStatusKey: Readonly<Record<TargetStatus["_tag"], MessageKey>> = {
  Pending: "posts.targetStatus.Pending",
  Publishing: "posts.targetStatus.Publishing",
  Published: "posts.targetStatus.Published",
  Failed: "posts.targetStatus.Failed",
  Unconfirmed: "posts.targetStatus.Unconfirmed",
  Cancelled: "posts.targetStatus.Cancelled",
};

export const displayStatusOf = (
  row: PostRow,
): { readonly label: string; readonly color: string } => {
  if (row.status === "finished") {
    if (row.result === "failed" || row.result === "unconfirmed") {
      return { label: t("posts.status.failed"), color: "#e5484d" };
    }
    if (row.result === "published") {
      return { label: t("posts.status.published"), color: "#36b37e" };
    }
    return { label: t("posts.status.finished"), color: "#36b37e" };
  }
  return statusMeta[row.status];
};

const displayStatusOfWritten = (
  status: Written["status"],
): { readonly label: string; readonly color: string } => {
  switch (status._tag) {
    case "PendingApproval":
      return statusMeta.pendingApproval;
    case "Scheduled":
      return statusMeta.scheduled;
    case "Draft":
      return statusMeta.draft;
    case "Publishing":
      return statusMeta.publishing;
    case "Finished":
      return status.result === "failed" || status.result === "unconfirmed"
        ? { label: t("posts.status.failed"), color: "#e5484d" }
        : status.result === "published"
          ? { label: t("posts.status.published"), color: "#36b37e" }
          : { label: t("posts.status.finished"), color: "#36b37e" };
    case "Cancelled":
      return statusMeta.cancelled;
  }
};

export const titleOfRow = (row: PostRow): string => {
  const first = (row.firstLine ?? "").trim();
  return first === "" ? t("posts.untitled") : first;
};

export const formatPostDomainError = (failure: unknown): string => {
  if (typeof failure !== "object" || failure === null || !("_tag" in failure)) {
    return t("posts.error.action");
  }
  const tagged = failure as {
    readonly _tag: unknown;
    readonly rejection?: { readonly _tag?: unknown } | undefined;
  };
  if (tagged._tag === "Denied") {
    return t("posts.error.permission");
  }
  if (tagged._tag === "Rejected") {
    switch (tagged.rejection?._tag) {
      case "MissingPermission":
        return t("posts.error.permission");
      case "InvalidTransition":
      case "ApprovalChanged":
        return t("posts.error.invalidTransition");
      case "NoSocialAccounts":
        return t("posts.composer.missingChannels");
      case "ScheduleInPast":
        return t("posts.composer.invalidSchedule");
      case "EmptyPart":
        return t("posts.composer.emptyBody");
      default:
        return t("posts.error.action");
    }
  }
  return t("posts.error.action");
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
  return Schema.decodeSync(TimeZone)("UTC");
};

export const activeChannelsOfRoster = (
  roster: Readonly<Record<string, RosterEntry>>,
): ReadonlyArray<{
  readonly id: SocialAccountId;
  readonly label: string;
  readonly color: string;
}> =>
  Object.entries(roster)
    .filter(([, entry]) => entry.status !== "disabled" && entry.status !== "pending")
    .map(([id]) => {
      const summary = channelSummaryOf(id, roster);
      return {
        id: SocialAccountId.make(id),
        label: summary.label,
        color: summary.color,
      };
    })
    .toSorted((a, b) => a.label.localeCompare(b.label));

export const rosterSummaryMapOf = (
  roster: Readonly<Record<string, RosterEntry>>,
): Readonly<Record<string, { readonly label: string; readonly color: string }>> =>
  Object.fromEntries(Object.keys(roster).map((id) => [id, channelSummaryOf(id, roster)]));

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

const parseWallClockInput = (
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

const sameStringSet = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
  a.length === b.length && a.every((item) => b.includes(item));

const DefaultScheduleSlotCommand = Command.make("peal/posts/DefaultScheduleSlot", {}, () =>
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

const NewDraftIdentifiersCommand = Command.make(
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

const ChannelChoiceSchema = Schema.Struct({
  id: SocialAccountId,
  label: Schema.String,
  color: Schema.String,
});

const DraftSnapshotSchema = Schema.Struct({
  body: Schema.String,
  channelIds: Schema.Array(SocialAccountId),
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
  selectedChannelIds: Schema.Array(SocialAccountId),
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
  BodyChanged: { value: Schema.String },
  ToggledChannel: { id: SocialAccountId },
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
    selectedChannelIds: [] as Array<SocialAccountId>,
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

const LazyRichComposerEditor = Component.lazy("RichComposerEditor", () =>
  import("#screens/RichComposerEditor").then((module) => module.RichComposerEditor),
);

/**
 * Shared quick-composer dialog used by `PostsScreen` (List, Board, and Calendar views)
 * (optionally pre-filled with a civil date+time slot when opened from a day cell).
 * Loads TipTap lazily via `Component.lazy` only when the dialog opens.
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
    emptyQuickPostState(Schema.decodeSync(TimeZone)("UTC"), {
      defaultScheduleAt: props.defaultScheduleAt,
      canSchedule: props.channels.length > 0,
    }),
  update: {
    Closed: ($) =>
      $.set(emptyQuickPostState($.model.timeZone)).emit(QuickPostDialogEvents.RequestedClose()),
    BodyChanged: ($, { value }) => $.evolve({ body: value, error: null, errorField: null }),
    ToggledChannel: ($, { id }) =>
      $.evolve({
        selectedChannelIds: (current) =>
          current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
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
          !sameStringSet(snapshot.channelIds, selectedChannelIds);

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
      const content = {
        parts: [{ text: trimmed, media: [], delaySeconds: 0 }],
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
    DraftSavedSucceeded: ($, { postId, timeZone, body, channelIds }) => {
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
          createdSnapshot: { body, channelIds },
          error: t("posts.composer.invalidSchedule"),
          errorField: "schedule",
        });
      }
      return $.evolve({
        createdPostId: postId,
        createdSnapshot: { body, channelIds },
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

    return Dialog(h, {
      key: `quick-post-dialog-${h.props.openSeq}`,
      props: { open: h.props.open },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => (model.submitting ? undefined : QuickPostDialogMsg.Closed()),
        Settled: () => undefined,
      },
      view: (dialog) =>
        dialog.portal(h.div)?.children(
          DialogBackdrop(h, dialog),
          DialogViewport(h, dialog).children(
            DialogPopup(h, dialog).children(
              h.div.class("flex items-start justify-between gap-2").children(
                h.div.children(
                  DialogTitle(h, dialog).children(t("posts.composer.title")),
                  DialogDescription(h, dialog).children(t("posts.composer.description")),
                ),
                Button(h, {
                  variant: "pill-ghost",
                  size: "icon-xs",
                  props: { disabled: model.submitting },
                  onPress: QuickPostDialogMsg.Closed(),
                })
                  .attr("aria-label", t("common.close"))
                  .children(icon(h, X, { class: "size-3.5" })),
              ),
              h.form
                .attrs({ novalidate: "" })
                .class("mt-4 flex flex-col gap-3.5")
                .on("submit", QuickPostDialogMsg.Submitted(), { preventDefault: true })
                .children(
                  LazyRichComposerEditor(h, {
                    key: `rich-composer-${h.props.openSeq}`,
                    props: {
                      inputId: "quick-post-body",
                      label: t("posts.composer.bodyLabel"),
                      value: model.body,
                      placeholder: t("posts.composer.bodyPlaceholder"),
                      disabled: model.submitting,
                      invalid: bodyInvalid,
                      autofocus: true,
                      ...(bodyInvalid ? { describedBy: "quick-post-error" } : {}),
                    },
                    onEmit: {
                      Changed: ({ value }) => QuickPostDialogMsg.BodyChanged({ value }),
                    },
                    fallback: () =>
                      h.div.class("flex flex-col gap-1.5").children(
                        h.label
                          .attrs({ for: "quick-post-body" })
                          .class("text-xs font-medium text-ink-secondary")
                          .children(t("posts.composer.bodyLabel")),
                        dialog.initialFocus(
                          h.textarea
                            .attrs({
                              id: "quick-post-body",
                              rows: "4",
                              placeholder: t("posts.composer.bodyPlaceholder"),
                              disabled: model.submitting ? "" : undefined,
                              "aria-invalid": bodyInvalid ? "true" : undefined,
                              "aria-describedby": bodyInvalid ? "quick-post-error" : undefined,
                            })
                            .props({ value: model.body })
                            .class(
                              "min-h-[146px] w-full resize-y rounded-control border border-control bg-canvas px-2.5 py-2 " +
                                "text-[13px] leading-relaxed text-ink-primary placeholder:text-ink-tertiary " +
                                "focus-visible:border-brand focus-visible:outline-[1.5px] " +
                                "focus-visible:outline-offset-0 focus-visible:outline-[var(--peal-focus-ring)] " +
                                "disabled:cursor-not-allowed disabled:opacity-50",
                            )
                            .on("input", (event) =>
                              QuickPostDialogMsg.BodyChanged({ value: event.value }),
                            ),
                        ),
                      ),
                  }),
                  h.div.class("flex flex-col gap-1.5").children(
                    h.span
                      .id("quick-post-channels-label")
                      .class("text-xs font-medium text-ink-secondary")
                      .children(t("posts.composer.channelsLabel")),
                    !hasChannels
                      ? h.p
                          .class("m-0 text-xs text-ink-tertiary")
                          .children(t("posts.composer.noChannels"))
                      : h.div
                          .attrs({
                            role: "group",
                            "aria-labelledby": "quick-post-channels-label",
                            "aria-describedby": channelsInvalid ? "quick-post-error" : undefined,
                          })
                          .class("flex flex-wrap gap-1.5")
                          .children(
                            ...h.props.channels.map((channel) => {
                              const selected = model.selectedChannelIds.includes(channel.id);
                              return h.button
                                .key(`composer-channel-${channel.id}`)
                                .attrs({
                                  type: "button",
                                  "aria-pressed": selected ? "true" : "false",
                                  disabled: model.submitting ? "" : undefined,
                                })
                                .class(
                                  cn(
                                    "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-2.5 " +
                                      "text-xs font-medium transition-[background-color,box-shadow,color] duration-120 " +
                                      "disabled:cursor-not-allowed disabled:opacity-50",
                                    selected
                                      ? "bg-surface-tab-active text-ink-primary shadow-pill-ring-active"
                                      : "bg-surface-control text-ink-secondary shadow-pill-ring hover:bg-surface-active hover:text-ink-primary",
                                  ),
                                )
                                .on("click", QuickPostDialogMsg.ToggledChannel({ id: channel.id }))
                                .children(
                                  BadgeDot(h, channel.color),
                                  h.span.class("max-w-[160px] truncate").children(channel.label),
                                  selected
                                    ? icon(h, Check, { class: "size-3 text-brand" })
                                    : undefined,
                                );
                            }),
                          ),
                  ),
                  h.div.class("flex flex-col gap-2").children(
                    h.button
                      .attrs({
                        type: "button",
                        role: "switch",
                        "aria-checked": model.scheduleEnabled ? "true" : "false",
                        disabled:
                          model.submitting || (!model.scheduleEnabled && !hasChannels)
                            ? ""
                            : undefined,
                      })
                      .class(
                        "inline-flex w-fit cursor-pointer items-center gap-2 rounded-control " +
                          "py-1 text-xs font-medium text-ink-secondary hover:text-ink-primary " +
                          "disabled:cursor-not-allowed disabled:opacity-50",
                      )
                      .on("click", QuickPostDialogMsg.ToggledSchedule())
                      .children(
                        h.span
                          .attr("aria-hidden", "true")
                          .class(
                            cn(
                              "inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-[background-color,box-shadow] duration-120",
                              model.scheduleEnabled
                                ? "bg-brand"
                                : "bg-canvas ring-1 ring-inset ring-ink-tertiary",
                            ),
                          )
                          .children(
                            h.span.class(
                              cn(
                                "size-3 rounded-full transition-[translate,background-color] duration-120",
                                model.scheduleEnabled
                                  ? "translate-x-3 bg-white shadow-xs"
                                  : "translate-x-0 bg-ink-tertiary",
                              ),
                            ),
                          ),
                        icon(h, Clock, { class: "size-3.5 text-ink-tertiary" }),
                        t("posts.composer.scheduleToggle"),
                      ),
                    model.scheduleEnabled
                      ? h.div.class("flex flex-col gap-1").children(
                          h.label
                            .attrs({ for: "quick-post-schedule-at" })
                            .class("text-xs font-medium text-ink-secondary")
                            .children(t("posts.composer.scheduleAtLabel")),
                          h.input
                            .attrs({
                              id: "quick-post-schedule-at",
                              type: "datetime-local",
                              disabled: model.submitting ? "" : undefined,
                              "aria-invalid": scheduleInvalid ? "true" : undefined,
                              "aria-describedby": scheduleInvalid ? "quick-post-error" : undefined,
                            })
                            .props({ value: model.scheduleAt })
                            .class(
                              "h-8 w-full rounded-control border border-control bg-canvas px-2.5 " +
                                "text-[13px] text-ink-primary tabular-nums " +
                                "focus-visible:border-brand focus-visible:outline-[1.5px] " +
                                "focus-visible:outline-offset-0 focus-visible:outline-[var(--peal-focus-ring)] " +
                                "disabled:cursor-not-allowed disabled:opacity-50",
                            )
                            .on("input", (event) =>
                              QuickPostDialogMsg.ScheduleAtChanged({ value: event.value }),
                            ),
                        )
                      : undefined,
                  ),
                  h.div
                    .attrs({ "aria-live": "assertive", "aria-atomic": "true" })
                    .class(model.error === null ? "sr-only" : undefined)
                    .children(
                      model.error === null
                        ? undefined
                        : h.div
                            .id("quick-post-error")
                            .attrs({ role: "alert" })
                            .class(
                              "rounded-control bg-danger-soft px-3 py-2 text-xs break-words text-danger-text",
                            )
                            .children(model.error),
                    ),
                  DialogFooter(h).children(
                    Button(h, {
                      variant: "secondary",
                      size: "sm",
                      props: { disabled: model.submitting },
                      onPress: QuickPostDialogMsg.Closed(),
                    }).children(t("common.cancel")),
                    Button(h, {
                      variant: "default",
                      size: "sm",
                      loading: model.submitting,
                      props: { type: "submit" },
                    }).children(
                      model.scheduleEnabled
                        ? t("posts.composer.scheduleButton")
                        : t("posts.composer.saveDraft"),
                    ),
                  ),
                ),
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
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
    }),
  ),
  pendingAction: Schema.NullOr(InspectorActionSchema),
});

const InspectorPanelMsg = UiSchema.TaggedEnum({
  ClickedApprove: { requestId: RequestId, subjectHash: Schema.String },
  ClickedReject: { requestId: RequestId, subjectHash: Schema.String },
  ClickedUnschedule: {},
  ClickedCancel: {},
  ClickedDelete: {},
  DetailsDenied: { tag: DenialTagSchema },
});

const InspectorPanelEvents = UiSchema.TaggedEnum({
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

    const statusBadge =
      written !== null
        ? displayStatusOfWritten(written.status)
        : preview !== null
          ? displayStatusOf(preview)
          : null;

    const scheduleInfo: {
      readonly at: DateTime.Utc;
      readonly timeZone?: string | undefined;
    } | null =
      written !== null
        ? written.status._tag === "Draft"
          ? null
          : written.status._tag === "Cancelled"
            ? written.status.schedule === null
              ? null
              : { at: written.status.schedule.at, timeZone: written.status.schedule.timeZone }
            : { at: written.status.schedule.at, timeZone: written.status.schedule.timeZone }
        : preview?.scheduledAt !== null && preview?.scheduledAt !== undefined
          ? { at: preview.scheduledAt }
          : null;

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

    const partTexts =
      written !== null
        ? written.content.parts.map((part) => part.text.trim()).filter((text) => text !== "")
        : preview !== null && (preview.firstLine ?? "").trim() !== ""
          ? [preview.firstLine!.trim()]
          : [];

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

    return h.div.class("flex flex-col gap-4 text-[13px]").children(
      h.div
        .class("flex flex-wrap items-center gap-1.5")
        .children(
          statusBadge === null
            ? undefined
            : Badge(h).children(BadgeDot(h, statusBadge.color), statusBadge.label),
          detailsRes.waiting
            ? h.span
                .attrs({ role: "status", "aria-live": "polite" })
                .class("text-[11px] text-ink-tertiary")
                .children(t("common.loading"))
            : undefined,
        ),
      h.div.class("flex flex-col gap-1.5").children(
        h.h3
          .class("m-0 text-xs font-medium text-ink-tertiary")
          .children(t("posts.inspector.preview")),
        h.div
          .attrs({ "aria-live": "assertive", "aria-atomic": "true" })
          .class(detailsFailedWithoutState ? undefined : "sr-only")
          .children(
            detailsFailedWithoutState
              ? h.p
                  .attrs({ role: "alert" })
                  .class("m-0 text-xs text-danger-text")
                  .children(t("posts.error.load"))
              : undefined,
          ),
        detailsFailedWithoutState
          ? undefined
          : partTexts.length > 0
            ? h.div
                .class("flex flex-col gap-2")
                .children(
                  ...partTexts.map((text, index) =>
                    h.p
                      .key(`part-${index}`)
                      .class(
                        "m-0 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink-secondary",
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
                ),
      ),
      Separator(h),
      h.dl.class("m-0 grid grid-cols-[88px_minmax(0,1fr)] gap-y-2.5 text-xs").children(
        scheduleInfo === null
          ? undefined
          : h.dt.class("text-ink-tertiary").children(t("posts.inspector.scheduled")),
        scheduleInfo === null
          ? undefined
          : h.dd
              .class("m-0 min-w-0 break-words text-ink-primary tabular-nums")
              .children(
                formatDateTime(DateTime.toEpochMillis(scheduleInfo.at), scheduleInfo.timeZone),
              ),
        preview === null
          ? undefined
          : h.dt.class("text-ink-tertiary").children(t("posts.inspector.created")),
        preview === null
          ? undefined
          : h.dd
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
                };
                return Badge(h, { class: "max-w-full" })
                  .key(`target-${target.id}`)
                  .children(
                    BadgeDot(h, info.color),
                    h.span.class("min-w-0 truncate").children(info.label),
                    target.statusLabel !== null
                      ? h.span
                          .class("ml-1 shrink-0 text-[10px] text-ink-tertiary")
                          .children(`· ${target.statusLabel}`)
                      : undefined,
                  );
              })),
        ),
      ),
      canApprove || canUnschedule || canCancel || canDelete ? Separator(h) : undefined,
      canApprove || canUnschedule || canCancel || canDelete
        ? h.div.class("flex flex-wrap items-center gap-1.5").children(
            canApprove && written.status._tag === "PendingApproval"
              ? Button(h, {
                  variant: "default",
                  size: "sm",
                  loading: h.props.pendingAction === "approve",
                  props: { disabled: anyPending },
                  onPress: InspectorPanelMsg.ClickedApprove({
                    requestId: written.status.requestId,
                    subjectHash: written.status.subjectHash,
                  }),
                }).children(t("posts.action.approve"))
              : undefined,
            canApprove && written.status._tag === "PendingApproval"
              ? Button(h, {
                  variant: "secondary",
                  size: "sm",
                  loading: h.props.pendingAction === "reject",
                  props: { disabled: anyPending },
                  onPress: InspectorPanelMsg.ClickedReject({
                    requestId: written.status.requestId,
                    subjectHash: written.status.subjectHash,
                  }),
                }).children(t("posts.action.reject"))
              : undefined,
            canUnschedule
              ? Button(h, {
                  variant: "secondary",
                  size: "sm",
                  loading: h.props.pendingAction === "unschedule",
                  props: { disabled: anyPending },
                  onPress: InspectorPanelMsg.ClickedUnschedule(),
                }).children(t("posts.action.unschedule"))
              : undefined,
            canCancel
              ? Button(h, {
                  variant: "outline",
                  size: "sm",
                  loading: h.props.pendingAction === "cancel",
                  props: { disabled: anyPending },
                  onPress: InspectorPanelMsg.ClickedCancel(),
                }).children(t("posts.action.cancel"))
              : undefined,
            canDelete
              ? Button(h, {
                  variant: "destructive",
                  size: "sm",
                  loading: h.props.pendingAction === "delete",
                  props: { disabled: anyPending },
                  onPress: InspectorPanelMsg.ClickedDelete(),
                }).children(icon(h, Trash2, { class: "size-3" }), t("posts.action.delete"))
              : undefined,
          )
        : undefined,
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
