import { DateTime, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Pencil, Plus, RefreshCw, Trash2, X } from "lucide";
import { AutomationId } from "peal-domain-inbox/Automation/Automation.id";
import { FeedId } from "peal-domain-publishing/Feeds/Feed.id";
import { FollowUpRuleId } from "peal-domain-publishing/FollowUps/FollowUpRule.id";
import {
  maxSocialAccountsPerQueue,
  maxTimesPerQueue,
} from "peal-domain-publishing/Queue/CreateQueue.command";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { RecyclingRuleId } from "peal-domain-publishing/Recycling/RecyclingRule.id";
import { limits } from "peal-domain-publishing/Saved/Saved.aggregate";
import { Weekday } from "peal-domain-publishing/Schedule/Week";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import { emptyAutomationsIllustration } from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import { uiSelect } from "peal-ui/effect/overlays";
import {
  labelClasses,
  uiBadge,
  uiButton,
  uiCheckbox,
  uiEmptyState,
  uiInput,
  uiLinkButton,
  uiListFrame,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSettingsTitle,
  uiSkeleton,
  uiTextarea,
} from "peal-ui/effect/primitives";
import { InboxUI, PublishingUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { withChannel } from "#channel-sets/selection.ts";
import { channelTitle } from "#channels/channel-name.ts";
import {
  carriedOf,
  followUpOfferOn,
  followUpRequestOf,
  freshFollowUp,
  ruleOf,
  rulesOnShelf,
} from "#follow-ups/rules.ts";
import type { FollowUpOffer, FollowUpRule } from "#follow-ups/rules.ts";
import { createTranslator } from "#i18n/translator.ts";
import type { Translator } from "#i18n/translator.ts";
import {
  retryShelfCmd,
  rosterSocialChannelsOf,
  savedItemFailureAlert,
  ShelfListMsg,
} from "#pages/settings/publishing.ts";
import {
  defaultQueueOf,
  previewOf,
  queueDetailsOf,
  queueDraftOf,
  queueHorizonDays,
  queueOf,
  slotsInWeek,
  timetableChanged,
  unavailableOf,
  weekdays,
  withoutSlot,
  withSlot,
} from "#queues/slots.ts";
import type { QueueDraft, QueueSlot } from "#queues/slots.ts";
import { localizePath } from "#routes.ts";

const LocaleSchema = Schema.Literals(["en", "fr"]);

// ---------------------------------------------------------------------------
// 6. Queues (/settings/queues) — Shelf + Timetable + CRUD + Preview + Reshuffle
// ---------------------------------------------------------------------------

const QueueSlotSchema = Schema.Struct({
  day: Weekday,
  time: Schema.String,
});

const decodeWeekday = Schema.decodeUnknownOption(Weekday);

const formatSlotLabel = (tr: Translator, slot: QueueSlot): string =>
  tr.t("Queues.slot", {
    day: tr.t("Queues.day", { day: slot.day }),
    time: slot.time,
  });

const formatQueueInstant = (locale: "en" | "fr", timeZone: string, at: DateTime.Utc): string => {
  try {
    return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    }).format(DateTime.toDateUtc(at));
  } catch {
    return DateTime.formatIso(at);
  }
};

const QueueRowError = Schema.Union([
  PublishingUI.ChangeQueue.error,
  PublishingUI.RemoveQueue.error,
  PublishingUI.ReshuffleQueue.error,
]);

const QueueRowMsg = UiSchema.TaggedEnum({
  ChangedName: { value: Schema.String },
  ChangedNewDay: { day: Weekday },
  ChangedNewTime: { value: Schema.String },
  ChangedTimeZone: { value: Schema.String },
  ClickedAddSlot: {},
  ClickedCancelEdit: {},
  ClickedRemove: {},
  ClickedRemoveSlot: { day: Weekday, time: Schema.String },
  ClickedReshuffle: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedStartEdit: {
    channelIds: Schema.Array(Schema.String),
    isDefault: Schema.Boolean,
    name: Schema.String,
    slots: Schema.Array(QueueSlotSchema),
    timeZone: Schema.String,
  },
  ClosedNewDay: {},
  Done: { toastKey: Schema.Literals(["Queues.saved", "Queues.deleted"]) },
  Failed: { error: QueueRowError },
  OpenedNewDay: {},
  Reshuffled: { moved: Schema.Finite },
  SubmittedEdit: {},
  ToggledChannel: { channelIds: Schema.Array(Schema.String) },
  ToggledDefault: { checked: Schema.Boolean },
});

