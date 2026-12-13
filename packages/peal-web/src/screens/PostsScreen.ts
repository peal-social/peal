import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, type Component, Router, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import { AlertCircle, Check, Clock, Trash2, X } from "lucide";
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
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { CollectionHeader } from "#collection/CollectionHeader";
import {
  CollectionList,
  flattenGroupedRows,
  SelectionBar,
  stepActiveItemId,
  type ContextAction,
} from "#collection/CollectionList";
import { DisplayPopover } from "#collection/DisplayPopover";
import {
  ActiveFilterCard,
  buildFacetViews,
  FilteredFooter,
  FilterMenuPopover,
} from "#collection/FilterBar";
import type { CollectionIcon } from "#collection/icons";
import {
  applyFilters,
  CollectionDisplaySchema,
  FilterRuleSchema,
  groupAndSortItems,
  parseFilters,
  pruneSelection,
  removeFilterFacet,
  serializeFilters,
  toggleArrayValue,
  toggleFilterOperator,
  toggleFilterValue,
  type FacetSpec,
  type FilterRule,
  type GroupSpec,
  type SortSpec,
} from "#collection/model";
import { SplitInspector } from "#collection/SplitInspector";
import { cn } from "#lib/cn";
import { t, type MessageKey } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatDateTime, formatShortDate } from "#lib/intl-cache";
import { channelSummaryOf, shortEntityCode } from "#lib/platforms";
import { AppRoute } from "#routes";
import {
  ComposeUiMessage,
  ComposeUiProvider,
  ShellUiMessage,
  ShellUiProvider,
} from "#shell/providers";
import {
  PostPreviewMessage,
  PostPreviewProvider,
  PublishingUI,
  SocialAccountsUI,
} from "#sync/domain";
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
import { Empty } from "#ui/empty";
import { EmptyPostsIllustration } from "#ui/empty-illustrations";
import { Separator } from "#ui/separator";

const statusOrder: ReadonlyArray<Listed> = [
  "pendingApproval",
  "scheduled",
  "draft",
  "publishing",
  "finished",
  "cancelled",
];

