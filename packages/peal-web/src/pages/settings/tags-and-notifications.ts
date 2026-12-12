import { Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Pencil, Plus, Trash2 } from "lucide";
import { defaultEmail } from "peal-domain-notifications/Preferences/Email";
import { Colour, maxTagNameLength } from "peal-domain-publishing/Tag/CreateTag.command";
import { TagId } from "peal-domain-publishing/Tag/Tag.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { emptyTagsIllustration } from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import { uiSelect } from "peal-ui/effect/overlays";
import {
  labelClasses,
  uiButton,
  uiEmptyState,
  uiInput,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSettingsRow,
  uiSettingsTitle,
  uiSkeleton,
  uiSwitch,
  uiTag,
} from "peal-ui/effect/primitives";
import type { TagColour } from "peal-ui/effect/primitives";
import { NotificationsUI, PublishingUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { savedItemFailureAlert } from "#pages/settings/publishing.ts";
import { emptyTagDraft, tagDetailsOf } from "#tags/post-tags.ts";
import { LocaleSchema, decodeColour } from "./shared.ts";

const retryShelfCmd = Command.make(
  "Settings/RetryShelf",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => PublishingUI.Shelf.invalidate({ key: WorkspaceId.make(workspaceId) }),
);

const TagRowError = Schema.Union([PublishingUI.ChangeTag.error, PublishingUI.RemoveTag.error]);

const TagRowMsg = UiSchema.TaggedEnum({
  ChangedColour: { colour: Colour },
  ChangedName: { value: Schema.String },
  ClickedCancelEdit: {},
  ClickedDelete: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedStartEdit: { colour: Colour, name: Schema.String },
  ClosedColour: {},
  Done: { toastKey: Schema.String },
  Failed: { failure: TagRowError },
  OpenedColour: {},
  SubmittedEdit: {},
});

const validTagColour = (value: string): TagColour => {
  switch (value) {
    case "red":
    case "orange":
    case "amber":
    case "green":
    case "teal":
    case "blue":
    case "purple":
    case "pink":
      return value;
    default:
      return "gray";
  }
};

const TagCardRow = Html.component({
  message: TagRowMsg,
  model: Schema.Struct({
    colourOpen: Schema.Boolean,
    editColour: Colour,
    editing: Schema.Boolean,
    editName: Schema.String,
    failure: Schema.NullOr(TagRowError),
    lastAction: Schema.NullOr(Schema.Literals(["change", "remove"])),
    submitting: Schema.Boolean,
  }),
  name: "TagCardRow",
  props: Schema.Struct({
    locale: LocaleSchema,
    tagId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    card: {
      args: ({ props }) => ({ key: TagId.make(props.tagId) }),
      query: PublishingUI.TagCard,
    },
  },
  restore: (model) => ({ ...model, colourOpen: false, submitting: false }),
}).make({
  init: () => ({
    colourOpen: false,
    editColour: emptyTagDraft.colour,
    editing: false,
    editName: emptyTagDraft.name,
    failure: null,
    lastAction: null,
    submitting: false,
  }),
  update: {
    ChangedColour: ($, { colour }) =>
      $.evolve({ colourOpen: false, editColour: colour, failure: null }),
    ChangedName: ($, { value }) => $.evolve({ editName: value, failure: null }),
    ClickedCancelEdit: ($) => $.evolve({ colourOpen: false, editing: false, failure: null }),
    ClickedDelete: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ failure: null, lastAction: "remove" as const, submitting: true }).run(
            PublishingUI.RemoveTag.make({
              input: { tagId: TagId.make($.props.tagId) },
            }).pipe(
              Command.match({
                onFailure: (failure) => TagRowMsg.Failed({ failure }),
                onSuccess: () => TagRowMsg.Done({ toastKey: "Tags.deleted" }),
              }),
            ),
          ),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.submitting || $.model.lastAction === null) {
        return $.model;
      }

      if ($.model.lastAction === "remove") {
        return $.evolve({ failure: null, submitting: true }).run(
          PublishingUI.RemoveTag.make({
            commandId,
            input: { tagId: TagId.make($.props.tagId) },
          }).pipe(
            Command.match({
              onFailure: (failure) => TagRowMsg.Failed({ failure }),
              onSuccess: () => TagRowMsg.Done({ toastKey: "Tags.deleted" }),
            }),
          ),
        );
      }

      const details = tagDetailsOf({ colour: $.model.editColour, name: $.model.editName });

      if (Option.isNone(details)) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        PublishingUI.ChangeTag.make({
          commandId,
          input: {
            colour: details.value.colour,
            name: details.value.name,
            tagId: TagId.make($.props.tagId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => TagRowMsg.Failed({ failure }),
            onSuccess: () => TagRowMsg.Done({ toastKey: "Tags.saved" }),
          }),
        ),
      );
    },
    ClickedStartEdit: ($, { colour, name }) =>
      $.evolve({
        colourOpen: false,
        editColour: colour,
        editing: true,
        editName: name,
        failure: null,
      }),
    ClosedColour: ($) => $.evolve({ colourOpen: false }),
    Done: ($, { toastKey }) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        colourOpen: false,
        editing: false,
        failure: null,
        lastAction: null,
        submitting: false,
      }).run(
        ShowToastCommand.make({
          id: `tag-row-${$.props.tagId}`,
          title: tr.t(toastKey),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    Failed: ($, { failure }) => $.evolve({ failure, submitting: false }),
    OpenedColour: ($) => $.evolve({ colourOpen: true }),
    SubmittedEdit: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const details = tagDetailsOf({ colour: $.model.editColour, name: $.model.editName });

      if (Option.isNone(details)) {
        return $.model;
      }

      return $.evolve({ failure: null, lastAction: "change" as const, submitting: true }).run(
        PublishingUI.ChangeTag.make({
          input: {
            colour: details.value.colour,
            name: details.value.name,
            tagId: TagId.make($.props.tagId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => TagRowMsg.Failed({ failure }),
            onSuccess: () => TagRowMsg.Done({ toastKey: "Tags.saved" }),
          }),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const kept = Option.flatMap(AsyncResult.value(h.queries.card), (snapshot) =>
      Option.filter(snapshot.state, (s) => s._tag === "Kept"),
    );

    if (Option.isNone(kept)) {
      return h.div.class("hidden");
    }

    const name = kept.value.name;
    const colour = kept.value.colour;
    const colourOptions = Colour.literals.map((c) => ({
      label: tr.t("Tags.colourName", { colour: c }),
      value: c,
    }));

    return h.div.class("flex min-h-15 flex-col gap-2 px-4 py-3 text-ui").children(
      model.failure !== null &&
        savedItemFailureAlert(h, model.failure, {
          kind: "tag",
          locale: h.props.locale,
          onRetry: (commandId) => TagRowMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      model.editing
        ? h.form
            .on("submit", () => TagRowMsg.SubmittedEdit(), { preventDefault: true })
            .class("flex flex-wrap items-center gap-2")
            .children(
              uiInput(h, {
                className: "min-w-36 flex-1",
                onUpdate: (value) => TagRowMsg.ChangedName({ value }),
                required: true,
                type: "text",
                value: model.editName,
              }),
              h.div.class("w-32 shrink-0").children(
                uiSelect(h, {
                  ariaLabel: tr.t("Tags.colour"),
                  items: colourOptions,
                  key: `tag-edit-colour-${h.props.tagId}`,
                  onChange: (value) =>
                    TagRowMsg.ChangedColour({
                      colour: Option.getOrElse(decodeColour(value), () => model.editColour),
                    }),
                  onClose: () => TagRowMsg.ClosedColour(),
                  onOpen: () => TagRowMsg.OpenedColour(),
                  open: model.colourOpen,
                  size: "sm",
                  value: model.editColour,
                }),
              ),
              uiButton(h, {
                disabled:
                  model.submitting ||
                  Option.isNone(tagDetailsOf({ colour: model.editColour, name: model.editName })),
                size: "xs",
                type: "submit",
                variant: "brand",
              }).children(tr.t("Tags.save")),
              uiButton(h, {
                disabled: model.submitting,
                onPress: TagRowMsg.ClickedCancelEdit(),
                size: "xs",
                variant: "ghost",
              }).children(tr.t("TwoStep.cancel")),
            )
        : h.div.class("flex items-center justify-between gap-3").children(
            uiTag(h, { colour: validTagColour(colour), label: name }),
            h.div.class("flex items-center gap-1.5").children(
              uiButton(h, {
                ariaLabel: tr.t("Tags.edit"),
                disabled: model.submitting,
                onPress: TagRowMsg.ClickedStartEdit({ colour, name }),
                size: "icon-sm",
                variant: "ghost",
              }).children(icon(h, Pencil, "size-3.5")),
              uiButton(h, {
                ariaLabel: tr.t("Tags.deleteTitle", { name }),
                disabled: model.submitting,
                onPress: TagRowMsg.ClickedDelete(),
                size: "icon-sm",
                variant: "ghost",
              }).children(icon(h, Trash2, "size-3.5")),
            ),
          ),
    );
  },
});

const TagsSettingsMsg = UiSchema.TaggedEnum({
  AllocatedTagId: { tagId: Schema.String },
  ChangedColour: { colour: Colour },
  ChangedName: { value: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  ClosedColour: {},
  Created: {},
  CreateFailed: { failure: PublishingUI.CreateTag.error },
  OpenedColour: {},
  SubmittedCreate: {},
});

export const TagsSettingsPage = Html.component({
  message: TagsSettingsMsg,
  model: Schema.Struct({
    colour: Colour,
    colourOpen: Schema.Boolean,
    failure: Schema.NullOr(PublishingUI.CreateTag.error),
    name: Schema.String,
    pendingTagId: Schema.NullOr(Schema.String),
    submitting: Schema.Boolean,
  }),
  name: "TagsSettingsPage",
  props: Schema.Struct({
    locale: LocaleSchema,
    workspaceId: Schema.String,
  }),
  queries: {
    shelf: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: PublishingUI.Shelf,
    },
  },
  restore: (model) => ({ ...model, colourOpen: false, submitting: false }),
}).make({
  init: () => ({
    colour: emptyTagDraft.colour,
    colourOpen: false,
    failure: null,
    name: emptyTagDraft.name,
    pendingTagId: null,
    submitting: false,
  }),
  update: {
    AllocatedTagId: ($, { tagId }) => {
      const details = tagDetailsOf({ colour: $.model.colour, name: $.model.name });

      if (Option.isNone(details)) {
        return $.evolve({ pendingTagId: null, submitting: false });
      }

      return $.evolve({ pendingTagId: tagId, submitting: true }).run(
        PublishingUI.CreateTag.make({
          input: {
            colour: details.value.colour,
            name: details.value.name,
            tagId: TagId.make(tagId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => TagsSettingsMsg.CreateFailed({ failure }),
            onSuccess: () => TagsSettingsMsg.Created(),
          }),
        ),
      );
    },
    ChangedColour: ($, { colour }) => $.evolve({ colour, colourOpen: false, failure: null }),
    ChangedName: ($, { value }) => $.evolve({ failure: null, name: value }),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.submitting || $.model.pendingTagId === null) {
        return $.model;
      }

      const details = tagDetailsOf({ colour: $.model.colour, name: $.model.name });

      if (Option.isNone(details)) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        PublishingUI.CreateTag.make({
          commandId,
          input: {
            colour: details.value.colour,
            name: details.value.name,
            tagId: TagId.make($.model.pendingTagId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => TagsSettingsMsg.CreateFailed({ failure }),
            onSuccess: () => TagsSettingsMsg.Created(),
          }),
        ),
      );
    },
    ClickedRetryRead: ($) =>
      $.run(retryShelfCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
    ClosedColour: ($) => $.evolve({ colourOpen: false }),
    Created: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        colour: emptyTagDraft.colour,
        colourOpen: false,
        failure: null,
        name: emptyTagDraft.name,
        pendingTagId: null,
        submitting: false,
      }).run(
        ShowToastCommand.make({
          id: "tag-created",
          title: tr.t("Tags.created"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    CreateFailed: ($, { failure }) => $.evolve({ failure, submitting: false }),
    OpenedColour: ($) => $.evolve({ colourOpen: true }),
    SubmittedCreate: ($) => {
      if (
        $.model.submitting ||
        Option.isNone(tagDetailsOf({ colour: $.model.colour, name: $.model.name }))
      ) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        AllocateIdCommand.make({ prefix: "tag" }).pipe(
          Command.map((tagId) => TagsSettingsMsg.AllocatedTagId({ tagId })),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const failure = readFailureOf(h.queries.shelf);
    const canSubmit = Option.isSome(tagDetailsOf({ colour: model.colour, name: model.name }));
    const colourOptions = Colour.literals.map((c) => ({
      label: tr.t("Tags.colourName", { colour: c }),
      value: c,
    }));

    return uiSettingsPage(
      h,
      model.failure !== null &&
        savedItemFailureAlert(h, model.failure, {
          kind: "tag",
          locale: h.props.locale,
          onRetry: (commandId) => TagsSettingsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsTitle(h, { title: tr.t("WorkspaceShell.pages.tags") }),
      uiSettingsGroup(
        h,
        {
          description: `${tr.t("Tags.description")} ${tr.t("Tags.nameHint", { max: maxTagNameLength })}`,
          title: tr.t("Tags.createTitle"),
        },
        uiSettingsCard(
          h,
          uiSettingsCardBody(
            h,
            h.form
              .on("submit", () => TagsSettingsMsg.SubmittedCreate(), { preventDefault: true })
              .class("flex flex-wrap items-end gap-2.5")
              .children(
                h.div.class("flex min-w-44 flex-1 flex-col gap-1").children(
                  h.label.attr("for", "tag-name").class(labelClasses).children(tr.t("Tags.name")),
                  uiInput(h, {
                    id: "tag-name",
                    onUpdate: (value) => TagsSettingsMsg.ChangedName({ value }),
                    required: true,
                    type: "text",
                    value: model.name,
                  }),
                ),
                h.div.class("flex w-32 flex-col gap-1").children(
                  h.label
                    .attr("for", "tag-colour")
                    .class(labelClasses)
                    .children(tr.t("Tags.colour")),
                  uiSelect(h, {
                    ariaLabel: tr.t("Tags.colour"),
                    id: "tag-colour",
                    items: colourOptions,
                    key: "tag-create-colour",
                    onChange: (value) =>
                      TagsSettingsMsg.ChangedColour({
                        colour: Option.getOrElse(decodeColour(value), () => emptyTagDraft.colour),
                      }),
                    onClose: () => TagsSettingsMsg.ClosedColour(),
                    onOpen: () => TagsSettingsMsg.OpenedColour(),
                    open: model.colourOpen,
                    size: "sm",
                    value: model.colour,
                  }),
                ),
                uiButton(h, {
                  disabled: model.submitting || !canSubmit,
                  type: "submit",
                  variant: "brand",
                }).children(
                  icon(h, Plus, "size-3.5"),
                  model.submitting ? tr.t("Tags.creating") : tr.t("Tags.create"),
                ),
              ),
          ),
        ),
      ),
      uiSettingsGroup(
        h,
        { title: tr.t("Tags.listTitle") },
        Option.match(AsyncResult.value(h.queries.shelf), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.shelf)
              ? readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: TagsSettingsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-20 w-full"),
          onSome: (snapshot) => {
            const tagIds = Option.match(snapshot.state, {
              onNone: () => [],
              onSome: (s) => s.tag,
            });

            return h.div.class("flex flex-col gap-3").children(
              AsyncResult.isFailure(h.queries.shelf) &&
                readFailureAlert(h, failure, {
                  fallbackKey: "Auth.errors.UNKNOWN",
                  locale: h.props.locale,
                  onRetry: TagsSettingsMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              tagIds.length === 0
                ? uiEmptyState(h, {
                    headingLevel: 4,
                    illustration: emptyTagsIllustration(h),
                    title: tr.t("Tags.empty"),
                  })
                : uiSettingsCard(
                    h,
                    ...tagIds.map((tagId) =>
                      TagCardRow(h, {
                        key: tagId,
                        props: {
                          locale: h.props.locale,
                          tagId,
                          workspaceId: h.props.workspaceId,
                        },
                      }),
                    ),
                  ),
            );
          },
        }),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// Notification Preferences (/settings/notifications)
// ---------------------------------------------------------------------------

const retryChoicesCmd = Command.make(
  "Settings/RetryChoices",
  { args: Schema.Struct({ userId: Schema.String }) },
  ({ userId }) => NotificationsUI.Choices.invalidate({ key: UserId.make(userId) }),
);

const NotificationSettingsMsg = UiSchema.TaggedEnum({
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  Failed: { failure: NotificationsUI.ChoosePreferences.error },
  Saved: {},
  ToggledDigest: { enabled: Schema.Boolean },
});

export const NotificationSettingsPage = Html.component({
  message: NotificationSettingsMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(NotificationsUI.ChoosePreferences.error),
    pendingDigest: Schema.NullOr(Schema.Boolean),
    saving: Schema.Boolean,
  }),
  name: "NotificationSettingsPage",
  props: Schema.Struct({
    locale: LocaleSchema,
    userId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    choices: {
      args: ({ props }) => ({ key: UserId.make(props.userId) }),
      query: NotificationsUI.Choices,
    },
  },
}).make({
  init: () => ({ failure: null, pendingDigest: null, saving: false }),
  update: {
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.saving || $.model.pendingDigest === null) {
        return $.model;
      }

      const enabled = $.model.pendingDigest;

      return $.evolve({ failure: null, saving: true }).run(
        NotificationsUI.ChoosePreferences.make({
          commandId,
          input: {
            email: { weeklyDigest: enabled },
            userId: UserId.make($.props.userId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => NotificationSettingsMsg.Failed({ failure }),
            onSuccess: () => NotificationSettingsMsg.Saved(),
          }),
        ),
      );
    },
    ClickedRetryRead: ($) =>
      $.run(retryChoicesCmd.make({ userId: $.props.userId }).pipe(Command.asNoop)),
    Failed: ($, { failure }) => $.evolve({ failure, saving: false }),
    Saved: ($) => $.evolve({ failure: null, pendingDigest: null, saving: false }),
    ToggledDigest: ($, { enabled }) =>
      $.model.saving
        ? $.model
        : $.evolve({ failure: null, pendingDigest: enabled, saving: true }).run(
            NotificationsUI.ChoosePreferences.make({
              input: {
                email: { weeklyDigest: enabled },
                userId: UserId.make($.props.userId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => NotificationSettingsMsg.Failed({ failure }),
                onSuccess: () => NotificationSettingsMsg.Saved(),
              }),
            ),
          ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const readFailure = readFailureOf(h.queries.choices);

    const digestEnabled = Option.match(AsyncResult.value(h.queries.choices), {
      onNone: () => model.pendingDigest ?? defaultEmail.weeklyDigest,
      onSome: (snapshot) =>
        Option.match(snapshot.state, {
          onNone: () => defaultEmail.weeklyDigest,
          onSome: (choice) => choice.email.weeklyDigest,
        }),
    });

    return uiSettingsPage(
      h,
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => NotificationSettingsMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      AsyncResult.isFailure(h.queries.choices) &&
        readFailureAlert(h, readFailure, {
          fallbackKey: "Auth.errors.UNKNOWN",
          locale: h.props.locale,
          onRetry: NotificationSettingsMsg.ClickedRetryRead(),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      uiSettingsGroup(
        h,
        { heading: "page", title: tr.t("WorkspaceShell.pages.notificationSettings") },
        uiSettingsCard(
          h,
          uiSettingsRow(
            h,
            { label: tr.t("Notices.preferences.weeklyDigest") },
            uiSwitch(h, {
              checked: digestEnabled,
              disabled: model.saving,
              onToggle: (enabled) => NotificationSettingsMsg.ToggledDigest({ enabled }),
            }),
          ),
        ),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// Account Preferences (Language switcher) & Account Profile / Security (2FA + Sessions)
// ---------------------------------------------------------------------------
