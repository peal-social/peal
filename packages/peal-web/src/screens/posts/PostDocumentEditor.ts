import * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { AlertCircle, Check, Trash2, Undo2 } from "lucide";
import { RequestId } from "peal-domain-publishing/Approval/Request.id";
import type { PostState } from "peal-domain-publishing/Post/PostState";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { TimeZone } from "peal-domain-shared/TimeZone";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { evaluatePostGuidance } from "#editor/composer-rules";
import { ComposerMediaPicker, ComposerMediaStrip } from "#editor/ComposerMediaPicker";
import { ComposerPillPicker } from "#editor/ComposerPillPicker";
import { LazyRichEditor } from "#editor/lazy";
import { ScheduleDateTimePicker } from "#editor/ScheduleDateTimePicker";
import { StudioDocumentShell } from "#editor/StudioDocumentShell";
import { ChannelMark, PlatformLogo } from "#lib/brand-logos";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatDateTime } from "#lib/intl-cache";
import { shortEntityCode } from "#lib/platforms";
import {
  ChannelChoiceSchema,
  DefaultScheduleSlotCommand,
  detectBrowserTimeZone,
  displayStatusOfWritten,
  formatPostDomainError,
  NewDraftIdentifiersCommand,
  parseWallClockInput,
  RosterSummarySchema,
  sameStringSet,
  targetStatusKey,
} from "#screens/post-components";
import { PublishingUI } from "#sync/domain";
import {
  DenialTagSchema,
  extractDenialTagFromFailure,
  extractQueryDenialTag,
  isRejectionQueryCause,
} from "#sync/refusals";
import { Alert } from "#ui/alert";
import { Badge, BadgeDot } from "#ui/badge";
import { Button } from "#ui/button";
import { Textarea } from "#ui/textarea";
import { ToastProvider, toastError, toastSuccess } from "#ui/toast";

const PostDocumentEditorProps = Schema.Struct({
  workspaceId: WorkspaceId,
  postId: PostId,
  channels: Schema.Array(ChannelChoiceSchema),
  roster: Schema.Record(Schema.String, RosterSummarySchema),
});

const PostDocumentEditorModel = Schema.Struct({
  hydratedRevision: Schema.NullOr(Schema.String),
  propertiesOpen: Schema.Boolean,
  body: Schema.String,
  selectedChannelIds: Schema.Array(SocialAccountId),
  mediaAssetIds: Schema.Array(MediaAssetId),
  scheduleAt: Schema.String,
  timeZone: TimeZone,
  platformsOpen: Schema.Boolean,
  mediaPickerOpen: Schema.Boolean,
  schedulePickerOpen: Schema.Boolean,
  confirmDelete: Schema.Boolean,
  busyAction: Schema.NullOr(Schema.String),
  pendingScheduleAfterSave: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
});

const PostDocumentEditorMsg = UiSchema.TaggedEnum({
  SyncedPost: {
    revisionKey: Schema.String,
    body: Schema.String,
    channelIds: Schema.Array(SocialAccountId),
    mediaAssetIds: Schema.Array(MediaAssetId),
  },
  LoadedDefaultSlot: { dateTimeLocal: Schema.String, timeZone: TimeZone },
  ToggledProperties: {},
  RequestedBack: {},
  ChangedBody: { value: Schema.String },
  SetPlatformsOpen: { open: Schema.Boolean },
  ToggledChannel: { id: SocialAccountId },
  SetMediaPickerOpen: { open: Schema.Boolean },
  ToggledMediaAsset: { assetId: MediaAssetId },
  RemovedMediaAsset: { assetId: MediaAssetId },
  SetSchedulePickerOpen: { open: Schema.Boolean },
  ChangedScheduleAt: { value: Schema.String },
  SavedDraft: {},
  ScheduledPost: {},
  PreparedTargetIds: {
    targetIds: Schema.Array(PostTargetId),
    timeZone: TimeZone,
    scheduleAfter: Schema.Boolean,
  },
  EditSucceeded: { scheduleAfter: Schema.Boolean },
  ScheduleSucceeded: {},
  Unscheduled: {},
  Cancelled: {},
  Approved: { requestId: RequestId, subjectHash: Schema.String },
  Rejected: { requestId: RequestId, subjectHash: Schema.String },
  ToggledConfirmDelete: { open: Schema.Boolean },
  Deleted: {},
  LifecycleSucceeded: { action: Schema.String },
  ActionFailed: {
    message: Schema.String,
    denial: Schema.NullOr(DenialTagSchema),
  },
  DetectedDenial: { tag: DenialTagSchema },
});

const PostDocumentEditorEvents = UiSchema.TaggedEnum({
  RequestedBack: {},
  Deleted: { postId: PostId },
  DomainDenied: { tag: DenialTagSchema },
});