const statusMeta: Readonly<Record<Listed, { readonly label: string; readonly color: string }>> = {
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

const displayStatusOf = (row: PostRow): { readonly label: string; readonly color: string } => {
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

const shortPostCode = shortEntityCode;

const titleOfRow = (row: PostRow): string => {
  const first = (row.firstLine ?? "").trim();
  return first === "" ? t("posts.untitled") : first;
};

const formatDomainError = (failure: unknown): string => {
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

const viewTabs = [
  { id: "all", label: t("posts.tab.all") },
  { id: "approval", label: t("posts.status.approval") },
  { id: "scheduled", label: t("posts.status.scheduled") },
  { id: "drafts", label: t("nav.drafts") },
] as const;

const layoutOptions = [
  { id: "list", label: t("posts.layout.list"), icon: "list" as const },
  { id: "board", label: t("posts.layout.board"), icon: "board" as const },
];

const propertyOptions = [
  { id: "code", label: t("posts.prop.code") },
  { id: "channel", label: t("posts.prop.channel") },
  { id: "date", label: t("posts.prop.date") },
];

const rowContextActions: ReadonlyArray<ContextAction> = [
  { value: "inspect", label: t("posts.action.inspect") },
  { value: "unschedule", label: t("posts.action.unschedule") },
  { value: "cancel", label: t("posts.action.cancel") },
  { value: "delete", label: t("posts.action.delete"), destructive: true, separatorBefore: true },
];

const pad2 = (value: number): string => String(value).padStart(2, "0");

const detectBrowserTimeZone = (): TimeZone => {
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

const emptyQuickPostState = (timeZone: TimeZone) => ({
  body: "",
  selectedChannelIds: [] as Array<SocialAccountId>,
  scheduleEnabled: false,
  scheduleAt: "",
  timeZone,
  submitting: false,
  createdPostId: null,
  createdSnapshot: null,
  error: null,
  errorField: null,
});

const QuickPostDialog = Html.component({
  name: "QuickPostDialog",
  restore: false,
  props: QuickPostDialogProps,
  model: QuickPostDialogModel,
  message: QuickPostDialogMsg,
  events: QuickPostDialogEvents,
}).make({
  init: () => emptyQuickPostState(Schema.decodeSync(TimeZone)("UTC")),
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

      // If an earlier CreatePost succeeded (e.g. before a SchedulePost failure),
      // avoid duplicating the draft: edit via EditPost if dirty, or reuse directly.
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
                  message: formatDomainError(failure),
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
                  message: formatDomainError(failure),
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
                  message: formatDomainError(failure),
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
                message: formatDomainError(failure),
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
                          "w-full resize-y rounded-control border border-control bg-canvas px-2.5 py-2 " +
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
                              "inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors duration-120",
                              model.scheduleEnabled
                                ? "bg-brand"
                                : "bg-surface-overlay-active ring-1 ring-inset ring-control",
                            ),
                          )
                          .children(
                            h.span.class(
                              cn(
                                "size-3 rounded-full bg-white shadow-xs transition-transform duration-120",
                                model.scheduleEnabled ? "translate-x-3" : "translate-x-0",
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

const PendingPostActionSchema = Schema.Struct({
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
 * Mutations are emitted to `PostsScreen` so optimistic list/tab removals
 * never unmount the panel while an RPC is still in flight.
 */
const PostInspectorPanel = Html.component({
  name: "PostInspectorPanel",
  restore: false,
  props: InspectorPanelProps,
  model: Schema.Null,
  message: InspectorPanelMsg,
  events: InspectorPanelEvents,
  reads: {
    preview: { owner: PostPreviewProvider, optional: true },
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

    // Never fall back to stale `preview.scheduledAt` once authoritative `written` state is loaded.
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
      // Status + loading indicator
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
      // Full body preview
      h.div.class("flex flex-col gap-1.5").children(
        h.h3
          .class("m-0 text-xs font-medium text-ink-tertiary")
          .children(t("posts.inspector.preview")),
        detailsFailedWithoutState
          ? h.p
              .attrs({ role: "alert" })
              .class("m-0 text-xs text-danger-text")
              .children(t("posts.error.load"))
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
      // Key-value metadata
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
                  label: shortPostCode(target.accountId),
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
      // Live mutation actions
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
const ComposeAutoOpener = Html.component({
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

const UrlSearchSyncProps = Schema.Struct({
  view: Schema.NullOr(Schema.String),
  filter: Schema.NullOr(Schema.String),
});

const UrlSearchSyncEvents = UiSchema.TaggedEnum({
  Changed: {
    view: Schema.NullOr(Schema.String),
    filter: Schema.NullOr(Schema.String),
  },
});

/**
 * Keyed observer syncing external URL search-param navigations (e.g. clicking
 * the sidebar `"Posts"` link while on `/posts?view=drafts`) into `PostsScreen`
 * without remounting the screen or losing local queries.
 */
const UrlSearchSync = Html.component({
  name: "PostsUrlSearchSync",
  restore: false,
  props: UrlSearchSyncProps,
  model: Schema.Null,
  message: Schema.Never,
  events: UrlSearchSyncEvents,
}).make({
  init: ($) =>
    $.set(null).emit(UrlSearchSyncEvents.Changed({ view: $.props.view, filter: $.props.filter })),
  update: ($) => $.model,
  view: (h) => h.span.attr("aria-hidden", "true").class("hidden"),
});

const PostsScreenProps = Schema.Struct({
  workspace: Schema.String,
  workspaceId: WorkspaceId,
  initialView: Schema.optionalKey(Schema.String),
  initialFilter: Schema.optionalKey(Schema.String),
});

const PostsScreenModel = Schema.Struct({
  favorite: Schema.Boolean,
  activeTab: Schema.String,
  filterOpen: Schema.Boolean,
  displayOpen: Schema.Boolean,
  inspectorOpen: Schema.Boolean,
  composerOpen: Schema.Boolean,
  composerSeq: Schema.Finite,
  rules: Schema.Array(FilterRuleSchema),
  display: CollectionDisplaySchema,
  collapsedGroups: Schema.Array(Schema.String),
  activeId: Schema.NullOr(Schema.String),
  scrollSeq: Schema.Finite,
  selectedIds: Schema.Array(Schema.String),
  pendingInspectorActions: Schema.Array(PendingPostActionSchema),
  pendingActionSeq: Schema.Finite,
  errorBanner: Schema.NullOr(Schema.String),
  handledDenial: Schema.NullOr(DenialTagSchema),
});

type PostsScreenState = typeof PostsScreenModel.Type;

const PostsScreenMsg = UiSchema.TaggedEnum({
  ToggledFavorite: {},
  SelectedTab: { id: Schema.String },
  SyncedExternalSearch: {
    view: Schema.NullOr(Schema.String),
    filter: Schema.NullOr(Schema.String),
  },
  SetFilterOpen: { open: Schema.Boolean },
  SetDisplayOpen: { open: Schema.Boolean },
  ToggledInspector: {},
  ClosedInspector: {},
  OpenedComposer: {},
  ClosedComposer: {},
  CreatedPost: { postId: PostId },
  ToggledFilterValue: { facet: Schema.String, value: Schema.String },
  ToggledFilterOperator: { facet: Schema.String },
  RemovedFilterFacet: { facet: Schema.String },
  ClearedFilters: {},
  ChangedLayout: { layout: Schema.String },
  ChangedGroupBy: { groupBy: Schema.String },
  ChangedOrderBy: { orderBy: Schema.String },
  ToggledOrderDirection: {},
  SetShowEmptyGroups: { show: Schema.Boolean },
  ToggledProperty: { property: Schema.String },
  ToggledGroup: { groupId: Schema.String },
  ActivatedRow: { id: Schema.String },
  ToggledSelectRow: { id: Schema.String },
  ClearedSelection: {},
  SteppedRow: { delta: Schema.Literals([1, -1]) },
  ToggledActiveRowSelection: {},
  OpenedActiveRowInspector: {},
  PickedContextAction: { id: Schema.String, action: Schema.String },
  DeletedSelected: {},
  LoadedMore: {},
  InspectorRequestedApprove: { postId: PostId, requestId: RequestId, subjectHash: Schema.String },
  InspectorRequestedReject: { postId: PostId, requestId: RequestId, subjectHash: Schema.String },
  InspectorRequestedUnschedule: { postId: PostId },
  InspectorRequestedCancel: { postId: PostId },
  InspectorRequestedDelete: { postId: PostId },
  MutationSettled: {
    ok: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    denial: Schema.NullOr(DenialTagSchema),
    pending: Schema.NullOr(PendingPostActionSchema),
  },
  DismissedError: {},
  DetectedDenial: { tag: DenialTagSchema },
  ListRecovered: {},
  OpenedPalette: {},
});

const PostsScreenEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

const filterByTab = (items: ReadonlyArray<PostRow>, tab: string): ReadonlyArray<PostRow> => {
  switch (tab) {
    case "approval":
      return items.filter((row) => row.status === "pendingApproval");
    case "scheduled":
      return items.filter((row) => row.status === "scheduled" || row.status === "publishing");
    case "drafts":
      return items.filter((row) => row.status === "draft");
    default:
      return items;
  }
};

const channelOptionsOf = (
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

const buildDynamicFacets = (
  rows: ReadonlyArray<PostRow>,
  roster: Readonly<Record<string, RosterEntry>>,
  rules: ReadonlyArray<FilterRule>,
): ReadonlyArray<FacetSpec<PostRow> & { readonly icon: CollectionIcon }> => {
  const ruleChannelIds = rules
    .filter((rule) => rule.facet === "channel")
    .flatMap((rule) => rule.values);
  const channelOptions = channelOptionsOf(rows, roster, ruleChannelIds).map((opt) => ({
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

const buildDynamicGroups = (
  rows: ReadonlyArray<PostRow>,
  roster: Readonly<Record<string, RosterEntry>>,
): ReadonlyArray<GroupSpec<PostRow>> => {
  const channelBuckets = [
    ...channelOptionsOf(rows, roster),
    { id: "__unassigned__", label: t("posts.group.noChannel"), color: "#9699a3" },
  ];

  return [
    {
      id: "status",
      label: t("posts.facet.status"),
      buckets: statusOrder.map((key) => ({
        id: key,
        label: statusMeta[key].label,
        color: statusMeta[key].color,
      })),
      bucketOf: (row) => row.status,
    },
    {
      id: "channel",
      label: t("posts.facet.channel"),
      buckets: channelBuckets,
      bucketOf: (row) => row.socialAccountIds[0] ?? "__unassigned__",
    },
  ];
};

const postSorts: ReadonlyArray<SortSpec<PostRow>> = [
  {
    id: "scheduledAt",
    label: t("posts.sort.scheduledAt"),
    compare: (a, b) =>
      DateTime.toEpochMillis(a.scheduledAt ?? a.createdAt) -
      DateTime.toEpochMillis(b.scheduledAt ?? b.createdAt),
  },
  {
    id: "createdAt",
    label: t("posts.sort.createdAt"),
    compare: (a, b) => DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt),
  },
  {
    id: "title",
    label: t("posts.sort.title"),
    compare: (a, b) => titleOfRow(a).localeCompare(titleOfRow(b)),
  },
  {
    id: "code",
    label: t("posts.sort.code"),
    compare: (a, b) => a.postId.localeCompare(b.postId),
  },
];

const computePostsView = (
  model: PostsScreenState,
  rows: ReadonlyArray<PostRow>,
  roster: Readonly<Record<string, RosterEntry>>,
) => {
  const facets = buildDynamicFacets(rows, roster, model.rules);
  const groupsSpec = buildDynamicGroups(rows, roster);
  const tabPosts = filterByTab(rows, model.activeTab);
  const filteredPosts = applyFilters(tabPosts, model.rules, facets);
  const groups = groupAndSortItems(filteredPosts, {
    display: model.display,
    groups: groupsSpec,
    sorts: postSorts,
  });
  const flattened = flattenGroupedRows(
    groups,
    model.display.layout === "board" ? [] : model.collapsedGroups,
    (row) => row.postId,
  );
  return { facets, groupsSpec, tabPosts, filteredPosts, groups, flattened };
};

type PreviewSyncAction =
  | { readonly _tag: "None" }
  | { readonly _tag: "Clear" }
  | { readonly _tag: "Set"; readonly post: PostRow };

const withPreviewSync = <M, Msg, Ev, R, L>(
  step: Component.Step<M, Msg, Ev, R, L>,
  action: PreviewSyncAction,
) =>
  action._tag === "Clear"
    ? step.send(PostPreviewProvider, PostPreviewMessage.Cleared())
    : action._tag === "Set"
      ? step.send(PostPreviewProvider, PostPreviewMessage.SetPreview({ post: action.post }))
      : step;

const reconcileVisibility = (
  prevActiveId: string | null,
  next: PostsScreenState,
  rows: ReadonlyArray<PostRow>,
  roster: Readonly<Record<string, RosterEntry>>,
): {
  readonly state: PostsScreenState;
  readonly previewAction: PreviewSyncAction;
} => {
  const { flattened } = computePostsView(next, rows, roster);
  const visibleIds = flattened.visibleItemIds;
  const selectedIds = [...pruneSelection(next.selectedIds, visibleIds)];
  const activeId =
    next.activeId !== null && visibleIds.includes(next.activeId)
      ? next.activeId
      : (visibleIds[0] ?? null);
  const state: PostsScreenState = { ...next, selectedIds, activeId };

  if (activeId === null && prevActiveId !== null) {
    return { state, previewAction: { _tag: "Clear" } };
  }
  if (state.inspectorOpen && activeId !== null && activeId !== prevActiveId) {
    const row = rows.find((item) => item.postId === activeId);
    return {
      state,
      previewAction: row === undefined ? { _tag: "Clear" } : { _tag: "Set", post: row },
    };
  }
  return { state, previewAction: { _tag: "None" } };
};

const extractRowsAndRoster = (queries: {
  readonly list: AsyncResult.AsyncResult<{ readonly items: ReadonlyArray<PostRow> }, unknown>;
  readonly roster: AsyncResult.AsyncResult<
    { readonly state: Option.Option<{ readonly accounts: Readonly<Record<string, RosterEntry>> }> },
    unknown
  >;
}) => {
  const listVal = Option.getOrUndefined(AsyncResult.value(queries.list));
  const rows = listVal?.items ?? [];
  const rosterSnap = Option.getOrUndefined(AsyncResult.value(queries.roster));
  const roster: Readonly<Record<string, RosterEntry>> =
    rosterSnap === undefined
      ? {}
      : Option.getOrElse(rosterSnap.state, () => ({ accounts: {} })).accounts;
  return { rows, roster };
};

const syncSearchUrl = (workspace: string, activeTab: string, rules: ReadonlyArray<FilterRule>) => {
  const filter = serializeFilters(rules);
  return Router.replace(
    AppRoute,
    AppRoute.WorkspacePosts({
      params: { workspace },
      search: {
        ...(activeTab === "all" ? {} : { view: activeTab }),
        ...(filter === undefined ? {} : { filter }),
      },
    }),
  ).pipe(Command.asNoop);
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
const parsePostUrlFilters = (raw: string | undefined): ReadonlyArray<FilterRule> => {
  if (raw === undefined || raw.trim() === "") {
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

const matchPostMutation = <R, A, E>(
  cmd: Command.Unmatched<A, E, R, "Effect">,
  pending: typeof PendingPostActionSchema.Type | null = null,
) =>
  Command.match(cmd, {
    onSuccess: () =>
      PostsScreenMsg.MutationSettled({ ok: true, error: null, denial: null, pending }),
    onFailure: (failure) =>
      PostsScreenMsg.MutationSettled({
        ok: false,
        error: formatDomainError(failure),
        denial: extractDenialTagFromFailure(failure),
        pending,
      }),
  });

const normalizeTab = (raw: string | null | undefined): string =>
  raw !== undefined && raw !== null && viewTabs.some((tab) => tab.id === raw) ? raw : "all";

/**
 * Flagship live Posts workspace backed by `@alchemy.run/domain`
 * (`PublishingUI.List`, `PublishingUI.Details`, `SocialAccountsUI.Roster`),
 * IndexedDB offline persistence, optimistic updates, and the reusable
 * `#collection/*` engine.
 */
export const PostsScreen = Html.component({
  name: "PostsScreen",
  restore: (model) => ({
    ...model,
    filterOpen: false,
    displayOpen: false,
    composerOpen: false,
    pendingInspectorActions: [],
    errorBanner: null,
    handledDenial: null,
  }),
  props: PostsScreenProps,
  model: PostsScreenModel,
  message: PostsScreenMsg,
  events: PostsScreenEvents,
  reads: {
    compose: { owner: ComposeUiProvider, optional: true },
  },
  queries: {
    list: {
      query: PublishingUI.List,
      args: () => ({ input: {} }),
      restore: false,
      onChange: (result) => {
        if (AsyncResult.isFailure(result)) {
          const denial = extractQueryDenialTag(result.cause);
          return denial === null ? undefined : PostsScreenMsg.DetectedDenial({ tag: denial });
        }
        if (result._tag === "Success") {
          if (result.value.more._tag === "Failed") {
            const denial = extractDenialTagFromFailure(result.value.more.error);
            return denial === null ? undefined : PostsScreenMsg.DetectedDenial({ tag: denial });
          }
          return PostsScreenMsg.ListRecovered();
        }
        return undefined;
      },
    },
    roster: {
      query: SocialAccountsUI.Roster,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) => {
        if (!AsyncResult.isFailure(result)) {
          return undefined;
        }
        const denial = extractQueryDenialTag(result.cause);
        return denial === null ? undefined : PostsScreenMsg.DetectedDenial({ tag: denial });
      },
    },
  },
}).make({
  init: ({ props }) => ({
    favorite: false,
    activeTab: normalizeTab(props.initialView),
    filterOpen: false,
    displayOpen: false,
    inspectorOpen: false,
    composerOpen: false,
    composerSeq: 0,
    rules: [...parsePostUrlFilters(props.initialFilter)],
    display: {
      layout: "list",
      groupBy: "status",
      orderBy: "createdAt",
      orderDirection: "desc",
      showEmptyGroups: false,
      properties: ["code", "channel", "date"],
    },
    collapsedGroups: [],
    activeId: null,
    scrollSeq: 0,
    selectedIds: [],
    pendingInspectorActions: [],
    pendingActionSeq: 0,
    errorBanner: null,
    handledDenial: null,
  }),
  update: {
    ToggledFavorite: ($) => $.evolve({ favorite: (v) => !v }),
    SelectedTab: ($, { id }) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { state, previewAction } = reconcileVisibility(
        $.model.activeId,
        { ...$.model, activeTab: id, selectedIds: [] },
        rows,
        roster,
      );
      return withPreviewSync(
        $.set(state).run(syncSearchUrl($.props.workspace, state.activeTab, state.rules)),
        previewAction,
      );
    },
    SyncedExternalSearch: ($, { view, filter }) => {
      const nextTab = normalizeTab(view);
      const nextRules = [...parsePostUrlFilters(filter ?? undefined)];
      const normalizedNextFilter = serializeFilters(nextRules) ?? null;
      const currentFilter = serializeFilters($.model.rules) ?? null;
      if (nextTab === $.model.activeTab && normalizedNextFilter === currentFilter) {
        return $.model;
      }
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { state, previewAction } = reconcileVisibility(
        $.model.activeId,
        {
          ...$.model,
          activeTab: nextTab,
          rules: nextRules,
          selectedIds: [],
        },
        rows,
        roster,
      );
      return withPreviewSync($.set(state), previewAction);
    },
    SetFilterOpen: ($, { open }) =>
      $.evolve({ filterOpen: open, displayOpen: open ? false : $.model.displayOpen }),
    SetDisplayOpen: ($, { open }) =>
      $.evolve({ displayOpen: open, filterOpen: open ? false : $.model.filterOpen }),
    ToggledInspector: ($) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { flattened } = computePostsView($.model, rows, roster);
      const nextOpen = !$.model.inspectorOpen;
      const targetId =
        $.model.activeId !== null && flattened.visibleItemIds.includes($.model.activeId)
          ? $.model.activeId
          : (flattened.visibleItemIds[0] ?? null);
      const targetRow = rows.find((row) => row.postId === targetId) ?? null;
      const base = $.evolve({ inspectorOpen: nextOpen, activeId: targetId });
      if (!nextOpen) {
        return base.send(PostPreviewProvider, PostPreviewMessage.Cleared());
      }
      return targetRow !== null
        ? base.send(PostPreviewProvider, PostPreviewMessage.SetPreview({ post: targetRow }))
        : base;
    },
    ClosedInspector: ($) =>
      $.evolve({ inspectorOpen: false }).send(PostPreviewProvider, PostPreviewMessage.Cleared()),
    OpenedComposer: ($) => {
      const step = $.evolve({
        composerOpen: true,
        composerSeq: (seq) => seq + 1,
        filterOpen: false,
        displayOpen: false,
      });
      return $.reads.compose === true
        ? step.send(ComposeUiProvider, ComposeUiMessage.Consumed())
        : step;
    },
    ClosedComposer: ($) => $.evolve({ composerOpen: false }),
    CreatedPost: ($, { postId }) => $.evolve({ activeId: postId, errorBanner: null }),
    ToggledFilterValue: ($, { facet, value }) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const rules = [...toggleFilterValue($.model.rules, facet, value)];
      const { state, previewAction } = reconcileVisibility(
        $.model.activeId,
        { ...$.model, rules },
        rows,
        roster,
      );
      return withPreviewSync(
        $.set(state).run(syncSearchUrl($.props.workspace, state.activeTab, state.rules)),
        previewAction,
      );
    },
    ToggledFilterOperator: ($, { facet }) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const rules = [...toggleFilterOperator($.model.rules, facet)];
      const { state, previewAction } = reconcileVisibility(
        $.model.activeId,
        { ...$.model, rules },
        rows,
        roster,
      );
      return withPreviewSync(
        $.set(state).run(syncSearchUrl($.props.workspace, state.activeTab, state.rules)),
        previewAction,
      );
    },
    RemovedFilterFacet: ($, { facet }) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const rules = [...removeFilterFacet($.model.rules, facet)];
      const { state, previewAction } = reconcileVisibility(
        $.model.activeId,
        { ...$.model, rules },
        rows,
        roster,
      );
      return withPreviewSync(
        $.set(state).run(syncSearchUrl($.props.workspace, state.activeTab, state.rules)),
        previewAction,
      );
    },
    ClearedFilters: ($) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { state, previewAction } = reconcileVisibility(
        $.model.activeId,
        { ...$.model, rules: [] },
        rows,
        roster,
      );
      return withPreviewSync(
        $.set(state).run(syncSearchUrl($.props.workspace, state.activeTab, [])),
        previewAction,
      );
    },
    ChangedLayout: ($, { layout }) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { state, previewAction } = reconcileVisibility(
        $.model.activeId,
        { ...$.model, display: { ...$.model.display, layout } },
        rows,
        roster,
      );
      return withPreviewSync($.set(state), previewAction);
    },
    ChangedGroupBy: ($, { groupBy }) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { state, previewAction } = reconcileVisibility(
        $.model.activeId,
        { ...$.model, display: { ...$.model.display, groupBy }, collapsedGroups: [] },
        rows,
        roster,
      );
      return withPreviewSync($.set(state), previewAction);
    },
    ChangedOrderBy: ($, { orderBy }) => $.evolve({ display: (d) => ({ ...d, orderBy }) }),
    ToggledOrderDirection: ($) =>
      $.evolve({
        display: (d) => ({
          ...d,
          orderDirection: d.orderDirection === "asc" ? "desc" : "asc",
        }),
      }),
    SetShowEmptyGroups: ($, { show }) =>
      $.evolve({ display: (d) => ({ ...d, showEmptyGroups: show }) }),
    ToggledProperty: ($, { property }) =>
      $.evolve({
        display: (d) => ({ ...d, properties: [...toggleArrayValue(d.properties, property)] }),
      }),
    ToggledGroup: ($, { groupId }) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { state, previewAction } = reconcileVisibility(
        $.model.activeId,
        {
          ...$.model,
          collapsedGroups: [...toggleArrayValue($.model.collapsedGroups, groupId)],
        },
        rows,
        roster,
      );
      return withPreviewSync($.set(state), previewAction);
    },
    ActivatedRow: ($, { id }) => {
      const { rows } = extractRowsAndRoster($.queries);
      const row = rows.find((item) => item.postId === id) ?? null;
      const base = $.evolve({ activeId: id, inspectorOpen: true });
      return row === null
        ? base
        : base.send(PostPreviewProvider, PostPreviewMessage.SetPreview({ post: row }));
    },
    ToggledSelectRow: ($, { id }) =>
      $.evolve({
        selectedIds: (selected) => [...toggleArrayValue(selected, id)],
      }),
    ClearedSelection: ($) => $.evolve({ selectedIds: [] }),
    SteppedRow: ($, { delta }) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { flattened } = computePostsView($.model, rows, roster);
      const next = stepActiveItemId(flattened.visibleItemIds, $.model.activeId, delta);
      if (next === null || next === $.model.activeId) {
        return $.model;
      }
      const nextRow = rows.find((item) => item.postId === next) ?? null;
      const stepped = $.evolve({ activeId: next, scrollSeq: (seq) => seq + 1 });
      return $.model.inspectorOpen && nextRow !== null
        ? stepped.send(PostPreviewProvider, PostPreviewMessage.SetPreview({ post: nextRow }))
        : stepped;
    },
    ToggledActiveRowSelection: ($) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { flattened } = computePostsView($.model, rows, roster);
      const target =
        $.model.activeId !== null && flattened.visibleItemIds.includes($.model.activeId)
          ? $.model.activeId
          : (flattened.visibleItemIds[0] ?? null);
      if (target === null) {
        return $.model;
      }
      return $.evolve({
        activeId: target,
        selectedIds: (selected) => [...toggleArrayValue(selected, target)],
      });
    },
    OpenedActiveRowInspector: ($) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { flattened } = computePostsView($.model, rows, roster);
      const target =
        $.model.activeId !== null && flattened.visibleItemIds.includes($.model.activeId)
          ? $.model.activeId
          : (flattened.visibleItemIds[0] ?? null);
      if (target === null) {
        return $.evolve({ inspectorOpen: true });
      }
      const row = rows.find((item) => item.postId === target) ?? null;
      const base = $.evolve({ activeId: target, inspectorOpen: true });
      return row === null
        ? base
        : base.send(PostPreviewProvider, PostPreviewMessage.SetPreview({ post: row }));
    },
    PickedContextAction: ($, { id, action }) => {
      const postId = Schema.decodeSync(PostId)(id);
      if (action === "inspect") {
        const { rows } = extractRowsAndRoster($.queries);
        const row = rows.find((item) => item.postId === id) ?? null;
        const base = $.evolve({ activeId: id, inspectorOpen: true });
        return row === null
          ? base
          : base.send(PostPreviewProvider, PostPreviewMessage.SetPreview({ post: row }));
      }
      if (action === "unschedule") {
        return $.evolve({ errorBanner: null }).run(
          matchPostMutation(PublishingUI.UnschedulePost.make({ input: { postId } })),
        );
      }
      if (action === "cancel") {
        return $.evolve({ errorBanner: null }).run(
          matchPostMutation(PublishingUI.CancelPost.make({ input: { postId } })),
        );
      }
      if (action === "delete") {
        const deletingInspected = $.model.inspectorOpen && $.model.activeId === id;
        const step = $.evolve({
          errorBanner: null,
          inspectorOpen: deletingInspected ? false : $.model.inspectorOpen,
          activeId: deletingInspected ? null : $.model.activeId,
          selectedIds: (selected) => selected.filter((item) => item !== id),
        }).run(matchPostMutation(PublishingUI.DeletePost.make({ input: { postId } })));
        return deletingInspected
          ? step.send(PostPreviewProvider, PostPreviewMessage.Cleared())
          : step;
      }
      return $.model;
    },
    DeletedSelected: ($) => {
      const { rows, roster } = extractRowsAndRoster($.queries);
      const { flattened } = computePostsView($.model, rows, roster);
      const targets = pruneSelection($.model.selectedIds, flattened.visibleItemIds);
      if (targets.length === 0) {
        return $.model;
      }
      const deletingInspected =
        $.model.inspectorOpen && $.model.activeId !== null && targets.includes($.model.activeId);
      const commands = targets.map((id) =>
        matchPostMutation(
          PublishingUI.DeletePost.make({ input: { postId: Schema.decodeSync(PostId)(id) } }),
        ),
      );
      const step = $.evolve({
        selectedIds: [],
        errorBanner: null,
        inspectorOpen: deletingInspected ? false : $.model.inspectorOpen,
        activeId: deletingInspected ? null : $.model.activeId,
      }).run(...commands);
      return deletingInspected
        ? step.send(PostPreviewProvider, PostPreviewMessage.Cleared())
        : step;
    },
    LoadedMore: ($) => $.loadMore("list"),
    InspectorRequestedApprove: ($, { postId, requestId, subjectHash }) => {
      if ($.model.pendingInspectorActions.some((entry) => entry.postId === postId)) {
        return $.model;
      }
      const seq = $.model.pendingActionSeq + 1;
      const pending = { postId, action: "approve" as const, seq };
      return $.evolve({
        pendingActionSeq: seq,
        pendingInspectorActions: [...$.model.pendingInspectorActions, pending],
        errorBanner: null,
      }).run(
        matchPostMutation(
          PublishingUI.ApprovePost.make({ input: { postId, requestId, subjectHash } }),
          pending,
        ),
      );
    },
    InspectorRequestedReject: ($, { postId, requestId, subjectHash }) => {
      if ($.model.pendingInspectorActions.some((entry) => entry.postId === postId)) {
        return $.model;
      }
      const seq = $.model.pendingActionSeq + 1;
      const pending = { postId, action: "reject" as const, seq };
      return $.evolve({
        pendingActionSeq: seq,
        pendingInspectorActions: [...$.model.pendingInspectorActions, pending],
        errorBanner: null,
      }).run(
        matchPostMutation(
          PublishingUI.RejectPost.make({ input: { postId, requestId, subjectHash } }),
          pending,
        ),
      );
    },
    InspectorRequestedUnschedule: ($, { postId }) => {
      if ($.model.pendingInspectorActions.some((entry) => entry.postId === postId)) {
        return $.model;
      }
      const seq = $.model.pendingActionSeq + 1;
      const pending = { postId, action: "unschedule" as const, seq };
      return $.evolve({
        pendingActionSeq: seq,
        pendingInspectorActions: [...$.model.pendingInspectorActions, pending],
        errorBanner: null,
      }).run(matchPostMutation(PublishingUI.UnschedulePost.make({ input: { postId } }), pending));
    },
    InspectorRequestedCancel: ($, { postId }) => {
      if ($.model.pendingInspectorActions.some((entry) => entry.postId === postId)) {
        return $.model;
      }
      const seq = $.model.pendingActionSeq + 1;
      const pending = { postId, action: "cancel" as const, seq };
      return $.evolve({
        pendingActionSeq: seq,
        pendingInspectorActions: [...$.model.pendingInspectorActions, pending],
        errorBanner: null,
      }).run(matchPostMutation(PublishingUI.CancelPost.make({ input: { postId } }), pending));
    },
    InspectorRequestedDelete: ($, { postId }) => {
      if ($.model.pendingInspectorActions.some((entry) => entry.postId === postId)) {
        return $.model;
      }
      const seq = $.model.pendingActionSeq + 1;
      const pending = { postId, action: "delete" as const, seq };
      return $.evolve({
        pendingActionSeq: seq,
        pendingInspectorActions: [...$.model.pendingInspectorActions, pending],
        errorBanner: null,
        inspectorOpen: false,
        activeId: $.model.activeId === postId ? null : $.model.activeId,
        selectedIds: (selected) => selected.filter((id) => id !== postId),
      })
        .send(PostPreviewProvider, PostPreviewMessage.Cleared())
        .run(matchPostMutation(PublishingUI.DeletePost.make({ input: { postId } }), pending));
    },
    MutationSettled: ($, { ok, error, denial, pending }) => {
      const nextPending =
        pending === null
          ? $.model.pendingInspectorActions
          : $.model.pendingInspectorActions.filter((entry) => entry.seq !== pending.seq);
      if (denial !== null) {
        if ($.model.handledDenial === denial) {
          return $.evolve({ pendingInspectorActions: nextPending, errorBanner: error });
        }
        const marked = $.evolve({
          pendingInspectorActions: nextPending,
          errorBanner: error,
          handledDenial: denial,
        });
        if (denial === "Unauthorized") {
          return marked.send(AuthProvider, AuthMessage.SignOutRequested());
        }
        if (denial === "WorkspaceNotFound") {
          return marked.emit(
            PostsScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }),
          );
        }
        return marked;
      }
      return ok
        ? $.evolve({ pendingInspectorActions: nextPending, handledDenial: null })
        : $.evolve({ pendingInspectorActions: nextPending, errorBanner: error });
    },
    DismissedError: ($) => $.evolve({ errorBanner: null, handledDenial: null }),
    ListRecovered: ($) =>
      $.model.handledDenial === null ? $.model : $.evolve({ handledDenial: null }),
    DetectedDenial: ($, { tag }) => {
      if ($.model.handledDenial === tag) {
        return $.model;
      }
      const next = $.evolve({ handledDenial: tag });
      if (tag === "Unauthorized") {
        return next.send(AuthProvider, AuthMessage.SignOutRequested());
      }
      if (tag === "WorkspaceNotFound") {
        return next.emit(PostsScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }));
      }
      return next.evolve({ errorBanner: t("posts.error.permission") });
    },
    OpenedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenPalette()),
  },
  subscriptions: ({ model }) =>
    model.composerOpen
      ? []
      : [
          HtmlSubscription.keySequences(
            [
              { key: "j", message: PostsScreenMsg.SteppedRow({ delta: 1 }) },
              { key: "k", message: PostsScreenMsg.SteppedRow({ delta: -1 }) },
              { key: "x", message: PostsScreenMsg.ToggledActiveRowSelection() },
              { key: "o", message: PostsScreenMsg.OpenedActiveRowInspector() },
              { key: "f", message: PostsScreenMsg.SetFilterOpen({ open: true }) },
              { key: "c", message: PostsScreenMsg.OpenedComposer() },
              {
                key: "i",
                mod: true,
                whileModal: model.inspectorOpen,
                whileTyping: true,
                message: PostsScreenMsg.ToggledInspector(),
              },
              ...(model.selectedIds.length > 0 && !model.filterOpen && !model.displayOpen
                ? [{ key: "Escape", message: PostsScreenMsg.ClearedSelection() }]
                : []),
            ],
            { preventDefault: true },
          ),
        ],
  view: (h, model) => {
    const listRes = h.queries.list;
    const listData = Option.getOrUndefined(AsyncResult.value(listRes));
    const { rows, roster } = extractRowsAndRoster(h.queries);

    const rosterSummaries: Record<string, { readonly label: string; readonly color: string }> = {};
    for (const id of Object.keys(roster)) {
      rosterSummaries[id] = channelSummaryOf(id, roster);
    }

    const activeChannels = Object.entries(roster)
      .filter(([, entry]) => entry.status !== "disabled" && entry.status !== "pending")
      .map(([id]) => {
        const summary = channelSummaryOf(id, roster);
        return {
          id: Schema.decodeSync(SocialAccountId)(id),
          label: summary.label,
          color: summary.color,
        };
      })
      .toSorted((a, b) => a.label.localeCompare(b.label));

    const { facets, groupsSpec, tabPosts, filteredPosts, groups, flattened } = computePostsView(
      model,
      rows,
      roster,
    );
    const hiddenByFilters = tabPosts.length - filteredPosts.length;
    const visibleSelected = pruneSelection(model.selectedIds, flattened.visibleItemIds);
    const facetViews = buildFacetViews(tabPosts, model.rules, facets);
    const visibleProps = new Set(model.display.properties);
    const visibleIdSet = new Set(flattened.visibleItemIds);
    const activePostId =
      model.activeId !== null && visibleIdSet.has(model.activeId)
        ? model.activeId
        : (flattened.visibleItemIds[0] ?? null);
    const inspectedPost =
      activePostId !== null ? filteredPosts.find((row) => row.postId === activePostId) : undefined;

    const listFailedWithoutCache = AsyncResult.isFailure(listRes) && listData === undefined;
    const listLoadingInitial = listRes._tag === "Initial" && listRes.waiting;
    const loadMoreState = listData?.more;
    const loadMoreFailed = loadMoreState !== undefined && loadMoreState._tag === "Failed";
    const alertText =
      model.errorBanner ??
      (listFailedWithoutCache
        ? t("posts.error.load")
        : loadMoreFailed
          ? t("posts.error.loadMore")
          : null);

    const renderListFooter = () =>
      h.div.class("flex flex-col").children(
        loadMoreState !== undefined && loadMoreState._tag !== "End"
          ? h.div.class("flex justify-center py-3").children(
              Button(h, {
                variant: "pill",
                size: "pill",
                loading: loadMoreState._tag === "Loading",
                onPress: PostsScreenMsg.LoadedMore(),
              }).children(t("posts.loadMore")),
            )
          : undefined,
        FilteredFooter(h, {
          hiddenCount: hiddenByFilters,
          onClear: PostsScreenMsg.ClearedFilters(),
        }),
      );

    const urlSearchKey = `${h.props.initialView ?? ""}|${h.props.initialFilter ?? ""}`;

    return h.div.class("flex min-h-0 flex-1 flex-col").children(
      h.reads.compose === true
        ? ComposeAutoOpener(h, {
            key: "posts-compose-auto-opener",
            onEmit: {
              Triggered: () => PostsScreenMsg.OpenedComposer(),
            },
          })
        : undefined,
      UrlSearchSync(h, {
        key: `posts-url-sync-${urlSearchKey}`,
        props: {
          view: h.props.initialView ?? null,
          filter: h.props.initialFilter ?? null,
        },
        onEmit: {
          Changed: ({ view, filter }) => PostsScreenMsg.SyncedExternalSearch({ view, filter }),
        },
      }),
      CollectionHeader(h, {
        title: t("posts.title"),
        count: filteredPosts.length,
        favorite: model.favorite,
        onToggleFavorite: PostsScreenMsg.ToggledFavorite(),
        onNotifications: PostsScreenMsg.OpenedPalette(),
        primaryAction: {
          label: t("posts.new"),
          onPress: PostsScreenMsg.OpenedComposer(),
        },
        tabs: [...viewTabs],
        activeTab: model.activeTab,
        onSelectTab: (id) => PostsScreenMsg.SelectedTab({ id }),
        filterControl: FilterMenuPopover(h, {
          key: "posts-filter-menu",
          props: {
            open: model.filterOpen,
            facets: [...facetViews],
            rules: [...model.rules],
            triggerMode: "header",
          },
          onEmit: {
            RequestedOpen: () => PostsScreenMsg.SetFilterOpen({ open: true }),
            RequestedClose: () => PostsScreenMsg.SetFilterOpen({ open: false }),
            ToggledValue: ({ facet, value }) => PostsScreenMsg.ToggledFilterValue({ facet, value }),
          },
        }),
        displayControl: DisplayPopover(h, {
          key: "posts-display-popover",
          props: {
            open: model.displayOpen,
            display: model.display,
            layouts: layoutOptions,
            groupOptions: groupsSpec.map((g) => ({ id: g.id, label: g.label })),
            sortOptions: postSorts.map((s) => ({ id: s.id, label: s.label })),
            propertyOptions,
          },
          onEmit: {
            RequestedOpen: () => PostsScreenMsg.SetDisplayOpen({ open: true }),
            RequestedClose: () => PostsScreenMsg.SetDisplayOpen({ open: false }),
            ChangedLayout: ({ layout }) => PostsScreenMsg.ChangedLayout({ layout }),
            ChangedGroupBy: ({ groupBy }) => PostsScreenMsg.ChangedGroupBy({ groupBy }),
            ChangedOrderBy: ({ orderBy }) => PostsScreenMsg.ChangedOrderBy({ orderBy }),
            ToggledOrderDirection: () => PostsScreenMsg.ToggledOrderDirection(),
            SetShowEmptyGroups: ({ show }) => PostsScreenMsg.SetShowEmptyGroups({ show }),
            ToggledProperty: ({ property }) => PostsScreenMsg.ToggledProperty({ property }),
          },
        }),
        inspectorOpen: model.inspectorOpen,
        onToggleInspector: PostsScreenMsg.ToggledInspector(),
        onOpenAgent: PostsScreenMsg.OpenedPalette(),
      }),
      // Persistent assertive live container so VoiceOver/WebKit reliably announces
      // newly inserted error alerts without exposing an empty `role="alert"` node.
      h.div.attrs({ "aria-live": "assertive", "aria-atomic": "true" }).children(
        alertText === null
          ? undefined
          : h.div
              .attrs({ role: "alert" })
              .class(
                "mx-2 mt-1.5 flex items-start justify-between gap-2 rounded-control " +
                  "bg-danger-soft px-3 py-1.5 text-xs text-danger-text",
              )
              .children(
                h.div
                  .class("flex min-w-0 flex-1 items-start gap-2")
                  .children(
                    icon(h, AlertCircle, { class: "mt-0.5 size-3.5 shrink-0" }),
                    h.span.class("min-w-0 break-words").children(alertText),
                  ),
                model.errorBanner !== null
                  ? Button(h, {
                      variant: "pill-ghost",
                      size: "icon-xs",
                      onPress: PostsScreenMsg.DismissedError(),
                    })
                      .attr("aria-label", t("posts.error.dismiss"))
                      .children(icon(h, X, { class: "size-3" }))
                  : undefined,
              ),
      ),
      // Main list/board body + collapsible split inspector
      h.div.class("flex min-h-0 flex-1 overflow-hidden").children(
        h.div.class("relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden").children(
          ActiveFilterCard(h, {
            key: "posts-active-filters",
            props: {
              facets: [...facetViews],
              rules: [...model.rules],
            },
            onEmit: {
              ToggledOperator: ({ facet }) => PostsScreenMsg.ToggledFilterOperator({ facet }),
              ToggledValue: ({ facet, value }) =>
                PostsScreenMsg.ToggledFilterValue({ facet, value }),
              RemovedFacet: ({ facet }) => PostsScreenMsg.RemovedFilterFacet({ facet }),
              ClearedAll: () => PostsScreenMsg.ClearedFilters(),
            },
          }),
          listLoadingInitial
            ? h.div
                .attrs({ role: "status", "aria-live": "polite" })
                .class("flex flex-1 items-center justify-center p-8 text-xs text-ink-tertiary")
                .children(t("posts.loading"))
            : flattened.rows.length === 0
              ? h.div
                  .class(
                    "flex flex-1 flex-col overflow-y-auto pb-[calc(5.5rem+env(safe-area-inset-bottom))] tablet:pb-6",
                  )
                  .children(
                    Empty(h, {
                      illustration: EmptyPostsIllustration(h),
                      title:
                        hiddenByFilters > 0
                          ? t("posts.filteredEmpty.title")
                          : t("posts.empty.title"),
                      description:
                        hiddenByFilters > 0
                          ? t("posts.filteredEmpty.description")
                          : t("posts.empty.description"),
                      action:
                        hiddenByFilters > 0
                          ? undefined
                          : Button(h, {
                              variant: "pill",
                              size: "pill",
                              onPress: PostsScreenMsg.OpenedComposer(),
                            }).children(t("posts.new")),
                    }),
                    renderListFooter(),
                  )
              : model.display.layout === "board"
                ? h.div
                    .class(
                      "flex min-h-0 flex-1 flex-col overflow-y-auto pb-[calc(5.5rem+env(safe-area-inset-bottom))] tablet:pb-6",
                    )
                    .children(
                      h.div
                        .attrs({ role: "region", "aria-label": t("posts.layout.board") })
                        .class("flex min-h-0 flex-1 gap-2 overflow-x-auto px-2")
                        .children(
                          ...groups.map((group) =>
                            h.section
                              .key(`board-col-${group.id}`)
                              .attr("aria-label", group.label || t("posts.title"))
                              .class(
                                "flex w-[280px] shrink-0 flex-col rounded-control border-[0.5px] " +
                                  "border-hairline bg-surface-subtle p-2",
                              )
                              .children(
                                h.div
                                  .class("mb-2 flex items-center gap-2 px-1 py-0.5")
                                  .children(
                                    group.color === undefined
                                      ? undefined
                                      : h.span
                                          .attr("aria-hidden", "true")
                                          .class("size-2 shrink-0 rounded-full")
                                          .style({ backgroundColor: group.color }),
                                    h.h2
                                      .class("m-0 truncate text-xs font-medium text-ink-primary")
                                      .children(group.label || t("posts.title")),
                                    h.span
                                      .class("text-xs text-ink-tertiary tabular-nums")
                                      .children(String(group.items.length)),
                                  ),
                                h.div
                                  .class("flex flex-1 flex-col gap-1.5 overflow-y-auto")
                                  .children(
                                    ...group.items.map((post) => {
                                      const firstAccountId = post.socialAccountIds[0];
                                      const channel =
                                        firstAccountId === undefined
                                          ? null
                                          : channelSummaryOf(firstAccountId, roster);
                                      const extraChannels = Math.max(
                                        0,
                                        post.socialAccountIds.length - 1,
                                      );
                                      const active = activePostId === post.postId;
                                      const dateMs = DateTime.toEpochMillis(
                                        post.scheduledAt ?? post.createdAt,
                                      );
                                      return h.button
                                        .key(`board-card-${post.postId}`)
                                        .attrs({
                                          type: "button",
                                          "aria-current": active ? "true" : undefined,
                                        })
                                        .class(
                                          cn(
                                            "flex w-full cursor-pointer flex-col gap-2 rounded-control " +
                                              "border-[0.5px] border-hairline bg-canvas p-2.5 text-left " +
                                              "transition-[background-color,border-color] duration-120 hover:bg-surface-active/60",
                                            active && "border-brand",
                                          ),
                                        )
                                        .on(
                                          "click",
                                          PostsScreenMsg.ActivatedRow({ id: post.postId }),
                                        )
                                        .children(
                                          visibleProps.has("code")
                                            ? h.span
                                                .class("text-[11px] text-ink-tertiary tabular-nums")
                                                .children(shortPostCode(post.postId))
                                            : undefined,
                                          h.span
                                            .class(
                                              "line-clamp-2 break-words text-[13px] font-medium text-ink-primary",
                                            )
                                            .children(titleOfRow(post)),
                                          h.div
                                            .class(
                                              "flex min-w-0 items-center justify-between gap-2",
                                            )
                                            .children(
                                              visibleProps.has("channel") && channel !== null
                                                ? Badge(h, {
                                                    class: "min-w-0 shrink max-w-full",
                                                  }).children(
                                                    BadgeDot(h, channel.color),
                                                    h.span
                                                      .class("min-w-0 truncate")
                                                      .children(channel.label),
                                                    extraChannels > 0
                                                      ? h.span
                                                          .class(
                                                            "shrink-0 text-ink-tertiary tabular-nums",
                                                          )
                                                          .children(`+${extraChannels}`)
                                                      : undefined,
                                                  )
                                                : undefined,
                                              visibleProps.has("date")
                                                ? h.span
                                                    .class(
                                                      "shrink-0 text-[11px] text-ink-tertiary tabular-nums",
                                                    )
                                                    .children(formatShortDate(dateMs))
                                                : undefined,
                                            ),
                                        );
                                    }),
                                  ),
                              ),
                          ),
                        ),
                      renderListFooter(),
                    )
                : CollectionList(h, {
                    key: "posts-virtual-list",
                    flattened,
                    activeId: activePostId,
                    selectedIds: visibleSelected,
                    scrollSeq: model.scrollSeq,
                    listLabel: t("posts.title"),
                    getRowLabel: titleOfRow,
                    onToggleGroup: (groupId) => PostsScreenMsg.ToggledGroup({ groupId }),
                    onQuickAddInGroup: () => PostsScreenMsg.OpenedComposer(),
                    onActivateRow: (id) => PostsScreenMsg.ActivatedRow({ id }),
                    onToggleSelectRow: (id) => PostsScreenMsg.ToggledSelectRow({ id }),
                    contextActions: rowContextActions,
                    onContextAction: (id, action) =>
                      PostsScreenMsg.PickedContextAction({ id, action }),
                    footer: renderListFooter(),
                    renderRow: (rowH, post) => {
                      const status = displayStatusOf(post);
                      const firstAccountId = post.socialAccountIds[0];
                      const channel =
                        firstAccountId === undefined
                          ? null
                          : channelSummaryOf(firstAccountId, roster);
                      const extraChannels = Math.max(0, post.socialAccountIds.length - 1);
                      const dateMs = DateTime.toEpochMillis(post.scheduledAt ?? post.createdAt);
                      const isFailedOutcome =
                        post.status === "finished" &&
                        (post.result === "failed" || post.result === "unconfirmed");
                      const showStatusPill = isFailedOutcome || model.display.groupBy !== "status";
                      return rowH.div
                        .class("flex min-w-0 flex-1 items-center justify-between gap-3")
                        .children(
                          rowH.div
                            .class("flex min-w-0 flex-1 items-center gap-2.5")
                            .children(
                              rowH.span
                                .attr("aria-hidden", "true")
                                .class("size-2 shrink-0 rounded-full")
                                .style({ backgroundColor: status.color }),
                              showStatusPill
                                ? undefined
                                : rowH.span.class("sr-only").children(status.label),
                              visibleProps.has("code")
                                ? rowH.span
                                    .class(
                                      "hidden w-[72px] shrink-0 text-[13px] font-[450] tracking-[-0.02em] " +
                                        "text-ink-tertiary tabular-nums tablet:inline",
                                    )
                                    .children(shortPostCode(post.postId))
                                : undefined,
                              rowH.span
                                .class(
                                  "min-w-0 flex-1 truncate text-[13px] font-medium text-ink-primary",
                                )
                                .children(titleOfRow(post)),
                            ),
                          rowH.div.class("flex shrink-0 items-center gap-2").children(
                            showStatusPill
                              ? Badge(rowH, {
                                  variant: isFailedOutcome ? "danger" : "neutral",
                                }).children(status.label)
                              : undefined,
                            visibleProps.has("channel") && channel !== null
                              ? rowH.span
                                  .class("hidden tablet:inline-flex")
                                  .children(
                                    Badge(rowH).children(
                                      BadgeDot(rowH, channel.color),
                                      rowH.span
                                        .class("max-w-[160px] truncate")
                                        .children(channel.label),
                                      extraChannels > 0
                                        ? rowH.span
                                            .class("shrink-0 text-ink-tertiary tabular-nums")
                                            .children(`+${extraChannels}`)
                                        : undefined,
                                    ),
                                  )
                              : undefined,
                            visibleProps.has("date")
                              ? rowH.span
                                  .class("shrink-0 text-xs text-ink-tertiary tabular-nums")
                                  .children(formatShortDate(dateMs))
                              : undefined,
                          ),
                        );
                    },
                  }),
          SelectionBar(h, {
            count: visibleSelected.length,
            onClear: PostsScreenMsg.ClearedSelection(),
            actions: [
              {
                id: "delete",
                label: t("common.delete"),
                destructive: true,
                onPress: PostsScreenMsg.DeletedSelected(),
              },
            ],
          }),
        ),
        SplitInspector(h, {
          key: "posts-split-inspector",
          props: {
            open: model.inspectorOpen,
            title:
              inspectedPost === undefined
                ? t("collection.inspector.title")
                : titleOfRow(inspectedPost),
            ...(inspectedPost === undefined
              ? {}
              : { subtitle: shortPostCode(inspectedPost.postId) }),
          },
          onEmit: {
            RequestedClose: () => PostsScreenMsg.ClosedInspector(),
            SelectedTab: () => undefined,
          },
          slots: {
            body:
              !model.inspectorOpen || inspectedPost === undefined
                ? h.p
                    .class("m-0 py-8 text-center text-xs text-ink-tertiary")
                    .children(t("collection.inspector.empty"))
                : PostInspectorPanel(h, {
                    key: `post-inspector-${inspectedPost.postId}`,
                    props: {
                      postId: inspectedPost.postId,
                      roster: rosterSummaries,
                      pendingAction:
                        model.pendingInspectorActions.find(
                          (entry) => entry.postId === inspectedPost.postId,
                        )?.action ?? null,
                    },
                    onEmit: {
                      RequestedApprove: ({ postId, requestId, subjectHash }) =>
                        PostsScreenMsg.InspectorRequestedApprove({
                          postId,
                          requestId,
                          subjectHash,
                        }),
                      RequestedReject: ({ postId, requestId, subjectHash }) =>
                        PostsScreenMsg.InspectorRequestedReject({
                          postId,
                          requestId,
                          subjectHash,
                        }),
                      RequestedUnschedule: ({ postId }) =>
                        PostsScreenMsg.InspectorRequestedUnschedule({ postId }),
                      RequestedCancel: ({ postId }) =>
                        PostsScreenMsg.InspectorRequestedCancel({ postId }),
                      RequestedDelete: ({ postId }) =>
                        PostsScreenMsg.InspectorRequestedDelete({ postId }),
                      DomainDenied: ({ tag }) => PostsScreenMsg.DetectedDenial({ tag }),
                    },
                  }),
          },
        }),
      ),
      QuickPostDialog(h, {
        key: "posts-quick-composer",
        props: {
          open: model.composerOpen,
          workspaceId: h.props.workspaceId,
          channels: activeChannels,
          openSeq: model.composerSeq,
        },
        onEmit: {
          RequestedClose: () => PostsScreenMsg.ClosedComposer(),
          CreatedPost: ({ postId }) => PostsScreenMsg.CreatedPost({ postId }),
          DomainDenied: ({ tag }) => PostsScreenMsg.DetectedDenial({ tag }),
        },
      }),
    );
  },
});