const QueueCardRow = Html.component({
  message: QueueRowMsg,
  model: Schema.Struct({
    editChannelIds: Schema.Array(Schema.String),
    editing: Schema.Boolean,
    editIsDefault: Schema.Boolean,
    editName: Schema.String,
    editSlots: Schema.Array(QueueSlotSchema),
    editTimeZone: Schema.String,
    failure: Schema.NullOr(QueueRowError),
    lastAction: Schema.NullOr(Schema.Literals(["change", "remove", "reshuffle"])),
    newDay: Weekday,
    newDayOpen: Schema.Boolean,
    newTime: Schema.String,
    submitting: Schema.Boolean,
  }),
  name: "QueueCardRow",
  props: Schema.Struct({
    defaultQueueId: Schema.NullOr(Schema.String),
    locale: LocaleSchema,
    queueId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    card: {
      args: ({ props }) => ({ key: QueueId.make(props.queueId) }),
      query: PublishingUI.Timetable,
    },
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
  restore: (model) => ({ ...model, newDayOpen: false, submitting: false }),
}).make({
  init: () => ({
    editChannelIds: [],
    editing: false,
    editIsDefault: false,
    editName: "",
    editSlots: [],
    editTimeZone: "UTC",
    failure: null,
    lastAction: null,
    newDay: "monday" as const,
    newDayOpen: false,
    newTime: "09:00",
    submitting: false,
  }),
  update: {
    ChangedName: ($, { value }) => $.evolve({ editName: value, failure: null }),
    ChangedNewDay: ($, { day }) => $.evolve({ newDay: day, newDayOpen: false }),
    ChangedNewTime: ($, { value }) => $.evolve({ newTime: value }),
    ChangedTimeZone: ($, { value }) => $.evolve({ editTimeZone: value, failure: null }),
    ClickedAddSlot: ($) =>
      /^\d{2}:\d{2}$/u.test($.model.newTime)
        ? $.evolve({
            editSlots: [
              ...withSlot($.model.editSlots, { day: $.model.newDay, time: $.model.newTime }),
            ],
            failure: null,
          })
        : $.model,
    ClickedCancelEdit: ($) => $.evolve({ editing: false, failure: null, newDayOpen: false }),
    ClickedRemove: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failure: null, lastAction: "remove" as const, submitting: true }).run(
            PublishingUI.RemoveQueue.make({
              input: { queueId: QueueId.make($.props.queueId) },
            }).pipe(
              Command.match({
                onFailure: (error) => QueueRowMsg.Failed({ error }),
                onSuccess: () => QueueRowMsg.Done({ toastKey: "Queues.deleted" }),
              }),
            ),
          ),
    ClickedRemoveSlot: ($, { day, time }) =>
      $.evolve({
        editSlots: [...withoutSlot($.model.editSlots, { day, time })],
        failure: null,
      }),
    ClickedReshuffle: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failure: null, lastAction: "reshuffle" as const, submitting: true }).run(
            PublishingUI.ReshuffleQueue.make({
              input: { queueId: QueueId.make($.props.queueId) },
            }).pipe(
              Command.match({
                onFailure: (error) => QueueRowMsg.Failed({ error }),
                onSuccess: ({ reply }) => QueueRowMsg.Reshuffled({ moved: reply.moved }),
              }),
            ),
          ),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.submitting || $.model.lastAction === null) {
        return $.model;
      }

      if ($.model.lastAction === "remove") {
        return $.evolve({ failure: null, submitting: true }).run(
          PublishingUI.RemoveQueue.make({
            commandId,
            input: { queueId: QueueId.make($.props.queueId) },
          }).pipe(
            Command.match({
              onFailure: (error) => QueueRowMsg.Failed({ error }),
              onSuccess: () => QueueRowMsg.Done({ toastKey: "Queues.deleted" }),
            }),
          ),
        );
      }

      if ($.model.lastAction === "reshuffle") {
        return $.evolve({ failure: null, submitting: true }).run(
          PublishingUI.ReshuffleQueue.make({
            commandId,
            input: { queueId: QueueId.make($.props.queueId) },
          }).pipe(
            Command.match({
              onFailure: (error) => QueueRowMsg.Failed({ error }),
              onSuccess: ({ reply }) => QueueRowMsg.Reshuffled({ moved: reply.moved }),
            }),
          ),
        );
      }

      const details = queueDetailsOf({
        channelIds: $.model.editChannelIds,
        isDefault: $.model.editIsDefault,
        name: $.model.editName,
        slots: $.model.editSlots,
        timeZone: $.model.editTimeZone,
      });

      if (Option.isNone(details)) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        PublishingUI.ChangeQueue.make({
          commandId,
          input: {
            isDefault: details.value.isDefault,
            name: details.value.name,
            queueId: QueueId.make($.props.queueId),
            socialAccountIds: details.value.socialAccountIds,
            timeZone: details.value.timeZone,
            week: details.value.week,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => QueueRowMsg.Failed({ error }),
            onSuccess: () => QueueRowMsg.Done({ toastKey: "Queues.saved" }),
          }),
        ),
      );
    },
    ClickedStartEdit: ($, { channelIds, isDefault, name, slots, timeZone }) =>
      $.evolve({
        editChannelIds: [...channelIds],
        editing: true,
        editIsDefault: isDefault,
        editName: name,
        editSlots: [...slots],
        editTimeZone: timeZone,
        failure: null,
        newDayOpen: false,
      }),
    ClosedNewDay: ($) => $.evolve({ newDayOpen: false }),
    Done: ($, { toastKey }) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        editing: false,
        failure: null,
        lastAction: null,
        newDayOpen: false,
        submitting: false,
      }).run(
        ShowToastCommand.make({
          id: `queue-row-${$.props.queueId}`,
          title: tr.t(toastKey),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    OpenedNewDay: ($) => $.evolve({ newDayOpen: true }),
    Reshuffled: ($, { moved }) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        failure: null,
        lastAction: null,
        submitting: false,
      }).run(
        ShowToastCommand.make({
          id: `queue-reshuffle-${$.props.queueId}`,
          title: tr.t("Queues.reshuffle.result", { moved, remaining: 0, unchanged: 0 }),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    SubmittedEdit: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const details = queueDetailsOf({
        channelIds: $.model.editChannelIds,
        isDefault: $.model.editIsDefault,
        name: $.model.editName,
        slots: $.model.editSlots,
        timeZone: $.model.editTimeZone,
      });

      if (Option.isNone(details)) {
        return $.model;
      }

      return $.evolve({ failure: null, lastAction: "change" as const, submitting: true }).run(
        PublishingUI.ChangeQueue.make({
          input: {
            isDefault: details.value.isDefault,
            name: details.value.name,
            queueId: QueueId.make($.props.queueId),
            socialAccountIds: details.value.socialAccountIds,
            timeZone: details.value.timeZone,
            week: details.value.week,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => QueueRowMsg.Failed({ error }),
            onSuccess: () => QueueRowMsg.Done({ toastKey: "Queues.saved" }),
          }),
        ),
      );
    },
    ToggledChannel: ($, { channelIds }) =>
      $.evolve({ editChannelIds: [...channelIds], failure: null }),
    ToggledDefault: ($, { checked }) => $.evolve({ editIsDefault: checked, failure: null }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const channels = rosterSocialChannelsOf(h.queries.roster);

    return Option.match(AsyncResult.value(h.queries.card), {
      onNone: () =>
        h.div.class("px-4 py-3 text-xs text-muted-foreground").children(h.props.queueId),
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => h.div.class("hidden"),
          onSome: (kept) => {
            if (kept._tag !== "Kept") {
              return h.div.class("hidden");
            }

            const queue = queueOf(h.props.queueId, kept, h.props.defaultQueueId);
            const sortedSlots = slotsInWeek(queue.slots);
            const missing = unavailableOf(queue, channels);
            const isDefault = Option.match(defaultQueueOf([queue]), {
              onNone: () => false,
              onSome: (chosen) => chosen.isDefault,
            });
            const preview = previewOf(queue, DateTime.nowUnsafe(), 4);
            const editDraft: QueueDraft = {
              channelIds: model.editChannelIds,
              isDefault: model.editIsDefault,
              name: model.editName,
              slots: model.editSlots,
              timeZone: model.editTimeZone,
            };
            const editValid = Option.isSome(queueDetailsOf(editDraft));
            const willChangeTimetable = timetableChanged(queue, editDraft);
            const sortedEditSlots = slotsInWeek(model.editSlots);
            const weekdayOptions = weekdays.map((day) => ({
              label: tr.t("Queues.day", { day }),
              value: day,
            }));

            return h.div.class("flex flex-col gap-2.5 px-4 py-3 text-ui").children(
              model.failure !== null &&
                savedItemFailureAlert(h, model.failure, {
                  inQueue: true,
                  kind: "queue",
                  locale: h.props.locale,
                  onRetry: (commandId) => QueueRowMsg.ClickedRetryCommand({ commandId }),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              model.editing
                ? h.form
                    .on("submit", () => QueueRowMsg.SubmittedEdit(), { preventDefault: true })
                    .class("flex flex-col gap-3")
                    .children(
                      h.div.class("grid gap-2 sm:grid-cols-2").children(
                        uiInput(h, {
                          ariaLabel: tr.t("Queues.name"),
                          onUpdate: (value) => QueueRowMsg.ChangedName({ value }),
                          placeholder: tr.t("Queues.name"),
                          required: true,
                          type: "text",
                          value: model.editName,
                        }),
                        uiInput(h, {
                          ariaLabel: tr.t("Queues.timeZone"),
                          onUpdate: (value) => QueueRowMsg.ChangedTimeZone({ value }),
                          placeholder: "UTC",
                          required: true,
                          type: "text",
                          value: model.editTimeZone,
                        }),
                      ),
                      h.div.class("flex flex-col gap-2").children(
                        h.div.class("flex flex-wrap items-center gap-2").children(
                          h.div.class("w-36 shrink-0").children(
                            uiSelect(h, {
                              ariaLabel: tr.t("Queues.slotDay"),
                              items: weekdayOptions,
                              key: `queue-row-day-${h.props.queueId}`,
                              onChange: (value) =>
                                QueueRowMsg.ChangedNewDay({
                                  day: Option.getOrElse(decodeWeekday(value), () => model.newDay),
                                }),
                              onClose: () => QueueRowMsg.ClosedNewDay(),
                              onOpen: () => QueueRowMsg.OpenedNewDay(),
                              open: model.newDayOpen,
                              size: "sm",
                              value: model.newDay,
                            }),
                          ),
                          uiInput(h, {
                            ariaLabel: tr.t("Queues.slotTime"),
                            className: "w-28",
                            onUpdate: (value) => QueueRowMsg.ChangedNewTime({ value }),
                            type: "time",
                            value: model.newTime,
                          }),
                          uiButton(h, {
                            disabled: model.editSlots.length >= maxTimesPerQueue,
                            onPress: QueueRowMsg.ClickedAddSlot(),
                            size: "xs",
                            variant: "outline",
                          }).children(icon(h, Plus, "size-3"), tr.t("Queues.addSlot")),
                        ),
                        sortedEditSlots.length === 0
                          ? h.p
                              .class("text-ui-xs text-muted-foreground")
                              .children(tr.t("Queues.noSlot"))
                          : h.div.class("flex flex-wrap gap-1.5").children(
                              ...sortedEditSlots.map((slot) => {
                                const label = formatSlotLabel(tr, slot);

                                return h.span
                                  .key(`${slot.day}-${slot.time}`)
                                  .class(
                                    "hairline inline-flex items-center gap-1 rounded-full bg-surface-2/60 px-2.5 py-0.5 text-ui-xs text-foreground",
                                  )
                                  .children(
                                    label,
                                    uiButton(h, {
                                      ariaLabel: tr.t("Queues.removeSlot", { slot: label }),
                                      className: "size-4 p-0",
                                      onPress: QueueRowMsg.ClickedRemoveSlot({
                                        day: slot.day,
                                        time: slot.time,
                                      }),
                                      size: "icon-xs",
                                      variant: "ghost",
                                    }).children(icon(h, X, "size-3")),
                                  );
                              }),
                            ),
                      ),
                      missing.length > 0 &&
                        h.p
                          .class("text-ui-xs text-warning-text")
                          .children(tr.t("Queues.editDrops", { count: missing.length })),
                      channels.length > 0 &&
                        h.div.class("flex flex-wrap gap-2").children(
                          ...channels.map((channel) => {
                            const checked = model.editChannelIds.includes(channel.id);
                            const id = `queue-edit-${h.props.queueId}-${channel.id}`;

                            return h.label
                              .key(channel.id)
                              .attr("for", id)
                              .class(
                                "hairline inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-surface-2/60 px-2.5 py-1 text-ui-xs text-foreground",
                              )
                              .children(
                                uiCheckbox(h, {
                                  ariaLabel: channelTitle(channel),
                                  checked,
                                  id,
                                  onToggle: (next) =>
                                    QueueRowMsg.ToggledChannel({
                                      channelIds: [
                                        ...withChannel(
                                          model.editChannelIds,
                                          channels,
                                          channel.id,
                                          next,
                                        ),
                                      ],
                                    }),
                                }),
                                platformMark(h, channel.platform, "size-3.5 shrink-0"),
                                h.span.children(channelTitle(channel)),
                              );
                          }),
                        ),
                      h.div.class("flex items-center gap-2").children(
                        uiCheckbox(h, {
                          ariaLabel: tr.t("Queues.isDefault"),
                          checked: model.editIsDefault,
                          id: `queue-edit-default-${h.props.queueId}`,
                          onToggle: (checked) => QueueRowMsg.ToggledDefault({ checked }),
                        }),
                        h.label
                          .attr("for", `queue-edit-default-${h.props.queueId}`)
                          .class("text-ui-xs text-foreground")
                          .children(tr.t("Queues.isDefault")),
                      ),
                      willChangeTimetable &&
                        h.p.class("text-ui-xs text-ink-tertiary").children(tr.t("Queues.saved")),
                      h.div.class("flex justify-end gap-2").children(
                        uiButton(h, {
                          disabled: model.submitting,
                          onPress: QueueRowMsg.ClickedCancelEdit(),
                          size: "xs",
                          variant: "ghost",
                        }).children(tr.t("TwoStep.cancel")),
                        uiButton(h, {
                          disabled: model.submitting || !editValid,
                          size: "xs",
                          type: "submit",
                          variant: "brand",
                        }).children(tr.t("Queues.save")),
                      ),
                    )
                : h.div.class("flex flex-col gap-2").children(
                    h.div.class("flex items-center justify-between gap-2").children(
                      h.div
                        .class("flex flex-wrap items-center gap-2")
                        .children(
                          h.span.class("font-medium text-foreground").children(queue.name),
                          isDefault && uiBadge(h, tr.t("Queues.defaultBadge"), "brand"),
                          uiBadge(h, queue.timeZone, "secondary"),
                        ),
                      h.div.class("flex shrink-0 items-center gap-1").children(
                        uiButton(h, {
                          ariaLabel: tr.t("Queues.edit"),
                          disabled: model.submitting,
                          onPress: (() => {
                            const draft = queueDraftOf(queue, channels);

                            return QueueRowMsg.ClickedStartEdit({
                              channelIds: [...draft.channelIds],
                              isDefault: draft.isDefault,
                              name: draft.name,
                              slots: [...draft.slots],
                              timeZone: draft.timeZone,
                            });
                          })(),
                          size: "xs",
                          variant: "ghost",
                        }).children(icon(h, Pencil, "size-3.5")),
                        uiButton(h, {
                          ariaLabel: tr.t("Queues.deleteTitle", { name: queue.name }),
                          disabled: model.submitting,
                          onPress: QueueRowMsg.ClickedRemove(),
                          size: "xs",
                          variant: "ghost",
                        }).children(icon(h, Trash2, "size-3.5")),
                      ),
                    ),
                    sortedSlots.length === 0
                      ? h.p
                          .class("text-ui-xs text-muted-foreground")
                          .children(tr.t("Queues.noSlot"))
                      : h.p.class("text-ui-xs text-muted-foreground").children(
                          tr.t("Queues.week", {
                            slots: sortedSlots.map((slot) => formatSlotLabel(tr, slot)).join(" · "),
                            zone: queue.timeZone,
                          }),
                        ),
                    preview.noRoom !== null
                      ? h.p.class("text-ui-xs text-ink-tertiary").children(
                          tr.t("Queues.noRoom", {
                            days: queueHorizonDays,
                            reason: preview.noRoom,
                          }),
                        )
                      : preview.nextFree !== null &&
                          h.div.class("flex flex-col gap-1").children(
                            h.p.class("text-ui-xs text-ink-muted").children(
                              tr.t("Queues.nextFree", {
                                at: formatQueueInstant(
                                  h.props.locale,
                                  queue.timeZone,
                                  preview.nextFree,
                                ),
                              }),
                            ),
                            preview.slots.length > 0 &&
                              h.div.class("flex flex-wrap gap-1.5").children(
                                ...preview.slots.map((upcoming) =>
                                  uiBadge(
                                    h,
                                    tr.t("Queues.upcomingSlot", {
                                      at: formatQueueInstant(
                                        h.props.locale,
                                        queue.timeZone,
                                        upcoming.at,
                                      ),
                                      taken: upcoming.postId === null ? "free" : "taken",
                                    }),
                                    upcoming.postId === null ? "outline" : "secondary",
                                  ),
                                ),
                              ),
                          ),
                    missing.length > 0 &&
                      h.p
                        .class("text-ui-xs text-warning-text")
                        .children(tr.t("Queues.missing", { count: missing.length })),
                    queue.held.length > 0 &&
                      h.div
                        .class("flex flex-wrap items-center justify-between gap-2 pt-1")
                        .children(
                          h.span.class("text-ui-xs text-ink-tertiary").children(
                            tr.t("Queues.reshuffle.waiting", {
                              count: queue.held.length,
                              more: "false",
                            }),
                          ),
                          uiButton(h, {
                            disabled: model.submitting,
                            onPress: QueueRowMsg.ClickedReshuffle(),
                            size: "xs",
                            variant: "outline",
                          }).children(
                            icon(h, RefreshCw, "size-3"),
                            model.submitting
                              ? tr.t("Queues.reshuffle.moving")
                              : tr.t("Queues.reshuffle.action"),
                          ),
                        ),
                  ),
            );
          },
        }),
    });
  },
});

const QueuesPageMsg = UiSchema.TaggedEnum({
  AllocatedId: { queueId: Schema.String },
  ChangedName: { value: Schema.String },
  ChangedNewDay: { day: Weekday },
  ChangedNewTime: { value: Schema.String },
  ChangedTimeZone: { value: Schema.String },
  ClickedAddSlot: {},
  ClickedRemoveSlot: { day: Weekday, time: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClosedNewDay: {},
  Failed: { error: PublishingUI.CreateQueue.error },
  OpenedNewDay: {},
  Submitted: {},
  Succeeded: {},
  ToggledChannel: { channelIds: Schema.Array(Schema.String) },
  ToggledDefault: { checked: Schema.Boolean },
});

export const QueuesSettingsPage = Html.component({
  message: QueuesPageMsg,
  model: Schema.Struct({
    channelIds: Schema.Array(Schema.String),
    failure: Schema.NullOr(PublishingUI.CreateQueue.error),
    isDefault: Schema.Boolean,
    name: Schema.String,
    newDay: Weekday,
    newDayOpen: Schema.Boolean,
    newTime: Schema.String,
    pendingId: Schema.NullOr(Schema.String),
    slots: Schema.Array(QueueSlotSchema),
    submitting: Schema.Boolean,
    timeZone: Schema.String,
  }),
  name: "QueuesSettingsPage",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  queries: {
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
    shelf: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: PublishingUI.Shelf,
    },
  },
  restore: (model) => ({ ...model, newDayOpen: false, submitting: false }),
}).make({
  init: () => ({
    channelIds: [],
    failure: null,
    isDefault: false,
    name: "",
    newDay: "monday" as const,
    newDayOpen: false,
    newTime: "09:00",
    pendingId: null,
    slots: [],
    submitting: false,
    timeZone: "UTC",
  }),
  update: {
    AllocatedId: ($, { queueId }) => {
      const details = queueDetailsOf({
        channelIds: $.model.channelIds,
        isDefault: $.model.isDefault,
        name: $.model.name,
        slots: $.model.slots,
        timeZone: $.model.timeZone,
      });

      if (Option.isNone(details)) {
        return $.evolve({ pendingId: null, submitting: false });
      }

      return $.evolve({ pendingId: queueId, submitting: true }).run(
        PublishingUI.CreateQueue.make({
          input: {
            isDefault: details.value.isDefault,
            name: details.value.name,
            queueId: QueueId.make(queueId),
            socialAccountIds: details.value.socialAccountIds,
            timeZone: details.value.timeZone,
            week: details.value.week,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => QueuesPageMsg.Failed({ error }),
            onSuccess: () => QueuesPageMsg.Succeeded(),
          }),
        ),
      );
    },
    ChangedName: ($, { value }) => $.evolve({ failure: null, name: value }),
    ChangedNewDay: ($, { day }) => $.evolve({ newDay: day, newDayOpen: false }),
    ChangedNewTime: ($, { value }) => $.evolve({ newTime: value }),
    ChangedTimeZone: ($, { value }) => $.evolve({ failure: null, timeZone: value }),
    ClickedAddSlot: ($) =>
      /^\d{2}:\d{2}$/u.test($.model.newTime)
        ? $.evolve({
            failure: null,
            slots: [...withSlot($.model.slots, { day: $.model.newDay, time: $.model.newTime })],
          })
        : $.model,
    ClickedRemoveSlot: ($, { day, time }) =>
      $.evolve({
        failure: null,
        slots: [...withoutSlot($.model.slots, { day, time })],
      }),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.pendingId === null) {
        return $.model;
      }

      const details = queueDetailsOf({
        channelIds: $.model.channelIds,
        isDefault: $.model.isDefault,
        name: $.model.name,
        slots: $.model.slots,
        timeZone: $.model.timeZone,
      });

      if (Option.isNone(details)) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        PublishingUI.CreateQueue.make({
          commandId,
          input: {
            isDefault: details.value.isDefault,
            name: details.value.name,
            queueId: QueueId.make($.model.pendingId),
            socialAccountIds: details.value.socialAccountIds,
            timeZone: details.value.timeZone,
            week: details.value.week,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => QueuesPageMsg.Failed({ error }),
            onSuccess: () => QueuesPageMsg.Succeeded(),
          }),
        ),
      );
    },
    ClickedRetryRead: ($) =>
      $.run(retryShelfCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    ClosedNewDay: ($) => $.evolve({ newDayOpen: false }),
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    OpenedNewDay: ($) => $.evolve({ newDayOpen: true }),
    Submitted: ($) => {
      const valid = Option.isSome(
        queueDetailsOf({
          channelIds: $.model.channelIds,
          isDefault: $.model.isDefault,
          name: $.model.name,
          slots: $.model.slots,
          timeZone: $.model.timeZone,
        }),
      );

      if ($.model.submitting || !valid) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        AllocateIdCommand.make({ prefix: "que" }).pipe(
          Command.map((queueId) => QueuesPageMsg.AllocatedId({ queueId })),
        ),
      );
    },
    Succeeded: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        channelIds: [],
        failure: null,
        isDefault: false,
        name: "",
        newDayOpen: false,
        pendingId: null,
        slots: [],
        submitting: false,
      }).run(
        ShowToastCommand.make({
          id: "queue-created",
          title: tr.t("Queues.created"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    ToggledChannel: ($, { channelIds }) => $.evolve({ channelIds: [...channelIds], failure: null }),
    ToggledDefault: ($, { checked }) => $.evolve({ failure: null, isDefault: checked }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const channels = rosterSocialChannelsOf(h.queries.roster);
    const sortedSlots = slotsInWeek(model.slots);
    const canSubmit = Option.isSome(
      queueDetailsOf({
        channelIds: model.channelIds,
        isDefault: model.isDefault,
        name: model.name,
        slots: model.slots,
        timeZone: model.timeZone,
      }),
    );
    const weekdayOptions = weekdays.map((day) => ({
      label: tr.t("Queues.day", { day }),
      value: day,
    }));

    return uiSettingsPage(
      h,
      model.failure !== null &&
        savedItemFailureAlert(h, model.failure, {
          inQueue: true,
          kind: "queue",
          locale: h.props.locale,
          onRetry: (commandId) => QueuesPageMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsTitle(h, { title: tr.t("WorkspaceShell.pages.queues") }),
      uiSettingsGroup(
        h,
        {
          description: `${tr.t("Queues.description")} ${tr.t("Queues.rules", { max: limits.queue })}`,
          title: tr.t("Queues.createTitle"),
        },
        uiSettingsCard(
          h,
          uiSettingsCardBody(
            h,
            h.form
              .on("submit", () => QueuesPageMsg.Submitted(), { preventDefault: true })
              .class("flex flex-col gap-3")
              .children(
                h.div.class("grid gap-3 sm:grid-cols-2").children(
                  h.div.class("flex flex-col gap-1").children(
                    h.label
                      .attr("for", "queue-name")
                      .class(labelClasses)
                      .children(tr.t("Queues.name")),
                    uiInput(h, {
                      id: "queue-name",
                      onUpdate: (value) => QueuesPageMsg.ChangedName({ value }),
                      placeholder: tr.t("Queues.name"),
                      required: true,
                      type: "text",
                      value: model.name,
                    }),
                  ),
                  h.div.class("flex flex-col gap-1").children(
                    h.label
                      .attr("for", "queue-timezone")
                      .class(labelClasses)
                      .children(tr.t("Queues.timeZone")),
                    uiInput(h, {
                      id: "queue-timezone",
                      onUpdate: (value) => QueuesPageMsg.ChangedTimeZone({ value }),
                      placeholder: "UTC",
                      required: true,
                      type: "text",
                      value: model.timeZone,
                    }),
                  ),
                ),
                h.div.class("flex flex-col gap-1.5").children(
                  h.span.class(labelClasses).children(tr.t("Queues.slots")),
                  h.p.class("text-ui-xs text-ink-tertiary").children(
                    tr.t("Queues.slotsHint", {
                      max: maxTimesPerQueue,
                      zone: model.timeZone || "UTC",
                    }),
                  ),
                  h.div.class("flex flex-wrap items-center gap-2").children(
                    h.div.class("w-36 shrink-0").children(
                      uiSelect(h, {
                        ariaLabel: tr.t("Queues.slotDay"),
                        items: weekdayOptions,
                        key: "queue-create-day",
                        onChange: (value) =>
                          QueuesPageMsg.ChangedNewDay({
                            day: Option.getOrElse(decodeWeekday(value), () => model.newDay),
                          }),
                        onClose: () => QueuesPageMsg.ClosedNewDay(),
                        onOpen: () => QueuesPageMsg.OpenedNewDay(),
                        open: model.newDayOpen,
                        size: "sm",
                        value: model.newDay,
                      }),
                    ),
                    uiInput(h, {
                      ariaLabel: tr.t("Queues.slotTime"),
                      className: "w-28",
                      onUpdate: (value) => QueuesPageMsg.ChangedNewTime({ value }),
                      type: "time",
                      value: model.newTime,
                    }),
                    uiButton(h, {
                      disabled: model.slots.length >= maxTimesPerQueue,
                      onPress: QueuesPageMsg.ClickedAddSlot(),
                      size: "xs",
                      variant: "outline",
                    }).children(icon(h, Plus, "size-3"), tr.t("Queues.addSlot")),
                  ),
                  sortedSlots.length === 0
                    ? h.p.class("text-ui-xs text-muted-foreground").children(tr.t("Queues.noSlot"))
                    : h.div.class("flex flex-wrap gap-1.5").children(
                        ...sortedSlots.map((slot) => {
                          const label = formatSlotLabel(tr, slot);

                          return h.span
                            .key(`${slot.day}-${slot.time}`)
                            .class(
                              "hairline inline-flex items-center gap-1 rounded-full bg-surface-2/60 px-2.5 py-0.5 text-ui-xs text-foreground",
                            )
                            .children(
                              label,
                              uiButton(h, {
                                ariaLabel: tr.t("Queues.removeSlot", { slot: label }),
                                className: "size-4 p-0",
                                onPress: QueuesPageMsg.ClickedRemoveSlot({
                                  day: slot.day,
                                  time: slot.time,
                                }),
                                size: "icon-xs",
                                variant: "ghost",
                              }).children(icon(h, X, "size-3")),
                            );
                        }),
                      ),
                ),
                h.div.class("flex flex-col gap-1.5").children(
                  h.span.class(labelClasses).children(tr.t("Queues.channels")),
                  h.p
                    .class("text-ui-xs text-ink-tertiary")
                    .children(tr.t("Queues.channelsHint", { max: maxSocialAccountsPerQueue })),
                  channels.length === 0
                    ? h.p.class("text-xs text-muted-foreground").children(tr.t("Queues.noChannels"))
                    : h.div.class("flex flex-wrap gap-2").children(
                        ...channels.map((channel) => {
                          const checked = model.channelIds.includes(channel.id);
                          const id = `queue-create-ch-${channel.id}`;

                          return h.label
                            .key(channel.id)
                            .attr("for", id)
                            .class(
                              "hairline inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-surface-2/60 px-2.5 py-1 text-ui-xs text-foreground",
                            )
                            .children(
                              uiCheckbox(h, {
                                ariaLabel: channelTitle(channel),
                                checked,
                                id,
                                onToggle: (next) =>
                                  QueuesPageMsg.ToggledChannel({
                                    channelIds: [
                                      ...withChannel(model.channelIds, channels, channel.id, next),
                                    ],
                                  }),
                              }),
                              platformMark(h, channel.platform, "size-3.5 shrink-0"),
                              h.span.children(channelTitle(channel)),
                            );
                        }),
                      ),
                ),
                h.div.class("flex items-center gap-2").children(
                  uiCheckbox(h, {
                    ariaLabel: tr.t("Queues.isDefault"),
                    checked: model.isDefault,
                    id: "queue-create-default",
                    onToggle: (checked) => QueuesPageMsg.ToggledDefault({ checked }),
                  }),
                  h.label
                    .attr("for", "queue-create-default")
                    .class("text-ui text-foreground")
                    .children(tr.t("Queues.isDefault")),
                ),
                h.div.class("flex justify-end").children(
                  uiButton(h, {
                    disabled: model.submitting || !canSubmit,
                    type: "submit",
                    variant: "brand",
                  }).children(
                    icon(h, Plus, "size-3.5"),
                    model.submitting ? tr.t("Queues.creating") : tr.t("Queues.create"),
                  ),
                ),
              ),
          ),
        ),
      ),
      uiSettingsGroup(
        h,
        { title: tr.t("Queues.listTitle") },
        Option.match(AsyncResult.value(h.queries.shelf), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.shelf)
              ? readFailureAlert(h, readFailureOf(h.queries.shelf), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: QueuesPageMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (snap) => {
            const shelf = Option.getOrNull(snap.state);
            const ids = shelf === null ? [] : shelf.queue;
            const defaultQueueId = shelf === null ? null : shelf.defaultQueue;

            return ids.length === 0
              ? uiEmptyState(h, {
                  illustration: emptyAutomationsIllustration(h),
                  title: tr.t("Queues.empty"),
                })
              : uiListFrame(
                  h,
                  ...ids.map((queueId) =>
                    QueueCardRow(h, {
                      key: `queue-${queueId}`,
                      props: {
                        defaultQueueId,
                        locale: h.props.locale,
                        queueId,
                        workspaceId: h.props.workspaceId,
                      },
                    }),
                  ),
                );
          },
        }),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// 7. Recycling (/settings/recycling)
// ---------------------------------------------------------------------------

const RecyclingRowMsg = UiSchema.TaggedEnum({
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedStop: {},
  Failed: { error: PublishingUI.StopRecycling.error },
  Succeeded: {},
});

const RecyclingCardRow = Html.component({
  message: RecyclingRowMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(PublishingUI.StopRecycling.error),
    stopping: Schema.Boolean,
  }),
  name: "RecyclingCardRow",
  props: Schema.Struct({
    locale: LocaleSchema,
    ruleId: RecyclingRuleId,
    workspaceId: Schema.String,
  }),
  queries: {
    card: {
      args: ({ props }) => ({ key: props.ruleId }),
      query: PublishingUI.RecyclingCard,
    },
  },
}).make({
  init: () => ({ failure: null, stopping: false }),
  update: {
    ClickedRetryCommand: ($, { commandId }) =>
      $.evolve({ failure: null, stopping: true }).run(
        PublishingUI.StopRecycling.make({ commandId, input: { ruleId: $.props.ruleId } }).pipe(
          Command.match({
            onFailure: (error) => RecyclingRowMsg.Failed({ error }),
            onSuccess: () => RecyclingRowMsg.Succeeded(),
          }),
        ),
      ),
    ClickedStop: ($) =>
      $.model.stopping
        ? $.model
        : $.evolve({ failure: null, stopping: true }).run(
            PublishingUI.StopRecycling.make({ input: { ruleId: $.props.ruleId } }).pipe(
              Command.match({
                onFailure: (error) => RecyclingRowMsg.Failed({ error }),
                onSuccess: () => RecyclingRowMsg.Succeeded(),
              }),
            ),
          ),
    Failed: ($, { error }) => $.evolve({ failure: error, stopping: false }),
    Succeeded: ($) => $.evolve({ failure: null, stopping: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return Option.match(AsyncResult.value(h.queries.card), {
      onNone: () => h.div.class("px-4 py-3 text-xs text-muted-foreground").children(h.props.ruleId),
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => h.div.class("hidden"),
          onSome: (rule) =>
            rule._tag !== "Kept"
              ? h.div.class("hidden")
              : h.div.class("flex flex-col gap-2 px-4 py-3 text-sm").children(
                  model.failure !== null &&
                    commandFailureAlert(h, model.failure, {
                      locale: h.props.locale,
                      onRetry: (commandId) => RecyclingRowMsg.ClickedRetryCommand({ commandId }),
                      tr,
                      workspaceId: h.props.workspaceId,
                    }),
                  h.div.class("flex items-center justify-between gap-2").children(
                    h.div
                      .class("flex items-center gap-2")
                      .children(
                        h.span
                          .class("font-mono text-xs text-foreground")
                          .children(rule.sourcePostId),
                        uiBadge(h, `${String(rule.made)} made`, "secondary"),
                      ),
                    uiButton(h, {
                      disabled: model.stopping,
                      onPress: RecyclingRowMsg.ClickedStop(),
                      size: "xs",
                      variant: "destructive",
                    }).children("Stop"),
                  ),
                ),
        }),
    });
  },
});

export const RecyclingSettingsPage = Html.component({
  message: ShelfListMsg,
  model: Schema.Struct({}),
  name: "RecyclingSettingsPage",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  queries: {
    shelf: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: PublishingUI.Shelf,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRetryRead: ($) =>
      $.run(retryShelfCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { heading: "page", title: tr.t("WorkspaceShell.pages.recycling") },
        Option.match(AsyncResult.value(h.queries.shelf), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.shelf)
              ? readFailureAlert(h, readFailureOf(h.queries.shelf), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: ShelfListMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (snap) => {
            const ids = Option.match(snap.state, {
              onNone: () => [],
              onSome: (s) => s.recyclingRule,
            });

            return ids.length === 0
              ? uiEmptyState(h, {
                  illustration: emptyAutomationsIllustration(h),
                  title: "No active recycling rules",
                })
              : uiListFrame(
                  h,
                  ...ids.map((ruleId) =>
                    RecyclingCardRow(h, {
                      key: `rec-${ruleId}`,
                      props: { locale: h.props.locale, ruleId, workspaceId: h.props.workspaceId },
                    }),
                  ),
                );
          },
        }),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// 8. Follow-ups (/settings/follow-ups) — Shelf + RuleDetails + RuleReach + Actions
// ---------------------------------------------------------------------------

const followUpSummaryOf = (tr: Translator, rule: FollowUpRule): string => {
  const comment = rule.comment === null ? "no" : "yes";
  const repost = rule.repost ? "yes" : "no";

  if (rule.likes !== null) {
    return tr.t("FollowUps.does", { comment, likes: rule.likes, repost });
  }

  return tr.t("FollowUps.doesAfter", {
    comment,
    minutes: rule.minutes ?? 1,
    repost,
  });
};

const FollowUpActionSchema = Schema.Literals(["approve", "pause", "resume", "stop"]);

const FollowUpRowError = Schema.Union([
  PublishingUI.ApproveFollowUpRule.error,
  PublishingUI.PauseFollowUpRule.error,
  PublishingUI.ResumeFollowUpRule.error,
  PublishingUI.StopFollowUpRule.error,
]);

const FollowUpRowMsg = UiSchema.TaggedEnum({
  ClickedAction: { action: FollowUpActionSchema },
  ClickedRetryCommand: { commandId: Schema.String },
  Done: {
    toastKey: Schema.Literals([
      "FollowUps.approved",
      "FollowUps.paused",
      "FollowUps.resumed",
      "FollowUps.stopped",
    ]),
  },
  Failed: { error: FollowUpRowError },
});

const runFollowUpAction = (
  action: typeof FollowUpActionSchema.Type,
  ruleId: FollowUpRuleId,
  commandId?: string,
) => {
  const idPart = commandId === undefined ? {} : { commandId };

  if (action === "approve") {
    return PublishingUI.ApproveFollowUpRule.make({ ...idPart, input: { ruleId } }).pipe(
      Command.match({
        onFailure: (error) => FollowUpRowMsg.Failed({ error }),
        onSuccess: () => FollowUpRowMsg.Done({ toastKey: "FollowUps.approved" }),
      }),
    );
  }

  if (action === "pause") {
    return PublishingUI.PauseFollowUpRule.make({ ...idPart, input: { ruleId } }).pipe(
      Command.match({
        onFailure: (error) => FollowUpRowMsg.Failed({ error }),
        onSuccess: () => FollowUpRowMsg.Done({ toastKey: "FollowUps.paused" }),
      }),
    );
  }

  if (action === "resume") {
    return PublishingUI.ResumeFollowUpRule.make({ ...idPart, input: { ruleId } }).pipe(
      Command.match({
        onFailure: (error) => FollowUpRowMsg.Failed({ error }),
        onSuccess: () => FollowUpRowMsg.Done({ toastKey: "FollowUps.resumed" }),
      }),
    );
  }

  return PublishingUI.StopFollowUpRule.make({ ...idPart, input: { ruleId } }).pipe(
    Command.match({
      onFailure: (error) => FollowUpRowMsg.Failed({ error }),
      onSuccess: () => FollowUpRowMsg.Done({ toastKey: "FollowUps.stopped" }),
    }),
  );
};

const FollowUpCardRow = Html.component({
  message: FollowUpRowMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(FollowUpRowError),
    lastAction: Schema.NullOr(FollowUpActionSchema),
    submitting: Schema.Boolean,
  }),
  name: "FollowUpCardRow",
  props: Schema.Struct({
    locale: LocaleSchema,
    ruleId: FollowUpRuleId,
    workspaceId: Schema.String,
  }),
  queries: {
    card: {
      args: ({ props }) => ({ key: props.ruleId }),
      query: PublishingUI.RuleDetails,
    },
    reach: {
      args: ({ props }) => ({ input: { ruleId: props.ruleId } }),
      query: PublishingUI.RuleReach,
    },
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
  },
}).make({
  init: () => ({ failure: null, lastAction: null, submitting: false }),
  update: {
    ClickedAction: ($, { action }) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failure: null, lastAction: action, submitting: true }).run(
            runFollowUpAction(action, $.props.ruleId),
          ),
    ClickedRetryCommand: ($, { commandId }) =>
      $.model.submitting || $.model.lastAction === null
        ? $.model
        : $.evolve({ failure: null, submitting: true }).run(
            runFollowUpAction($.model.lastAction, $.props.ruleId, commandId),
          ),
    Done: ($, { toastKey }) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({ failure: null, lastAction: null, submitting: false }).run(
        ShowToastCommand.make({
          id: `follow-up-row-${$.props.ruleId}`,
          title: tr.t(toastKey),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const channels = rosterSocialChannelsOf(h.queries.roster);

    return Option.match(AsyncResult.value(h.queries.card), {
      onNone: () => h.div.class("px-4 py-3 text-xs text-muted-foreground").children(h.props.ruleId),
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => h.div.class("hidden"),
          onSome: (kept) => {
            if (kept._tag !== "Kept") {
              return h.div.class("hidden");
            }

            const rule = ruleOf(h.props.ruleId, kept);
            const matchedChannel =
              rule.channelId === null
                ? undefined
                : channels.find((channel) => channel.id === rule.channelId);
            const statusVariant =
              rule.status === "active"
                ? "success"
                : rule.status === "paused"
                  ? "warning"
                  : "secondary";
            const reachedAccounts = Option.match(AsyncResult.value(h.queries.reach), {
              onNone: () => [],
              onSome: (result) => result.accounts,
            });

            return h.div.class("flex flex-col gap-2 px-4 py-3 text-ui").children(
              model.failure !== null &&
                commandFailureAlert(h, model.failure, {
                  locale: h.props.locale,
                  onRetry: (commandId) => FollowUpRowMsg.ClickedRetryCommand({ commandId }),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              h.div.class("flex flex-wrap items-start justify-between gap-2").children(
                h.div.class("min-w-0 flex-1 space-y-1").children(
                  h.div.class("flex flex-wrap items-center gap-1.5").children(
                    uiBadge(h, tr.t("FollowUps.status", { status: rule.status }), statusVariant),
                    rule.status !== "ended" &&
                      rule.approval === "pending" &&
                      uiBadge(h, tr.t("FollowUps.awaitingApproval"), "warning"),
                    rule.postId !== null
                      ? uiLinkButton(h, {
                          href: localizePath(
                            `/${h.props.workspaceId}/posts/${rule.postId}`,
                            h.props.locale,
                          ),
                          size: "xs",
                          variant: "outline",
                        }).children(tr.t("FollowUps.post"))
                      : uiBadge(
                          h,
                          matchedChannel === undefined
                            ? tr.t("FollowUps.onChannel")
                            : `${tr.t("FollowUps.onChannel")} · ${channelTitle(matchedChannel)}`,
                          "secondary",
                        ),
                  ),
                  h.p.class("font-medium text-foreground").children(followUpSummaryOf(tr, rule)),
                  rule.comment !== null &&
                    h.p
                      .class("whitespace-pre-wrap text-xs text-muted-foreground")
                      .children(rule.comment),
                  rule.endedReason !== null &&
                    h.p
                      .class("text-ui-xs text-ink-tertiary")
                      .children(tr.t("FollowUps.ended", { reason: rule.endedReason })),
                  reachedAccounts.length > 0 &&
                    h.div.class("flex flex-col gap-0.5 pt-0.5").children(
                      ...reachedAccounts.map((reached) => {
                        const carried = carriedOf(rule, reached);

                        return h.p
                          .key(reached.socialAccountId)
                          .class("text-ui-xs text-ink-tertiary")
                          .children(
                            tr.t("FollowUps.carries", {
                              comment: carried.comment,
                              platform: reached.platform,
                              repost: carried.repost,
                            }),
                          );
                      }),
                    ),
                ),
                rule.status !== "ended" &&
                  h.div.class("flex shrink-0 flex-wrap items-center gap-1.5").children(
                    rule.approval === "pending" &&
                      uiButton(h, {
                        disabled: model.submitting,
                        onPress: FollowUpRowMsg.ClickedAction({ action: "approve" }),
                        size: "xs",
                        variant: "brand",
                      }).children(tr.t("FollowUps.approve")),
                    rule.status === "active" &&
                      uiButton(h, {
                        disabled: model.submitting,
                        onPress: FollowUpRowMsg.ClickedAction({ action: "pause" }),
                        size: "xs",
                        variant: "outline",
                      }).children(tr.t("FollowUps.pause")),
                    rule.status === "paused" &&
                      uiButton(h, {
                        disabled: model.submitting,
                        onPress: FollowUpRowMsg.ClickedAction({ action: "resume" }),
                        size: "xs",
                        variant: "outline",
                      }).children(tr.t("FollowUps.resume")),
                    uiButton(h, {
                      disabled: model.submitting,
                      onPress: FollowUpRowMsg.ClickedAction({ action: "stop" }),
                      size: "xs",
                      variant: "destructive",
                    }).children(tr.t("FollowUps.stop")),
                  ),
              ),
            );
          },
        }),
    });
  },
});

const FollowUpsPageMsg = UiSchema.TaggedEnum({
  AllocatedId: { ruleId: Schema.String },
  ChangedChannelId: { value: Schema.String },
  ChangedComment: { value: Schema.String },
  ChangedLikes: { value: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClosedChannel: {},
  Failed: { error: PublishingUI.StartFollowUpRule.error },
  OpenedChannel: {},
  Submitted: {},
  Succeeded: {},
  ToggledRepost: { checked: Schema.Boolean },
});

const channelOfferOf = (
  channelId: string,
  channels: readonly { readonly id: string; readonly platform: string }[],
): FollowUpOffer => {
  if (channelId === "") {
    return "none";
  }

  const platforms = new Map(channels.map((channel) => [channel.id, channel.platform]));

  return followUpOfferOn(
    {
      targets: [{ socialAccountId: channelId, status: { _tag: "Pending" } }],
    },
    (id) => platforms.get(id),
  );
};

export const FollowUpsSettingsPage = Html.component({
  message: FollowUpsPageMsg,
  model: Schema.Struct({
    channelId: Schema.String,
    channelOpen: Schema.Boolean,
    comment: Schema.String,
    failure: Schema.NullOr(PublishingUI.StartFollowUpRule.error),
    likes: Schema.String,
    pendingId: Schema.NullOr(Schema.String),
    repost: Schema.Boolean,
    submitting: Schema.Boolean,
  }),
  name: "FollowUpsSettingsPage",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  queries: {
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
    shelf: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: PublishingUI.Shelf,
    },
  },
  restore: (model) => ({ ...model, channelOpen: false, submitting: false }),
}).make({
  init: () => ({
    channelId: "",
    channelOpen: false,
    comment: freshFollowUp.comment,
    failure: null,
    likes: freshFollowUp.likes,
    pendingId: null,
    repost: freshFollowUp.repost,
    submitting: false,
  }),
  update: {
    AllocatedId: ($, { ruleId }) => {
      const request = followUpRequestOf({
        comment: $.model.comment,
        likes: $.model.likes,
        repost: $.model.repost,
      });

      if ($.model.channelId === "" || !Option.isOption(request) || Option.isNone(request)) {
        return $.evolve({ pendingId: null, submitting: false });
      }

      return $.evolve({ pendingId: ruleId, submitting: true }).run(
        PublishingUI.StartFollowUpRule.make({
          input: {
            comment: request.value.comment,
            repost: request.value.repost,
            ruleId: FollowUpRuleId.make(ruleId),
            scope: { _tag: "Account", socialAccountId: SocialAccountId.make($.model.channelId) },
            trigger: request.value.trigger,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => FollowUpsPageMsg.Failed({ error }),
            onSuccess: () => FollowUpsPageMsg.Succeeded(),
          }),
        ),
      );
    },
    ChangedChannelId: ($, { value }) =>
      $.evolve({ channelId: value, channelOpen: false, failure: null }),
    ChangedComment: ($, { value }) => $.evolve({ comment: value, failure: null }),
    ChangedLikes: ($, { value }) => $.evolve({ failure: null, likes: value }),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.pendingId === null || $.model.channelId === "") {
        return $.model;
      }

      const request = followUpRequestOf({
        comment: $.model.comment,
        likes: $.model.likes,
        repost: $.model.repost,
      });

      if (!Option.isOption(request) || Option.isNone(request)) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        PublishingUI.StartFollowUpRule.make({
          commandId,
          input: {
            comment: request.value.comment,
            repost: request.value.repost,
            ruleId: FollowUpRuleId.make($.model.pendingId),
            scope: { _tag: "Account", socialAccountId: SocialAccountId.make($.model.channelId) },
            trigger: request.value.trigger,
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => FollowUpsPageMsg.Failed({ error }),
            onSuccess: () => FollowUpsPageMsg.Succeeded(),
          }),
        ),
      );
    },
    ClickedRetryRead: ($) =>
      $.run(retryShelfCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    ClosedChannel: ($) => $.evolve({ channelOpen: false }),
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    OpenedChannel: ($) => $.evolve({ channelOpen: true }),
    Submitted: ($) => {
      const request = followUpRequestOf({
        comment: $.model.comment,
        likes: $.model.likes,
        repost: $.model.repost,
      });

      if (
        $.model.submitting ||
        $.model.channelId === "" ||
        !Option.isOption(request) ||
        Option.isNone(request)
      ) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        AllocateIdCommand.make({ prefix: "fur" }).pipe(
          Command.map((ruleId) => FollowUpsPageMsg.AllocatedId({ ruleId })),
        ),
      );
    },
    Succeeded: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        channelId: "",
        channelOpen: false,
        comment: freshFollowUp.comment,
        failure: null,
        likes: freshFollowUp.likes,
        pendingId: null,
        repost: freshFollowUp.repost,
        submitting: false,
      }).run(
        ShowToastCommand.make({
          id: "follow-up-started",
          title: tr.t("FollowUps.started"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    ToggledRepost: ($, { checked }) => $.evolve({ failure: null, repost: checked }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const channels = rosterSocialChannelsOf(h.queries.roster);
    const supportedChannels = channels.filter(
      (channel) => channelOfferOf(channel.id, channels) !== "none",
    );
    const offered = channelOfferOf(model.channelId, channels);
    const offersComment = offered === "both" || offered === "comment";
    const offersRepost = offered === "both" || offered === "repost";
    const request = followUpRequestOf({
      comment: offersComment ? model.comment : "",
      likes: model.likes,
      repost: offersRepost ? model.repost : false,
    });
    const canSubmit =
      model.channelId !== "" &&
      offered !== "none" &&
      Option.isOption(request) &&
      Option.isSome(request);
    const channelOptions = supportedChannels.map((channel) => ({
      label: `${channelTitle(channel)} (${tr.t("ChannelsPage.platform", { platform: channel.platform })})`,
      value: channel.id,
    }));

    return uiSettingsPage(
      h,
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => FollowUpsPageMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsTitle(h, { title: tr.t("WorkspaceShell.pages.followUps") }),
      uiSettingsGroup(
        h,
        {
          description: tr.t("FollowUps.description"),
          title: tr.t("FollowUps.onChannel"),
        },
        uiSettingsCard(
          h,
          uiSettingsCardBody(
            h,
            h.form
              .on("submit", () => FollowUpsPageMsg.Submitted(), { preventDefault: true })
              .class("flex flex-col gap-3")
              .children(
                h.div.class("grid gap-3 sm:grid-cols-2").children(
                  h.div.class("flex flex-col gap-1").children(
                    h.label
                      .attr("for", "follow-up-channel")
                      .class(labelClasses)
                      .children(tr.t("Signatures.channel")),
                    uiSelect(h, {
                      ariaLabel: tr.t("Signatures.channel"),
                      disabled: supportedChannels.length === 0,
                      id: "follow-up-channel",
                      items: channelOptions,
                      key: "follow-up-channel",
                      onChange: (value) => FollowUpsPageMsg.ChangedChannelId({ value }),
                      onClose: () => FollowUpsPageMsg.ClosedChannel(),
                      onOpen: () => FollowUpsPageMsg.OpenedChannel(),
                      open: model.channelOpen,
                      placeholder: tr.t("Signatures.chooseChannel"),
                      size: "sm",
                      value: model.channelId,
                    }),
                  ),
                  h.div.class("flex flex-col gap-1").children(
                    h.label
                      .attr("for", "follow-up-likes")
                      .class(labelClasses)
                      .children(tr.t("FollowUps.form.likes")),
                    uiInput(h, {
                      id: "follow-up-likes",
                      inputMode: "numeric",
                      invalid: request === "likes",
                      onUpdate: (value) => FollowUpsPageMsg.ChangedLikes({ value }),
                      type: "text",
                      value: model.likes,
                    }),
                    request === "likes" &&
                      h.p
                        .class("text-ui-xs text-destructive-text")
                        .children(tr.t("FollowUps.form.likesInvalid")),
                  ),
                ),
                offered !== "none" &&
                  h.p
                    .class("text-ui-xs text-ink-tertiary")
                    .children(tr.t("FollowUps.form.description", { offered })),
                offersComment &&
                  h.div.class("flex flex-col gap-1").children(
                    h.label
                      .attr("for", "follow-up-comment")
                      .class(labelClasses)
                      .children(tr.t("FollowUps.form.comment")),
                    uiTextarea(h, {
                      id: "follow-up-comment",
                      onUpdate: (value) => FollowUpsPageMsg.ChangedComment({ value }),
                      rows: 3,
                      value: model.comment,
                    }),
                    h.p
                      .class("text-ui-xs text-ink-tertiary")
                      .children(tr.t("FollowUps.form.commentHelp")),
                  ),
                offersRepost &&
                  h.div.class("flex items-center gap-2").children(
                    uiCheckbox(h, {
                      ariaLabel: tr.t("FollowUps.form.repost", { offered }),
                      checked: model.repost,
                      id: "follow-up-repost",
                      onToggle: (checked) => FollowUpsPageMsg.ToggledRepost({ checked }),
                    }),
                    h.label
                      .attr("for", "follow-up-repost")
                      .class("text-ui text-foreground")
                      .children(tr.t("FollowUps.form.repost", { offered })),
                  ),
                offered !== "none" &&
                  request === "nothing" &&
                  h.p
                    .class("text-ui-xs text-ink-tertiary")
                    .children(tr.t("FollowUps.form.nothing", { offered })),
                h.p.class("text-ui-xs text-ink-tertiary").children(tr.t("FollowUps.form.public")),
                h.div.class("flex justify-end").children(
                  uiButton(h, {
                    disabled: model.submitting || !canSubmit,
                    type: "submit",
                    variant: "brand",
                  }).children(icon(h, Plus, "size-3.5"), tr.t("FollowUps.form.start")),
                ),
              ),
          ),
        ),
      ),
      uiSettingsGroup(
        h,
        { title: tr.t("FollowUps.listTitle") },
        Option.match(AsyncResult.value(h.queries.shelf), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.shelf)
              ? readFailureAlert(h, readFailureOf(h.queries.shelf), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: FollowUpsPageMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (snap) => {
            const ids = snap.state.pipe(Option.getOrNull, rulesOnShelf);

            return ids.length === 0
              ? uiEmptyState(h, {
                  illustration: emptyAutomationsIllustration(h),
                  title: tr.t("FollowUps.empty"),
                })
              : uiListFrame(
                  h,
                  ...ids.map((ruleId) =>
                    FollowUpCardRow(h, {
                      key: `fu-${ruleId}`,
                      props: { locale: h.props.locale, ruleId, workspaceId: h.props.workspaceId },
                    }),
                  ),
                );
          },
        }),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// 9. Comment Rules (/settings/comment-rules)
// ---------------------------------------------------------------------------

const CommentRuleError = Schema.Union([
  InboxUI.PauseAutomation.error,
  InboxUI.ResumeAutomation.error,
  InboxUI.StopAutomation.error,
]);

const CommentRulesMsg = UiSchema.TaggedEnum({
  ClickedAction: {
    action: Schema.Literals(["pause", "resume", "stop"]),
    automationId: AutomationId,
  },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  Failed: { error: CommentRuleError },
  Succeeded: {},
});

const retryAutomationsCmd = Command.make("SettingsMore/RetryAutomations", {}, () =>
  InboxUI.Automations.invalidate({ input: {} }),
);

export const CommentRulesSettingsPage = Html.component({
  message: CommentRulesMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(CommentRuleError),
    lastAction: Schema.NullOr(Schema.Literals(["pause", "resume", "stop"])),
    lastAutomationId: Schema.NullOr(AutomationId),
    submitting: Schema.Boolean,
  }),
  name: "CommentRulesSettingsPage",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  queries: {
    automations: {
      args: () => ({ input: {} }),
      query: InboxUI.Automations,
    },
  },
}).make({
  init: () => ({ failure: null, lastAction: null, lastAutomationId: null, submitting: false }),
  update: {
    ClickedAction: ($, { action, automationId }) => {
      if ($.model.submitting) {
        return $.model;
      }

      const issued =
        action === "pause"
          ? InboxUI.PauseAutomation.make({ input: { automationId } }).pipe(
              Command.match({
                onFailure: (error) => CommentRulesMsg.Failed({ error }),
                onSuccess: () => CommentRulesMsg.Succeeded(),
              }),
            )
          : action === "resume"
            ? InboxUI.ResumeAutomation.make({ input: { automationId } }).pipe(
                Command.match({
                  onFailure: (error) => CommentRulesMsg.Failed({ error }),
                  onSuccess: () => CommentRulesMsg.Succeeded(),
                }),
              )
            : InboxUI.StopAutomation.make({
                input: { automationId, workspaceId: WorkspaceId.make($.props.workspaceId) },
              }).pipe(
                Command.match({
                  onFailure: (error) => CommentRulesMsg.Failed({ error }),
                  onSuccess: () => CommentRulesMsg.Succeeded(),
                }),
              );

      return $.evolve({
        failure: null,
        lastAction: action,
        lastAutomationId: automationId,
        submitting: true,
      }).run(issued);
    },
    ClickedRetryCommand: ($, { commandId }) => {
      const action = $.model.lastAction;
      const automationId = $.model.lastAutomationId;

      if (action === null || automationId === null) {
        return $.model;
      }

      const issued =
        action === "pause"
          ? InboxUI.PauseAutomation.make({ commandId, input: { automationId } }).pipe(
              Command.match({
                onFailure: (error) => CommentRulesMsg.Failed({ error }),
                onSuccess: () => CommentRulesMsg.Succeeded(),
              }),
            )
          : action === "resume"
            ? InboxUI.ResumeAutomation.make({ commandId, input: { automationId } }).pipe(
                Command.match({
                  onFailure: (error) => CommentRulesMsg.Failed({ error }),
                  onSuccess: () => CommentRulesMsg.Succeeded(),
                }),
              )
            : InboxUI.StopAutomation.make({
                commandId,
                input: { automationId, workspaceId: WorkspaceId.make($.props.workspaceId) },
              }).pipe(
                Command.match({
                  onFailure: (error) => CommentRulesMsg.Failed({ error }),
                  onSuccess: () => CommentRulesMsg.Succeeded(),
                }),
              );

      return $.evolve({ failure: null, submitting: true }).run(issued);
    },
    ClickedRetryRead: ($) => $.run(retryAutomationsCmd.make().pipe(Command.asNoop)),
    Failed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    Succeeded: ($) =>
      $.evolve({ failure: null, submitting: false }).run(
        retryAutomationsCmd.make().pipe(Command.asNoop),
      ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => CommentRulesMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsGroup(
        h,
        { heading: "page", title: tr.t("WorkspaceShell.pages.commentRules") },
        Option.match(AsyncResult.value(h.queries.automations), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.automations)
              ? readFailureAlert(h, readFailureOf(h.queries.automations), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: CommentRulesMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (rows) =>
            rows.length === 0
              ? uiEmptyState(h, {
                  illustration: emptyAutomationsIllustration(h),
                  title: "No comment automations",
                })
              : uiListFrame(
                  h,
                  ...rows.map((row) =>
                    h.div
                      .key(row.automationId)
                      .class("flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs")
                      .children(
                        h.div
                          .class("flex flex-col gap-0.5")
                          .children(
                            h.span
                              .class("font-medium text-foreground")
                              .children(row.keywords.join(", ")),
                            h.span.class("text-muted-foreground").children(row.reply),
                          ),
                        h.div.class("flex items-center gap-1.5").children(
                          uiBadge(h, row.paused ? "Paused" : "Active", "secondary"),
                          uiButton(h, {
                            disabled: model.submitting,
                            onPress: CommentRulesMsg.ClickedAction({
                              action: row.paused ? "resume" : "pause",
                              automationId: row.automationId,
                            }),
                            size: "xs",
                            variant: "outline",
                          }).children(row.paused ? "Resume" : "Pause"),
                          uiButton(h, {
                            disabled: model.submitting,
                            onPress: CommentRulesMsg.ClickedAction({
                              action: "stop",
                              automationId: row.automationId,
                            }),
                            size: "xs",
                            variant: "destructive",
                          }).children("Stop"),
                        ),
                      ),
                  ),
                ),
        }),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// 10. Feeds (/settings/feeds)
// ---------------------------------------------------------------------------

const FeedRowMsg = UiSchema.TaggedEnum({
  ClickedRemove: {},
  ClickedRetryCommand: { commandId: Schema.String },
  Failed: { error: PublishingUI.RemoveFeed.error },
  Succeeded: {},
});

const FeedCardRow = Html.component({
  message: FeedRowMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(PublishingUI.RemoveFeed.error),
    removing: Schema.Boolean,
  }),
  name: "FeedCardRow",
  props: Schema.Struct({ feedId: FeedId, locale: LocaleSchema, workspaceId: Schema.String }),
  queries: {
    card: {
      args: ({ props }) => ({ key: props.feedId }),
      query: PublishingUI.FeedCard,
    },
  },
}).make({
  init: () => ({ failure: null, removing: false }),
  update: {
    ClickedRemove: ($) =>
      $.model.removing
        ? $.model
        : $.evolve({ failure: null, removing: true }).run(
            PublishingUI.RemoveFeed.make({ input: { feedId: $.props.feedId } }).pipe(
              Command.match({
                onFailure: (error) => FeedRowMsg.Failed({ error }),
                onSuccess: () => FeedRowMsg.Succeeded(),
              }),
            ),
          ),
    ClickedRetryCommand: ($, { commandId }) =>
      $.evolve({ failure: null, removing: true }).run(
        PublishingUI.RemoveFeed.make({ commandId, input: { feedId: $.props.feedId } }).pipe(
          Command.match({
            onFailure: (error) => FeedRowMsg.Failed({ error }),
            onSuccess: () => FeedRowMsg.Succeeded(),
          }),
        ),
      ),
    Failed: ($, { error }) => $.evolve({ failure: error, removing: false }),
    Succeeded: ($) => $.evolve({ failure: null, removing: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return Option.match(AsyncResult.value(h.queries.card), {
      onNone: () => h.div.class("px-4 py-3 text-xs text-muted-foreground").children(h.props.feedId),
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => h.div.class("hidden"),
          onSome: (feed) =>
            feed._tag !== "Following"
              ? h.div.class("hidden")
              : h.div.class("flex flex-col gap-2 px-4 py-3 text-sm").children(
                  model.failure !== null &&
                    commandFailureAlert(h, model.failure, {
                      locale: h.props.locale,
                      onRetry: (commandId) => FeedRowMsg.ClickedRetryCommand({ commandId }),
                      tr,
                      workspaceId: h.props.workspaceId,
                    }),
                  h.div.class("flex items-center justify-between gap-2").children(
                    h.div
                      .class("min-w-0")
                      .children(
                        h.p
                          .class("truncate font-medium text-foreground")
                          .children(feed.title ?? feed.address),
                        h.p
                          .class("truncate font-mono text-xs text-muted-foreground")
                          .children(feed.address),
                      ),
                    uiButton(h, {
                      ariaLabel: "Remove feed",
                      disabled: model.removing,
                      onPress: FeedRowMsg.ClickedRemove(),
                      size: "xs",
                      variant: "ghost",
                    }).children(icon(h, Trash2, "size-3.5")),
                  ),
                ),
        }),
    });
  },
});

export const FeedsSettingsPage = Html.component({
  message: ShelfListMsg,
  model: Schema.Struct({}),
  name: "FeedsSettingsPage",
  props: Schema.Struct({ locale: LocaleSchema, workspaceId: Schema.String }),
  queries: {
    shelf: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: PublishingUI.Shelf,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRetryRead: ($) =>
      $.run(retryShelfCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { heading: "page", title: tr.t("WorkspaceShell.pages.feeds") },
        Option.match(AsyncResult.value(h.queries.shelf), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.shelf)
              ? readFailureAlert(h, readFailureOf(h.queries.shelf), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: ShelfListMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (snap) => {
            const ids = Option.match(snap.state, { onNone: () => [], onSome: (s) => s.feed });

            return ids.length === 0
              ? uiEmptyState(h, {
                  illustration: emptyAutomationsIllustration(h),
                  title: "No RSS / Atom feeds followed",
                })
              : uiListFrame(
                  h,
                  ...ids.map((feedId) =>
                    FeedCardRow(h, {
                      key: `feed-${feedId}`,
                      props: { feedId, locale: h.props.locale, workspaceId: h.props.workspaceId },
                    }),
                  ),
                );
          },
        }),
      ),
    );
  },
});
