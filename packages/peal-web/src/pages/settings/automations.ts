import { Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Trash2 } from "lucide";
import { AutomationId } from "peal-domain-inbox/Automation/Automation.id";
import { FeedId } from "peal-domain-publishing/Feeds/Feed.id";
import { FollowUpRuleId } from "peal-domain-publishing/FollowUps/FollowUpRule.id";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { RecyclingRuleId } from "peal-domain-publishing/Recycling/RecyclingRule.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { icon } from "peal-ui/effect/icon";
import {
  uiBadge,
  uiButton,
  uiEmptyState,
  uiListFrame,
  uiSettingsGroup,
  uiSettingsPage,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { InboxUI, PublishingUI } from "#api/domain-ui.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { createTranslator } from "#i18n/translator.ts";
import { retryShelfCmd, ShelfListMsg } from "#pages/settings/publishing.ts";

const LocaleSchema = Schema.Literals(["en", "fr"]);

// ---------------------------------------------------------------------------
// 6–10. Queues, Recycling, Follow-ups, Comment Rules, Feeds
// ---------------------------------------------------------------------------

const QueueRowMsg = UiSchema.TaggedEnum({
  ClickedRemove: {},
  ClickedRetryCommand: { commandId: Schema.String },
  Failed: { error: PublishingUI.RemoveQueue.error },
  Succeeded: {},
});

const QueueCardRow = Html.component({
  message: QueueRowMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(PublishingUI.RemoveQueue.error),
    removing: Schema.Boolean,
  }),
  name: "QueueCardRow",
  props: Schema.Struct({
    locale: LocaleSchema,
    queueId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    card: {
      args: ({ props }) => ({ key: QueueId.make(props.queueId) }),
      query: PublishingUI.Timetable,
    },
  },
}).make({
  init: () => ({ failure: null, removing: false }),
  update: {
    ClickedRemove: ($) =>
      $.model.removing
        ? $.model
        : $.evolve({ failure: null, removing: true }).run(
            PublishingUI.RemoveQueue.make({
              input: { queueId: QueueId.make($.props.queueId) },
            }).pipe(
              Command.match({
                onFailure: (error) => QueueRowMsg.Failed({ error }),
                onSuccess: () => QueueRowMsg.Succeeded(),
              }),
            ),
          ),
    ClickedRetryCommand: ($, { commandId }) =>
      $.evolve({ failure: null, removing: true }).run(
        PublishingUI.RemoveQueue.make({
          commandId,
          input: { queueId: QueueId.make($.props.queueId) },
        }).pipe(
          Command.match({
            onFailure: (error) => QueueRowMsg.Failed({ error }),
            onSuccess: () => QueueRowMsg.Succeeded(),
          }),
        ),
      ),
    Failed: ($, { error }) => $.evolve({ failure: error, removing: false }),
    Succeeded: ($) => $.evolve({ failure: null, removing: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return Option.match(AsyncResult.value(h.queries.card), {
      onNone: () =>
        h.div.class("px-4 py-3 text-xs text-muted-foreground").children(h.props.queueId),
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => h.div.class("hidden"),
          onSome: (q) =>
            q._tag !== "Kept"
              ? h.div.class("hidden")
              : h.div.class("flex flex-col gap-2 px-4 py-3 text-sm").children(
                  model.failure !== null &&
                    commandFailureAlert(h, model.failure, {
                      locale: h.props.locale,
                      onRetry: (commandId) => QueueRowMsg.ClickedRetryCommand({ commandId }),
                      tr,
                      workspaceId: h.props.workspaceId,
                    }),
                  h.div.class("flex items-center justify-between gap-2").children(
                    h.div
                      .class("flex items-center gap-2")
                      .children(
                        h.span.class("font-medium text-foreground").children(q.name),
                        uiBadge(h, `${String(q.week.length)} slots · ${q.timeZone}`, "secondary"),
                      ),
                    uiButton(h, {
                      ariaLabel: "Remove queue",
                      disabled: model.removing,
                      onPress: QueueRowMsg.ClickedRemove(),
                      size: "xs",
                      variant: "ghost",
                    }).children(icon(h, Trash2, "size-3.5")),
                  ),
                ),
        }),
    });
  },
});