/**
 * Fullscreen post studio built on `StudioDocumentShell` for editing draft posts
 * (copy, media attachments from library or laptop, platforms, live constraints,
 * and schedule) and managing scheduled/published/approval post lifecycles.
 */
export const PostDocumentEditor = Html.component({
  name: "PostDocumentEditor",
  restore: false,
  props: PostDocumentEditorProps,
  model: PostDocumentEditorModel,
  message: PostDocumentEditorMsg,
  events: PostDocumentEditorEvents,
  queries: {
    details: {
      query: PublishingUI.Details,
      args: ({ props }) => ({ key: props.postId }),
      restore: false,
      onChange: (result) => {
        if (AsyncResult.isFailure(result)) {
          const denial = extractQueryDenialTag(result.cause);
          return denial === null
            ? undefined
            : PostDocumentEditorMsg.DetectedDenial({ tag: denial });
        }
        const snap = Option.getOrUndefined(AsyncResult.value(result));
        if (snap === undefined || Option.isNone(snap.state)) {
          return undefined;
        }
        const state = snap.state.value;
        if (state._tag !== "Created") {
          return undefined;
        }
        const firstPart = state.content.parts[0];
        return PostDocumentEditorMsg.SyncedPost({
          revisionKey: `${state.revision}:${state.status._tag}`,
          body: firstPart?.text ?? "",
          channelIds: state.targets.map((target) => target.socialAccountId),
          mediaAssetIds: [...(firstPart?.media ?? [])],
        });
      },
    },
  },
}).make({
  init: ($) =>
    $.set({
      hydratedRevision: null,
      propertiesOpen: true,
      body: "",
      selectedChannelIds: [],
      mediaAssetIds: [],
      scheduleAt: "",
      timeZone: detectBrowserTimeZone(),
      platformsOpen: false,
      mediaPickerOpen: false,
      schedulePickerOpen: false,
      confirmDelete: false,
      busyAction: null,
      pendingScheduleAfterSave: false,
      error: null,
    }).run(
      DefaultScheduleSlotCommand.make({}).pipe(
        Command.map(({ dateTimeLocal, timeZone }) =>
          PostDocumentEditorMsg.LoadedDefaultSlot({ dateTimeLocal, timeZone }),
        ),
      ),
    ),
  update: {
    SyncedPost: ($, { revisionKey, body, channelIds, mediaAssetIds }) => {
      if ($.model.hydratedRevision === revisionKey) {
        return $.model;
      }
      return $.evolve({
        hydratedRevision: revisionKey,
        body,
        selectedChannelIds: [...channelIds],
        mediaAssetIds: [...mediaAssetIds],
        error: null,
      });
    },

    LoadedDefaultSlot: ($, { dateTimeLocal, timeZone }) =>
      $.evolve({
        scheduleAt: $.model.scheduleAt === "" ? dateTimeLocal : $.model.scheduleAt,
        timeZone,
      }),

    ToggledProperties: ($) => $.evolve({ propertiesOpen: (open) => !open }),

    RequestedBack: ($) => $.emit(PostDocumentEditorEvents.RequestedBack()),

    ChangedBody: ($, { value }) => $.evolve({ body: value, error: null }),

    SetPlatformsOpen: ($, { open }) =>
      $.evolve({
        platformsOpen: open,
        ...(open ? { mediaPickerOpen: false, schedulePickerOpen: false } : {}),
      }),

    ToggledChannel: ($, { id }) =>
      $.evolve({
        selectedChannelIds: (current) =>
          current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
        error: null,
      }),

    SetMediaPickerOpen: ($, { open }) =>
      $.evolve({
        mediaPickerOpen: open,
        ...(open ? { platformsOpen: false, schedulePickerOpen: false } : {}),
      }),

    ToggledMediaAsset: ($, { assetId }) =>
      $.evolve({
        mediaAssetIds: (current) =>
          current.includes(assetId)
            ? current.filter((item) => item !== assetId)
            : [...current, assetId],
        error: null,
      }),

    RemovedMediaAsset: ($, { assetId }) =>
      $.evolve({
        mediaAssetIds: (current) => current.filter((item) => item !== assetId),
        error: null,
      }),

    SetSchedulePickerOpen: ($, { open }) =>
      $.evolve({
        schedulePickerOpen: open,
        ...(open ? { platformsOpen: false, mediaPickerOpen: false } : {}),
      }),

    ChangedScheduleAt: ($, { value }) => $.evolve({ scheduleAt: value, error: null }),

    SavedDraft: ($) => {
      if ($.model.busyAction !== null) {
        return $.model;
      }
      const trimmed = $.model.body.trim();
      if (trimmed === "") {
        return $.evolve({ error: t("posts.composer.emptyBody") });
      }
      const activeIds = new Set($.props.channels.map((ch) => ch.id));
      const channelIds = $.model.selectedChannelIds.filter((id) => activeIds.has(id));
      return $.evolve({
        selectedChannelIds: channelIds,
        busyAction: "save",
        pendingScheduleAfterSave: false,
        error: null,
      }).run(
        NewDraftIdentifiersCommand.make({ targetCount: channelIds.length }).pipe(
          Command.map(({ targetIds, timeZone }) =>
            PostDocumentEditorMsg.PreparedTargetIds({
              targetIds,
              timeZone,
              scheduleAfter: false,
            }),
          ),
        ),
      );
    },

    ScheduledPost: ($) => {
      if ($.model.busyAction !== null) {
        return $.model;
      }
      const trimmed = $.model.body.trim();
      if (trimmed === "") {
        return $.evolve({ error: t("posts.composer.emptyBody") });
      }
      const activeIds = new Set($.props.channels.map((ch) => ch.id));
      const channelIds = $.model.selectedChannelIds.filter((id) => activeIds.has(id));
      if (channelIds.length === 0) {
        return $.evolve({ error: t("posts.composer.missingChannels") });
      }
      if (parseWallClockInput($.model.scheduleAt) === null) {
        return $.evolve({ error: t("posts.composer.invalidSchedule") });
      }
      return $.evolve({
        selectedChannelIds: channelIds,
        busyAction: "schedule",
        pendingScheduleAfterSave: true,
        error: null,
      }).run(
        NewDraftIdentifiersCommand.make({ targetCount: channelIds.length }).pipe(
          Command.map(({ targetIds, timeZone }) =>
            PostDocumentEditorMsg.PreparedTargetIds({
              targetIds,
              timeZone,
              scheduleAfter: true,
            }),
          ),
        ),
      );
    },

    PreparedTargetIds: ($, { targetIds, timeZone, scheduleAfter }) => {
      const trimmed = $.model.body.trim();
      const targets = $.model.selectedChannelIds
        .slice(0, targetIds.length)
        .map((socialAccountId, idx) => ({
          targetId: targetIds[idx]!,
          socialAccountId,
        }));
      const content = {
        parts: [{ text: trimmed, media: [...$.model.mediaAssetIds], delaySeconds: 0 }],
      };
      return $.evolve({ timeZone }).run(
        PublishingUI.EditPost.make({
          input: { postId: $.props.postId, content, targets },
        }).pipe(
          Command.match({
            onSuccess: () => PostDocumentEditorMsg.EditSucceeded({ scheduleAfter }),
            onFailure: (failure) =>
              PostDocumentEditorMsg.ActionFailed({
                message: formatPostDomainError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      );
    },

    EditSucceeded: ($, { scheduleAfter }) => {
      if (!scheduleAfter) {
        return $.evolve({ busyAction: null, pendingScheduleAfterSave: false, error: null }).send(
          ToastProvider,
          toastSuccess(`post-save-${$.props.postId}`, t("composer.studio.postSaved")),
        );
      }
      const parsed = parseWallClockInput($.model.scheduleAt);
      if (parsed === null) {
        return $.evolve({
          busyAction: null,
          pendingScheduleAfterSave: false,
          error: t("posts.composer.invalidSchedule"),
        });
      }
      return $.run(
        PublishingUI.SchedulePost.make({
          input: {
            postId: $.props.postId,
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
            onSuccess: () => PostDocumentEditorMsg.ScheduleSucceeded(),
            onFailure: (failure) =>
              PostDocumentEditorMsg.ActionFailed({
                message: formatPostDomainError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      );
    },

    ScheduleSucceeded: ($) =>
      $.evolve({ busyAction: null, pendingScheduleAfterSave: false, error: null }).send(
        ToastProvider,
        toastSuccess(`post-sched-${$.props.postId}`, t("composer.studio.postScheduled")),
      ),

    Unscheduled: ($) => {
      if ($.model.busyAction !== null) {
        return $.model;
      }
      return $.evolve({ busyAction: "unschedule", error: null }).run(
        PublishingUI.UnschedulePost.make({
          input: { postId: $.props.postId },
        }).pipe(
          Command.match({
            onSuccess: () => PostDocumentEditorMsg.LifecycleSucceeded({ action: "unschedule" }),
            onFailure: (failure) =>
              PostDocumentEditorMsg.ActionFailed({
                message: formatPostDomainError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      );
    },

    Cancelled: ($) => {
      if ($.model.busyAction !== null) {
        return $.model;
      }
      return $.evolve({ busyAction: "cancel", error: null }).run(
        PublishingUI.CancelPost.make({
          input: { postId: $.props.postId },
        }).pipe(
          Command.match({
            onSuccess: () => PostDocumentEditorMsg.LifecycleSucceeded({ action: "cancel" }),
            onFailure: (failure) =>
              PostDocumentEditorMsg.ActionFailed({
                message: formatPostDomainError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      );
    },

    Approved: ($, { requestId, subjectHash }) => {
      if ($.model.busyAction !== null) {
        return $.model;
      }
      return $.evolve({ busyAction: "approve", error: null }).run(
        PublishingUI.ApprovePost.make({
          input: {
            postId: $.props.postId,
            requestId,
            subjectHash,
          },
        }).pipe(
          Command.match({
            onSuccess: () => PostDocumentEditorMsg.LifecycleSucceeded({ action: "approve" }),
            onFailure: (failure) =>
              PostDocumentEditorMsg.ActionFailed({
                message: formatPostDomainError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      );
    },

    Rejected: ($, { requestId, subjectHash }) => {
      if ($.model.busyAction !== null) {
        return $.model;
      }
      return $.evolve({ busyAction: "reject", error: null }).run(
        PublishingUI.RejectPost.make({
          input: {
            postId: $.props.postId,
            requestId,
            subjectHash,
          },
        }).pipe(
          Command.match({
            onSuccess: () => PostDocumentEditorMsg.LifecycleSucceeded({ action: "reject" }),
            onFailure: (failure) =>
              PostDocumentEditorMsg.ActionFailed({
                message: formatPostDomainError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      );
    },

    ToggledConfirmDelete: ($, { open }) => $.evolve({ confirmDelete: open }),

    Deleted: ($) => {
      if ($.model.busyAction !== null) {
        return $.model;
      }
      return $.evolve({ busyAction: "delete", confirmDelete: false, error: null }).run(
        PublishingUI.DeletePost.make({
          input: { postId: $.props.postId },
        }).pipe(
          Command.match({
            onSuccess: () => PostDocumentEditorMsg.LifecycleSucceeded({ action: "delete" }),
            onFailure: (failure) =>
              PostDocumentEditorMsg.ActionFailed({
                message: formatPostDomainError(failure),
                denial: extractDenialTagFromFailure(failure),
              }),
          }),
        ),
      );
    },

    LifecycleSucceeded: ($, { action }) => {
      const next = $.evolve({ busyAction: null, error: null });
      if (action === "delete") {
        return next
          .send(
            ToastProvider,
            toastSuccess(`post-del-${$.props.postId}`, t("composer.studio.postDeleted")),
          )
          .emit(PostDocumentEditorEvents.Deleted({ postId: $.props.postId }));
      }
      if (action === "unschedule") {
        return next.send(
          ToastProvider,
          toastSuccess(`post-unsched-${$.props.postId}`, t("composer.studio.postUnscheduled")),
        );
      }
      return next;
    },

    ActionFailed: ($, { message, denial }) => {
      const next = $.evolve({
        busyAction: null,
        pendingScheduleAfterSave: false,
        error: message,
      }).send(ToastProvider, toastError(`post-err-${$.props.postId}`, message));
      return denial === null
        ? next
        : next.emit(PostDocumentEditorEvents.DomainDenied({ tag: denial }));
    },

    DetectedDenial: ($, { tag }) => $.emit(PostDocumentEditorEvents.DomainDenied({ tag })),
  },
  view: (h, model) => {
    const detailsRes = h.queries.details;
    const detailsSnap = Option.getOrUndefined(AsyncResult.value(detailsRes));
    const detailState: PostState | undefined =
      detailsSnap === undefined ? undefined : Option.getOrUndefined(detailsSnap.state);

    const isNotFound =
      (AsyncResult.isFailure(detailsRes) &&
        isRejectionQueryCause(detailsRes.cause, "PostNotFound")) ||
      (detailsSnap !== undefined &&
        (Option.isNone(detailsSnap.state) || detailsSnap.state.value._tag !== "Created"));

    const written =
      detailState !== undefined && detailState._tag === "Created" ? detailState : null;
    const code = shortEntityCode(h.props.postId);

    if (isNotFound) {
      return StudioDocumentShell(h, {
        key: `post-studio-${h.props.postId}`,
        props: {
          backLabel: t("posts.title"),
          title: code,
          propertiesOpen: false,
        },
        onEmit: {
          RequestedBack: () => PostDocumentEditorMsg.RequestedBack(),
          ToggledProperties: () => undefined,
        },
        slots: {
          canvas: h.p
            .class("m-0 py-12 text-center text-sm text-ink-tertiary")
            .children(t("posts.inspector.deleted")),
        },
      });
    }

    if (written === null) {
      return StudioDocumentShell(h, {
        key: `post-studio-${h.props.postId}`,
        props: {
          backLabel: t("posts.title"),
          title: code,
          propertiesOpen: false,
        },
        onEmit: {
          RequestedBack: () => PostDocumentEditorMsg.RequestedBack(),
          ToggledProperties: () => undefined,
        },
        slots: {
          canvas: h.div
            .class("flex flex-col gap-3 py-8")
            .children(
              h.div.class("h-5 w-48 animate-pulse rounded bg-surface-subtle"),
              h.div.class("h-28 w-full animate-pulse rounded bg-surface-subtle"),
            ),
        },
      });
    }

    const busy = model.busyAction !== null;
    const isDraft = written.status._tag === "Draft";
    const statusBadge = displayStatusOfWritten(written.status);
    const serverBody = written.content.parts[0]?.text ?? "";
    const serverChannels = written.targets.map((target) => target.socialAccountId);
    const serverMedia = written.content.parts[0]?.media ?? [];
    const isDirty =
      isDraft &&
      (model.body !== serverBody ||
        !sameStringSet(model.selectedChannelIds, serverChannels) ||
        !sameStringSet(model.mediaAssetIds, serverMedia));

    const scheduleInfo = Match.valueTags(written.status, {
      Draft: () => null,
      Cancelled: ({ schedule }) =>
        schedule === null ? null : { at: schedule.at, timeZone: schedule.timeZone },
      PendingApproval: ({ schedule }) => ({ at: schedule.at, timeZone: schedule.timeZone }),
      Scheduled: ({ schedule }) => ({ at: schedule.at, timeZone: schedule.timeZone }),
      Publishing: ({ schedule }) => ({ at: schedule.at, timeZone: schedule.timeZone }),
      Finished: ({ schedule }) => ({ at: schedule.at, timeZone: schedule.timeZone }),
    });

    const selectedChannels = h.props.channels.filter((ch) =>
      model.selectedChannelIds.includes(ch.id),
    );
    const unresolvedChannelIds = model.selectedChannelIds.filter(
      (id) => !h.props.channels.some((ch) => ch.id === id),
    );
    let platformsTriggerLabel = t("composer.platforms");
    if (model.selectedChannelIds.length === 1) {
      const onlyId = model.selectedChannelIds[0];
      const matched = selectedChannels[0];
      if (matched !== undefined) {
        platformsTriggerLabel = matched.label;
      } else if (onlyId !== undefined) {
        platformsTriggerLabel = h.props.roster[onlyId]?.label ?? shortEntityCode(onlyId);
      }
    } else if (model.selectedChannelIds.length > 1) {
      platformsTriggerLabel = t("composer.platformsCount", {
        count: model.selectedChannelIds.length,
      });
    }

    const guidance = evaluatePostGuidance(
      isDraft ? model.body : serverBody,
      selectedChannels.map((ch) => ch.platform),
      (isDraft ? model.mediaAssetIds : serverMedia).length > 0,
    );

    const canApprove = written.status._tag === "PendingApproval";
    const canUnschedule =
      written.status._tag === "Scheduled" || written.status._tag === "PendingApproval";
    const canCancel =
      written.status._tag === "Scheduled" ||
      written.status._tag === "PendingApproval" ||
      written.status._tag === "Publishing";
    const canDelete =
      written.status._tag === "Draft" ||
      written.status._tag === "Cancelled" ||
      written.status._tag === "Finished";

    const firstLine = (isDraft ? model.body : serverBody).trim().split("\n")[0]?.slice(0, 64) ?? "";
    const breadcrumbTitle = firstLine !== "" ? `${code} · ${firstLine}` : code;

    let targetsBody;
    if (!isDraft) {
      targetsBody = h.ul.class("m-0 flex list-none flex-col divide-y divide-hairline p-0").children(
        ...written.targets.map((target) => {
          const info = h.props.roster[target.socialAccountId] ?? {
            label: shortEntityCode(target.socialAccountId),
            color: "#9699a3",
            platform: null,
          };
          return h.li
            .key(`delivery-target-${target.targetId}`)
            .class("flex items-center justify-between gap-3 py-2.5")
            .children(
              h.div
                .class("flex min-w-0 items-center gap-2")
                .children(
                  ChannelMark(h, info),
                  h.span
                    .class("truncate text-[13px] font-medium text-ink-primary")
                    .children(info.label),
                ),
              Badge(h).children(t(targetStatusKey[target.status._tag])),
            );
        }),
      );
    } else if (guidance.budgets.length === 0 && unresolvedChannelIds.length === 0) {
      targetsBody = h.p
        .class("m-0 text-xs text-ink-tertiary")
        .children(t("composer.studio.postNoPlatforms"));
    } else {
      targetsBody = h.ul.class("m-0 flex list-none flex-col divide-y divide-hairline p-0").children(
        ...guidance.budgets.map((budget) => {
          let rowTone = "text-success-text";
          if (budget.over || budget.issues.some((m) => m !== t("composer.rules.mediaNeeded"))) {
            rowTone = "text-danger-text";
          } else if (budget.missingMedia || budget.near) {
            rowTone = "text-warning-text";
          }
          return h.li
            .key(`target-budget-${budget.platform}`)
            .class("flex items-center justify-between gap-3 py-2.5")
            .children(
              h.div
                .class("flex min-w-0 flex-col gap-0.5")
                .children(
                  h.div
                    .class("flex items-center gap-2")
                    .children(
                      PlatformLogo(h, budget.platform, { class: "size-3.5 shrink-0" }),
                      h.span
                        .class("text-[13px] font-medium text-ink-primary")
                        .children(budget.label),
                    ),
                  budget.issues.length > 0 &&
                    h.span.class(cn("text-[11.5px]", rowTone)).children(budget.issues.join(" · ")),
                ),
              h.div.class("flex shrink-0 items-center gap-1.5").children(
                h.span
                  .class(
                    cn(
                      "text-xs font-medium tabular-nums",
                      rowTone === "text-success-text" ? "text-ink-secondary" : rowTone,
                    ),
                  )
                  .children(`${budget.length}/${budget.maximum}`),
                icon(h, rowTone === "text-success-text" ? Check : AlertCircle, {
                  class: cn("size-3.5 shrink-0", rowTone),
                }),
              ),
            );
        }),
        ...unresolvedChannelIds.map((channelId) => {
          const info = h.props.roster[channelId] ?? {
            label: shortEntityCode(channelId),
            color: "#9699a3",
            platform: null,
          };
          return h.li
            .key(`target-unresolved-${channelId}`)
            .class("flex items-center justify-between gap-3 py-2.5")
            .children(
              h.div
                .class("flex min-w-0 items-center gap-2")
                .children(
                  ChannelMark(h, info),
                  h.span
                    .class("truncate text-[13px] font-medium text-ink-primary")
                    .children(info.label),
                ),
              Badge(h).children(t("posts.status.draft")),
            );
        }),
      );
    }

    const canvasSlot = h.div.class("flex flex-col gap-4").children(
      model.error !== null &&
        Alert(h, { variant: "danger", role: "alert" }).key("post-doc-error").children(model.error),

      isDraft
        ? h.div
            .key("post-doc-editor")
            .class("flex flex-col gap-3")
            .children(
              LazyRichEditor(h, {
                key: `post-doc-rich-${h.props.postId}`,
                props: {
                  inputId: "post-doc-body",
                  mode: "plain",
                  variant: "document",
                  label: t("posts.composer.bodyLabel"),
                  value: model.body,
                  placeholder: t("posts.composer.bodyPlaceholder"),
                  disabled: busy,
                  invalid: false,
                  autofocus: true,
                  minHeightClass: "min-h-[84px]",
                },
                onEmit: {
                  Changed: ({ value }) => PostDocumentEditorMsg.ChangedBody({ value }),
                  Submitted: () => PostDocumentEditorMsg.SavedDraft(),
                },
                fallback: () =>
                  Textarea(h, {
                    variant: "embedded",
                    value: model.body,
                    rows: 4,
                    placeholder: t("posts.composer.bodyPlaceholder"),
                    label: t("posts.composer.bodyLabel"),
                    disabled: busy,
                    onUpdate: ({ value }) => PostDocumentEditorMsg.ChangedBody({ value }),
                    class: "min-h-[84px] border-0 bg-transparent px-0 text-[15px] leading-[26px]",
                  }).attrs({ id: "post-doc-body", name: "post-doc-body" }),
              }),

              // Quiet inline tool strip right beneath the writing canvas
              h.div.class("flex items-center justify-between gap-2").children(
                ComposerMediaPicker(h, {
                  key: "post-doc-inline-media",
                  props: {
                    open: model.mediaPickerOpen,
                    workspaceId: h.props.workspaceId,
                    mode: "multi",
                    triggerVariant: "icon",
                    selectedIds: [...model.mediaAssetIds],
                    disabled: busy,
                  },
                  onEmit: {
                    RequestedOpen: () => PostDocumentEditorMsg.SetMediaPickerOpen({ open: true }),
                    RequestedClose: () => PostDocumentEditorMsg.SetMediaPickerOpen({ open: false }),
                    Toggled: ({ assetId }) => PostDocumentEditorMsg.ToggledMediaAsset({ assetId }),
                    Picked: () => undefined,
                    Cleared: () => undefined,
                  },
                }),
                model.body.length > 0 &&
                  h.span
                    .class("text-[11px] text-ink-tertiary tabular-nums")
                    .children(t("composer.charCount", { count: model.body.length })),
              ),

              ComposerMediaStrip(h, {
                assetIds: model.mediaAssetIds,
                onRemove: (assetId) => PostDocumentEditorMsg.RemovedMediaAsset({ assetId }),
              }),
            )
        : h.div
            .key("post-doc-readonly")
            .class("flex flex-col gap-4")
            .children(
              ...written.content.parts
                .map((part) => part.text.trim())
                .filter((text) => text !== "")
                .map((text, idx) =>
                  h.p
                    .key(`part-read-${idx}`)
                    .class(
                      "m-0 whitespace-pre-wrap break-words text-[15px] leading-[1.7] text-ink-primary",
                    )
                    .children(text),
                ),
              ComposerMediaStrip(h, {
                assetIds: serverMedia,
                readOnly: true,
              }),
            ),

      // Hairline divider + Delivery Targets / Platform Constraints section
      h.div
        .class("mt-4 border-t-[0.5px] border-hairline pt-5")
        .children(
          h.h3
            .class("m-0 mb-3 text-[12px] font-medium text-ink-tertiary")
            .children(t("composer.studio.deliveryHeading")),
          targetsBody,
        ),
    );

    const propertiesSlot = h.div.class("flex flex-col gap-5 text-[13px]").children(
      // Top primary action row (single crisp row of rounded-full pills)
      h.div.class("flex flex-wrap items-center gap-1.5").children(
        isDraft &&
          Button(h, {
            variant: "secondary",
            size: "pill",
            class: "rounded-full",
            loading: model.busyAction === "save",
            props: { disabled: busy },
            onPress: PostDocumentEditorMsg.SavedDraft(),
          }).children(t("posts.composer.saveDraft")),
        isDraft &&
          Button(h, {
            variant: "default",
            size: "pill",
            class: "rounded-full",
            loading: model.busyAction === "schedule",
            props: { disabled: busy || h.props.channels.length === 0 },
            onPress: PostDocumentEditorMsg.ScheduledPost(),
          }).children(t("posts.composer.scheduleButton")),
        canUnschedule &&
          Button(h, {
            variant: "secondary",
            size: "pill",
            class: "rounded-full",
            loading: model.busyAction === "unschedule",
            props: { disabled: busy },
            onPress: PostDocumentEditorMsg.Unscheduled(),
          }).children(icon(h, Undo2, { class: "size-3" }), t("composer.studio.unscheduleToEdit")),
        canApprove &&
          written.status._tag === "PendingApproval" &&
          Button(h, {
            variant: "default",
            size: "pill",
            class: "rounded-full",
            loading: model.busyAction === "approve",
            props: { disabled: busy },
            onPress: PostDocumentEditorMsg.Approved({
              requestId: written.status.requestId,
              subjectHash: written.status.subjectHash,
            }),
          }).children(t("posts.action.approve")),
        canApprove &&
          written.status._tag === "PendingApproval" &&
          Button(h, {
            variant: "secondary",
            size: "pill",
            class: "rounded-full",
            loading: model.busyAction === "reject",
            props: { disabled: busy },
            onPress: PostDocumentEditorMsg.Rejected({
              requestId: written.status.requestId,
              subjectHash: written.status.subjectHash,
            }),
          }).children(t("posts.action.reject")),
      ),

      // Properties section (open key-value rows)
      h.div.class("flex flex-col gap-2.5").children(
        h.span
          .class("text-[11.5px] font-medium text-ink-tertiary")
          .children(t("composer.studio.properties")),
        h.div
          .class("flex items-center justify-between gap-2")
          .children(
            h.span.class("text-xs text-ink-tertiary").children(t("posts.facet.status")),
            Badge(h).children(BadgeDot(h, statusBadge.color), statusBadge.label),
          ),
        isDraft
          ? h.div.class("flex items-center justify-between gap-2").children(
              h.span
                .class("text-xs text-ink-tertiary")
                .children(t("posts.composer.scheduleAtLabel")),
              ScheduleDateTimePicker(h, {
                key: "post-doc-schedule-picker",
                props: {
                  id: "post-doc-schedule-at",
                  open: model.schedulePickerOpen,
                  value: model.scheduleAt,
                  label: t("posts.composer.scheduleAtLabel"),
                  variant: "pill",
                  disabled: busy,
                  timeZoneLabel: model.timeZone,
                },
                onEmit: {
                  RequestedOpen: () => PostDocumentEditorMsg.SetSchedulePickerOpen({ open: true }),
                  RequestedClose: () =>
                    PostDocumentEditorMsg.SetSchedulePickerOpen({ open: false }),
                  Changed: ({ value }) => PostDocumentEditorMsg.ChangedScheduleAt({ value }),
                },
              }),
            )
          : scheduleInfo !== null &&
              h.div
                .class("flex items-center justify-between gap-2")
                .children(
                  h.span
                    .class("text-xs text-ink-tertiary")
                    .children(t("posts.inspector.scheduled")),
                  h.span
                    .class("text-right text-xs text-ink-primary tabular-nums")
                    .children(
                      formatDateTime(
                        DateTime.toEpochMillis(scheduleInfo.at),
                        scheduleInfo.timeZone,
                      ),
                    ),
                ),
      ),

      // Platforms section
      h.div.class("flex flex-col gap-2").children(
        h.span
          .class("text-[11.5px] font-medium text-ink-tertiary")
          .children(t("composer.platforms")),
        isDraft
          ? ComposerPillPicker(h, {
              key: "post-doc-platforms-picker",
              props: {
                open: model.platformsOpen,
                mode: "multi",
                iconKind: "platforms",
                label: t("posts.composer.channelsLabel"),
                triggerLabel: platformsTriggerLabel,
                searchPlaceholder: t("composer.platformsSearch"),
                emptyLabel:
                  h.props.channels.length > 0
                    ? t("composer.platformsEmpty")
                    : t("posts.composer.noChannels"),
                options: h.props.channels.map((ch) => ({
                  id: ch.id,
                  label: ch.label,
                  color: ch.color,
                  platform: ch.platform,
                })),
                selectedIds: [...model.selectedChannelIds],
                disabled: busy,
              },
              onEmit: {
                RequestedOpen: () => PostDocumentEditorMsg.SetPlatformsOpen({ open: true }),
                RequestedClose: () => PostDocumentEditorMsg.SetPlatformsOpen({ open: false }),
                Toggled: ({ id }) =>
                  PostDocumentEditorMsg.ToggledChannel({ id: SocialAccountId.make(id) }),
                Picked: () => undefined,
                AddedTerm: () => undefined,
              },
            })
          : h.div.class("flex flex-wrap gap-1").children(
              ...(written.targets.length === 0
                ? [h.span.class("text-xs text-ink-tertiary").children("—")]
                : written.targets.map((target) => {
                    const info = h.props.roster[target.socialAccountId] ?? {
                      label: shortEntityCode(target.socialAccountId),
                      color: "#9699a3",
                      platform: null,
                    };
                    return Badge(h)
                      .key(`prop-target-${target.targetId}`)
                      .children(ChannelMark(h, info), info.label);
                  })),
            ),
      ),

      // Lifecycle / Danger footer
      (canCancel || canDelete) &&
        h.div
          .class("flex flex-wrap items-center gap-1.5 border-t-[0.5px] border-hairline pt-4")
          .children(
            canCancel &&
              Button(h, {
                variant: "ghost",
                size: "sm",
                loading: model.busyAction === "cancel",
                props: { disabled: busy },
                onPress: PostDocumentEditorMsg.Cancelled(),
              }).children(t("posts.action.cancel")),
            canDelete &&
              (model.confirmDelete
                ? h.div
                    .key("post-doc-confirm-del")
                    .class("flex items-center gap-1.5")
                    .children(
                      Button(h, {
                        variant: "destructive",
                        size: "sm",
                        loading: model.busyAction === "delete",
                        props: { disabled: busy },
                        onPress: PostDocumentEditorMsg.Deleted(),
                      }).children(t("posts.action.delete")),
                      Button(h, {
                        variant: "ghost",
                        size: "sm",
                        props: { disabled: busy },
                        onPress: PostDocumentEditorMsg.ToggledConfirmDelete({ open: false }),
                      }).children(t("common.cancel")),
                    )
                : Button(h, {
                    variant: "ghost",
                    size: "sm",
                    props: { disabled: busy },
                    onPress: PostDocumentEditorMsg.ToggledConfirmDelete({ open: true }),
                    class: "text-danger-text hover:text-danger-text",
                  }).children(icon(h, Trash2, { class: "size-3" }), t("posts.action.delete"))),
          ),
    );

    return StudioDocumentShell(h, {
      key: `post-studio-${h.props.postId}`,
      props: {
        backLabel: t("posts.title"),
        title: breadcrumbTitle,
        propertiesOpen: model.propertiesOpen,
      },
      onEmit: {
        RequestedBack: () => PostDocumentEditorMsg.RequestedBack(),
        ToggledProperties: () => PostDocumentEditorMsg.ToggledProperties(),
      },
      slots: {
        headerBadge: Badge(h).children(BadgeDot(h, statusBadge.color), statusBadge.label),
        headerActions:
          isDraft &&
          h.span
            .class("text-[11px] text-ink-tertiary")
            .children(isDirty ? t("composer.studio.unsaved") : t("composer.studio.saved")),
        canvas: canvasSlot,
        properties: propertiesSlot,
      },
    });
  },
});