export const QueuesSettingsPage = Html.component({
  message: ShelfListMsg,
  model: Schema.Struct({}),
  name: "QueuesSettingsPage",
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
        { title: tr.t("WorkspaceShell.pages.queues") },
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
            const ids = Option.match(snap.state, { onNone: () => [], onSome: (s) => s.queue });

            return ids.length === 0
              ? uiEmptyState(h, { title: "No publishing queues" })
              : uiListFrame(
                  h,
                  ...ids.map((queueId) =>
                    QueueCardRow(h, {
                      key: `queue-${queueId}`,
                      props: { locale: h.props.locale, queueId, workspaceId: h.props.workspaceId },
                    }),
                  ),
                );
          },
        }),
      ),
    );
  },
});

const RecyclingRowMsg = UiSchema.TaggedEnum({
  ClickedStop: {},
  ClickedRetryCommand: { commandId: Schema.String },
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
        { title: tr.t("WorkspaceShell.pages.recycling") },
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
              ? uiEmptyState(h, { title: "No active recycling rules" })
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

const FollowUpRowMsg = UiSchema.TaggedEnum({
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedStop: {},
  Failed: { error: PublishingUI.StopFollowUpRule.error },
  Succeeded: {},
});

const FollowUpCardRow = Html.component({
  message: FollowUpRowMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(PublishingUI.StopFollowUpRule.error),
    stopping: Schema.Boolean,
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
  },
}).make({
  init: () => ({ failure: null, stopping: false }),
  update: {
    ClickedRetryCommand: ($, { commandId }) =>
      $.evolve({ failure: null, stopping: true }).run(
        PublishingUI.StopFollowUpRule.make({ commandId, input: { ruleId: $.props.ruleId } }).pipe(
          Command.match({
            onFailure: (error) => FollowUpRowMsg.Failed({ error }),
            onSuccess: () => FollowUpRowMsg.Succeeded(),
          }),
        ),
      ),
    ClickedStop: ($) =>
      $.model.stopping
        ? $.model
        : $.evolve({ failure: null, stopping: true }).run(
            PublishingUI.StopFollowUpRule.make({ input: { ruleId: $.props.ruleId } }).pipe(
              Command.match({
                onFailure: (error) => FollowUpRowMsg.Failed({ error }),
                onSuccess: () => FollowUpRowMsg.Succeeded(),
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
                      onRetry: (commandId) => FollowUpRowMsg.ClickedRetryCommand({ commandId }),
                      tr,
                      workspaceId: h.props.workspaceId,
                    }),
                  h.div.class("flex items-center justify-between gap-2").children(
                    h.div
                      .class("flex items-center gap-2")
                      .children(
                        h.span.class("font-mono text-xs text-foreground").children(h.props.ruleId),
                        uiBadge(h, rule.status._tag, "secondary"),
                      ),
                    uiButton(h, {
                      disabled: model.stopping,
                      onPress: FollowUpRowMsg.ClickedStop(),
                      size: "xs",
                      variant: "destructive",
                    }).children("Stop"),
                  ),
                ),
        }),
    });
  },
});

export const FollowUpsSettingsPage = Html.component({
  message: ShelfListMsg,
  model: Schema.Struct({}),
  name: "FollowUpsSettingsPage",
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
        { title: tr.t("WorkspaceShell.pages.followUps") },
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
              onSome: (s) => s.followUpRule,
            });

            return ids.length === 0
              ? uiEmptyState(h, { title: "No active follow-up rules" })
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
        { title: tr.t("WorkspaceShell.pages.commentRules") },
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
              ? uiEmptyState(h, { title: "No comment automations" })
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
        { title: tr.t("WorkspaceShell.pages.feeds") },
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
              ? uiEmptyState(h, { title: "No RSS / Atom feeds followed" })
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
