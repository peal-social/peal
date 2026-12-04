import { Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { CheckCheck, Film, Plus, Trash2 } from "lucide";
import { freeAccountsOf, rateCard } from "peal-contract/rate-card";
import { Aspect } from "peal-domain-assistant/Generation/Brief";
import { GenerationId } from "peal-domain-assistant/Generation/Generation.id";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { icon } from "peal-ui/effect/icon";
import {
  inputClasses,
  labelClasses,
  selectClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiEmptyState,
  uiListFrame,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { AssistantUI, BillingUI, MediaUI, NotificationsUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { clearDraft, readDraft, writeDraft } from "#studio/draft.ts";
import { emptyEdit, mediaRefOf, renderedOf, textClipOf } from "#studio/edit-document.ts";
import { figureClipOf } from "#studio/figures.ts";

// ---------------------------------------------------------------------------
// Billing Page (/billing)
// ---------------------------------------------------------------------------

const BillingMsg = UiSchema.TaggedEnum({
  ClickedRetry: {},
});

const retryBillingCmd = Command.make("Billing/Retry", {}, () =>
  BillingUI.Prices.invalidate({ input: {} }),
);

export const BillingPage = Html.component({
  message: BillingMsg,
  model: Schema.Struct({}),
  name: "BillingPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    prices: {
      args: () => ({ input: {} }),
      query: BillingUI.Prices,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRetry: ($) => $.run(retryBillingCmd.make().pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const failure = readFailureOf(h.queries.prices);

    return h.div.class("mx-auto flex max-w-3xl flex-col gap-6 p-6").children(
      Option.match(AsyncResult.value(h.queries.prices), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.prices)
            ? readFailureAlert(h, failure, {
                fallbackKey: "Billing.loadFailed",
                locale: h.props.locale,
                onRetry: BillingMsg.ClickedRetry(),
                tr,
                workspaceId: h.props.workspaceId,
              })
            : uiSkeleton(h, "h-32 w-full"),
        onSome: (value) =>
          h.div.class("flex flex-col gap-4").children(
            AsyncResult.isFailure(h.queries.prices) &&
              readFailureAlert(h, failure, {
                fallbackKey: "Billing.loadFailed",
                locale: h.props.locale,
                onRetry: BillingMsg.ClickedRetry(),
                tr,
                workspaceId: h.props.workspaceId,
              }),
            uiCard(h).children(
              h.h2
                .class("text-base font-semibold text-foreground")
                .children(
                  value._tag === "Metered" ? tr.t("Billing.title") : tr.t("Billing.off.title"),
                ),
              h.p.class("text-sm text-muted-foreground").children(
                value._tag === "Metered"
                  ? tr.t("Billing.payment.description", {
                      ceiling: rateCard.unverifiedCeiling,
                      free: freeAccountsOf(),
                    })
                  : tr.t("Billing.off.description"),
              ),
            ),
          ),
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Notifications Page (/notifications)
// ---------------------------------------------------------------------------

const NotificationsMsg = UiSchema.TaggedEnum({
  ClickedLoadMore: {},
  ClickedMarkAllRead: {},
  ClickedRetryMarkAll: { commandId: Schema.String },
  ClickedRetryRead: {},
  Done: {},
  Failed: { failure: NotificationsUI.MarkAllRead.error },
});

const retryNotificationsCmd = Command.make(
  "Notifications/Retry",
  { args: Schema.Struct({ userId: Schema.String }) },
  ({ userId }) => NotificationsUI.List.invalidate({ input: { userId: UserId.make(userId) } }),
);

export const NotificationsPage = Html.component({
  message: NotificationsMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(NotificationsUI.MarkAllRead.error),
    marking: Schema.Boolean,
  }),
  name: "NotificationsPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    userId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    list: {
      args: ({ props }) => ({ input: { userId: UserId.make(props.userId) } }),
      query: NotificationsUI.List,
    },
  },
}).make({
  init: () => ({ failure: null, marking: false }),
  update: {
    ClickedLoadMore: ($) => $.loadMore("list"),
    ClickedMarkAllRead: ($) =>
      $.model.marking
        ? $.model
        : $.evolve({ failure: null, marking: true }).run(
            NotificationsUI.MarkAllRead.make({
              input: { userId: UserId.make($.props.userId) },
            }).pipe(
              Command.match({
                onFailure: (failure) => NotificationsMsg.Failed({ failure }),
                onSuccess: () => NotificationsMsg.Done(),
              }),
            ),
          ),
    ClickedRetryMarkAll: ($, { commandId }) =>
      $.model.marking
        ? $.model
        : $.evolve({ failure: null, marking: true }).run(
            NotificationsUI.MarkAllRead.make({
              commandId,
              input: { userId: UserId.make($.props.userId) },
            }).pipe(
              Command.match({
                onFailure: (failure) => NotificationsMsg.Failed({ failure }),
                onSuccess: () => NotificationsMsg.Done(),
              }),
            ),
          ),
    ClickedRetryRead: ($) =>
      $.run(retryNotificationsCmd.make({ userId: $.props.userId }).pipe(Command.asNoop)),
    Done: ($) => $.evolve({ failure: null, marking: false }),
    Failed: ($, { failure }) => $.evolve({ failure, marking: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const readFailure = readFailureOf(h.queries.list);

    return h.div.class("mx-auto flex max-w-3xl flex-col gap-4 p-6").children(
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => NotificationsMsg.ClickedRetryMarkAll({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      h.div.class("flex justify-end").children(
        uiButton(h, {
          disabled: model.marking,
          onPress: NotificationsMsg.ClickedMarkAllRead(),
          size: "sm",
          variant: "outline",
        }).children(icon(h, CheckCheck, "size-3.5"), tr.t("Notices.page.markAllRead")),
      ),
      Option.match(AsyncResult.value(h.queries.list), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.list)
            ? readFailureAlert(h, readFailure, {
                fallbackKey: "Notices.page.loadFailed",
                locale: h.props.locale,
                onRetry: NotificationsMsg.ClickedRetryRead(),
                tr,
                workspaceId: h.props.workspaceId,
              })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: (page) =>
          h.div.class("flex flex-col gap-4").children(
            AsyncResult.isFailure(h.queries.list) &&
              readFailureAlert(h, readFailure, {
                fallbackKey: "Notices.page.loadFailed",
                locale: h.props.locale,
                onRetry: NotificationsMsg.ClickedRetryRead(),
                tr,
                workspaceId: h.props.workspaceId,
              }),
            page.items.length === 0
              ? uiEmptyState(h, { title: tr.t("Notices.page.empty") })
              : uiListFrame(
                  h,
                  ...page.items.map((n) =>
                    h.div
                      .key(n.noticeId)
                      .class("flex items-center justify-between gap-3 px-4 py-3 text-sm")
                      .children(
                        h.div
                          .class("min-w-0 flex-1")
                          .children(
                            h.p.class("font-medium text-foreground").children(n.kind._tag),
                            h.p.class("text-xs text-muted-foreground").children(String(n.issuedAt)),
                          ),
                        !n.read && uiBadge(h, tr.t("Notices.page.unread"), "default"),
                      ),
                  ),
                ),
            page.more._tag === "Available" &&
              h.div.class("flex justify-center").children(
                uiButton(h, {
                  disabled: h.queries.list.waiting,
                  onPress: NotificationsMsg.ClickedLoadMore(),
                  size: "sm",
                  variant: "outline",
                }).children(tr.t("InboxList.showMore")),
              ),
          ),
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Video Studio Editor Page (/editor)
// ---------------------------------------------------------------------------

const StudioClipItemSchema = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["media", "title", "circle", "rectangle"]),
  label: Schema.String,
  lengthSeconds: Schema.Int,
  mediaId: Schema.NullOr(Schema.String),
});

type StudioClipItem = typeof StudioClipItemSchema.Type;

const buildStudioEdit = (clips: readonly StudioClipItem[]) => {
  let cursor = 0;
  const built = clips.map((item) => {
    const start = cursor;

    cursor += item.lengthSeconds;

    if (item.kind === "title") {
      return textClipOf(item.label, start);
    }

    if (item.kind === "circle" || item.kind === "rectangle") {
      return figureClipOf(item.kind, start);
    }

    return {
      asset: {
        src: mediaRefOf(item.mediaId ?? ""),
        type: "image" as const,
      },
      length: item.lengthSeconds,
      start,
    };
  });

  return renderedOf(emptyEdit(built));
};

const StudioMsg = UiSchema.TaggedEnum({
  AddedClip: { item: StudioClipItemSchema },
  AllocatedGenerationId: { generationId: Schema.String },
  ChangedAspect: { aspect: Aspect },
  ChangedTitleText: { value: Schema.String },
  ClickedAddFigure: { kind: Schema.Literals(["circle", "rectangle"]) },
  ClickedAddMedia: { label: Schema.String, mediaId: Schema.String },
  ClickedAddTitle: {},
  ClickedClearDraft: {},
  ClickedLoadMoreMedia: {},
  ClickedRemoveClip: { id: Schema.String },
  ClickedRender: {},
  ClickedRetryMedia: {},
  ClickedRetryRender: { commandId: Schema.String },
  LoadedDraft: { restored: Schema.Boolean },
  RenderFailed: { error: AssistantUI.RequestGeneration.error },
  RenderStarted: { generationId: Schema.String },
});

const retryStudioMediaCmd = Command.make("Studio/RetryMedia", {}, () =>
  MediaUI.List.invalidate({ input: {} }),
);

const loadStudioDraftCmd = Command.make(
  "Studio/LoadDraft",
  { args: Schema.Struct({ userId: Schema.String, workspaceId: Schema.String }) },
  ({ userId, workspaceId }) =>
    Effect.sync(() =>
      StudioMsg.LoadedDraft({
        restored: Option.isSome(readDraft({ userId, workspaceId })),
      }),
    ),
);

const saveStudioDraftCmd = Command.make(
  "Studio/SaveDraft",
  {
    args: Schema.Struct({
      clips: Schema.Array(StudioClipItemSchema),
      userId: Schema.String,
      workspaceId: Schema.String,
    }),
  },
  ({ clips, userId, workspaceId }) =>
    Effect.sync(() => {
      if (clips.length === 0) {
        clearDraft({ userId, workspaceId });
      } else {
        writeDraft({ userId, workspaceId }, buildStudioEdit(clips));
      }
    }),
);

const StudioGenerationProgress = Html.component({
  message: UiSchema.TaggedEnum({}),
  model: Schema.Struct({}),
  name: "StudioGenerationProgress",
  props: Schema.Struct({
    generationId: GenerationId,
    locale: Schema.Literals(["en", "fr"]),
  }),
  queries: {
    progress: {
      args: ({ props }) => ({ key: props.generationId }),
      query: AssistantUI.Progress,
    },
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) =>
    Option.match(AsyncResult.value(h.queries.progress), {
      onNone: () => uiSkeleton(h, "h-12 w-full"),
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => uiBadge(h, "Queued", "secondary"),
          onSome: (state) =>
            uiAlert(h, {
              description: `Generation ${h.props.generationId}: ${state.status}`,
              title: "Render status",
            }),
        }),
    }),
});

export const StudioEditorPage = Html.component({
  message: StudioMsg,
  model: Schema.Struct({
    activeGenerationId: Schema.NullOr(GenerationId),
    aspect: Aspect,
    clips: Schema.Array(StudioClipItemSchema),
    failure: Schema.NullOr(AssistantUI.RequestGeneration.error),
    nextClipSeq: Schema.Int,
    pendingGenerationId: Schema.NullOr(Schema.String),
    rendering: Schema.Boolean,
    restoredDraft: Schema.Boolean,
    titleText: Schema.String,
  }),
  name: "StudioEditorPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    userId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    media: {
      args: () => ({ input: {} }),
      query: MediaUI.List,
    },
  },
}).make({
  init: ($) =>
    $.set({
      activeGenerationId: null,
      aspect: "16:9",
      clips: [],
      failure: null,
      nextClipSeq: 1,
      pendingGenerationId: null,
      rendering: false,
      restoredDraft: false,
      titleText: "",
    }).run(loadStudioDraftCmd.make({ userId: $.props.userId, workspaceId: $.props.workspaceId })),
  update: {
    AddedClip: ($, { item }) => {
      const clips = [...$.model.clips, item];

      return $.evolve({ clips, nextClipSeq: $.model.nextClipSeq + 1, titleText: "" }).run(
        saveStudioDraftCmd
          .make({ clips, userId: $.props.userId, workspaceId: $.props.workspaceId })
          .pipe(Command.asNoop),
      );
    },
    AllocatedGenerationId: ($, { generationId }) => {
      const edit = buildStudioEdit($.model.clips);
      const assetIds = $.model.clips.flatMap((c) =>
        c.mediaId === null ? [] : [MediaAssetId.make(c.mediaId)],
      );

      return $.evolve({ pendingGenerationId: generationId, rendering: true }).run(
        AssistantUI.RequestGeneration.make({
          input: {
            brief: {
              _tag: "Slideshow",
              aspect: $.model.aspect,
              plan: { _tag: "Edit", assetIds, edit },
            },
            generationId: GenerationId.make(generationId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => StudioMsg.RenderFailed({ error }),
            onSuccess: () => StudioMsg.RenderStarted({ generationId }),
          }),
        ),
      );
    },
    ChangedAspect: ($, { aspect }) => $.evolve({ aspect }),
    ChangedTitleText: ($, { value }) => $.evolve({ titleText: value }),
    ClickedAddFigure: ($, { kind }) => {
      const item: StudioClipItem = {
        id: `clip_${String($.model.nextClipSeq)}`,
        kind,
        label: kind === "circle" ? "Circle shape" : "Rectangle shape",
        lengthSeconds: 4,
        mediaId: null,
      };
      const clips = [...$.model.clips, item];

      return $.evolve({ clips, nextClipSeq: $.model.nextClipSeq + 1 }).run(
        saveStudioDraftCmd
          .make({ clips, userId: $.props.userId, workspaceId: $.props.workspaceId })
          .pipe(Command.asNoop),
      );
    },
    ClickedAddMedia: ($, { label, mediaId }) => {
      const item: StudioClipItem = {
        id: `clip_${String($.model.nextClipSeq)}`,
        kind: "media",
        label,
        lengthSeconds: 4,
        mediaId,
      };
      const clips = [...$.model.clips, item];

      return $.evolve({ clips, nextClipSeq: $.model.nextClipSeq + 1 }).run(
        saveStudioDraftCmd
          .make({ clips, userId: $.props.userId, workspaceId: $.props.workspaceId })
          .pipe(Command.asNoop),
      );
    },
    ClickedAddTitle: ($) => {
      const text = $.model.titleText.trim();

      if (text === "") {
        return $.model;
      }

      const item: StudioClipItem = {
        id: `clip_${String($.model.nextClipSeq)}`,
        kind: "title",
        label: text,
        lengthSeconds: 3,
        mediaId: null,
      };
      const clips = [...$.model.clips, item];

      return $.evolve({ clips, nextClipSeq: $.model.nextClipSeq + 1, titleText: "" }).run(
        saveStudioDraftCmd
          .make({ clips, userId: $.props.userId, workspaceId: $.props.workspaceId })
          .pipe(Command.asNoop),
      );
    },
    ClickedClearDraft: ($) =>
      $.evolve({ clips: [], restoredDraft: false }).run(
        saveStudioDraftCmd
          .make({ clips: [], userId: $.props.userId, workspaceId: $.props.workspaceId })
          .pipe(Command.asNoop),
      ),
    ClickedLoadMoreMedia: ($) => $.loadMore("media"),
    ClickedRemoveClip: ($, { id }) => {
      const clips = $.model.clips.filter((c) => c.id !== id);

      return $.evolve({ clips }).run(
        saveStudioDraftCmd
          .make({ clips, userId: $.props.userId, workspaceId: $.props.workspaceId })
          .pipe(Command.asNoop),
      );
    },
    ClickedRender: ($) => {
      if ($.model.rendering || $.model.clips.length === 0) {
        return $.model;
      }

      return $.evolve({ failure: null, rendering: true }).run(
        AllocateIdCommand.make({ prefix: "gen_" }).pipe(
          Command.map((generationId) => StudioMsg.AllocatedGenerationId({ generationId })),
        ),
      );
    },
    ClickedRetryMedia: ($) => $.run(retryStudioMediaCmd.make().pipe(Command.asNoop)),
    ClickedRetryRender: ($, { commandId }) => {
      if ($.model.pendingGenerationId === null) {
        return $.model;
      }

      const edit = buildStudioEdit($.model.clips);
      const assetIds = $.model.clips.flatMap((c) =>
        c.mediaId === null ? [] : [MediaAssetId.make(c.mediaId)],
      );

      return $.evolve({ failure: null, rendering: true }).run(
        AssistantUI.RequestGeneration.make({
          commandId,
          input: {
            brief: {
              _tag: "Slideshow",
              aspect: $.model.aspect,
              plan: { _tag: "Edit", assetIds, edit },
            },
            generationId: GenerationId.make($.model.pendingGenerationId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => StudioMsg.RenderFailed({ error }),
            onSuccess: () =>
              StudioMsg.RenderStarted({ generationId: $.model.pendingGenerationId ?? "" }),
          }),
        ),
      );
    },
    LoadedDraft: ($, { restored }) => $.evolve({ restoredDraft: restored }),
    RenderFailed: ($, { error }) => $.evolve({ failure: error, rendering: false }),
    RenderStarted: ($, { generationId }) =>
      $.evolve({
        activeGenerationId: GenerationId.make(generationId),
        failure: null,
        pendingGenerationId: null,
        rendering: false,
      }).run(
        ShowToastCommand.make({
          id: "studio-render-started",
          title: "Video render queued.",
          type: "success",
        }).pipe(Command.asNoop),
      ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("mx-auto flex max-w-5xl flex-col gap-4 p-6").children(
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => StudioMsg.ClickedRetryRender({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      model.activeGenerationId !== null &&
        StudioGenerationProgress(h, {
          key: `studio-progress-${model.activeGenerationId}`,
          props: { generationId: model.activeGenerationId, locale: h.props.locale },
        }),
      h.div.class("grid grid-cols-1 gap-4 lg:grid-cols-3").children(
        uiCard(h, "lg:col-span-2").children(
          h.div.class("flex flex-wrap items-center justify-between gap-2").children(
            h.div
              .class("flex items-center gap-2")
              .children(
                icon(h, Film, "size-4 text-brand"),
                h.h2
                  .class("text-sm font-medium text-foreground")
                  .children(tr.t("WorkspaceShell.pages.editor")),
              ),
            h.div.class("flex items-center gap-2").children(
              h.select
                .attr("aria-label", "Aspect ratio")
                .class(Html.classNames(selectClasses, "w-24"))
                .value(model.aspect)
                .on("change", ({ value }) =>
                  StudioMsg.ChangedAspect({
                    aspect: value === "9:16" ? "9:16" : value === "1:1" ? "1:1" : "16:9",
                  }),
                )
                .children(
                  h.option.attr("value", "16:9").children("16:9"),
                  h.option.attr("value", "9:16").children("9:16"),
                  h.option.attr("value", "1:1").children("1:1"),
                ),
              uiButton(h, {
                disabled: model.clips.length === 0,
                onPress: StudioMsg.ClickedClearDraft(),
                size: "sm",
                variant: "outline",
              }).children("Clear"),
              uiButton(h, {
                disabled: model.rendering || model.clips.length === 0,
                onPress: StudioMsg.ClickedRender(),
                size: "sm",
              }).children("Render video"),
            ),
          ),
          h.div.class("mt-3 flex flex-wrap items-end gap-2").children(
            h.div.class("flex min-w-44 flex-1 flex-col gap-1").children(
              h.label
                .attr("for", "studio-title-clip")
                .class(labelClasses)
                .children("Add title clip"),
              h.input
                .attrs({ id: "studio-title-clip", placeholder: "Slide headline", type: "text" })
                .class(inputClasses)
                .value(model.titleText)
                .on("input", ({ value }) => StudioMsg.ChangedTitleText({ value })),
            ),
            uiButton(h, {
              onPress: StudioMsg.ClickedAddTitle(),
              size: "sm",
              variant: "outline",
            }).children(icon(h, Plus, "size-3.5"), "Title"),
            uiButton(h, {
              onPress: StudioMsg.ClickedAddFigure({ kind: "rectangle" }),
              size: "sm",
              variant: "outline",
            }).children("Rectangle"),
            uiButton(h, {
              onPress: StudioMsg.ClickedAddFigure({ kind: "circle" }),
              size: "sm",
              variant: "outline",
            }).children("Circle"),
          ),
          h.div.class("mt-4").children(
            model.clips.length === 0
              ? uiEmptyState(h, {
                  description: tr.t("Studio.addFilesDescription"),
                  title: "Timeline is empty",
                })
              : uiListFrame(
                  h,
                  ...model.clips.map((clip, index) =>
                    h.div
                      .key(clip.id)
                      .class("flex items-center justify-between gap-2 px-4 py-2.5 text-xs")
                      .children(
                        h.div
                          .class("flex items-center gap-2")
                          .children(
                            uiBadge(h, `#${String(index + 1)}`, "secondary"),
                            h.span.class("font-medium text-foreground").children(clip.label),
                            h.span
                              .class("font-mono text-muted-foreground")
                              .children(`${String(clip.lengthSeconds)}s`),
                          ),
                        uiButton(h, {
                          ariaLabel: "Remove clip",
                          onPress: StudioMsg.ClickedRemoveClip({ id: clip.id }),
                          size: "xs",
                          variant: "ghost",
                        }).children(icon(h, Trash2, "size-3.5")),
                      ),
                  ),
                ),
          ),
        ),
        uiCard(h).children(
          h.h2.class("mb-3 text-sm font-medium text-foreground").children("Media library"),
          AsyncResult.isFailure(h.queries.media) &&
            readFailureAlert(h, readFailureOf(h.queries.media), {
              fallbackKey: "Media.library.loadFailed",
              locale: h.props.locale,
              onRetry: StudioMsg.ClickedRetryMedia(),
              tr,
              workspaceId: h.props.workspaceId,
            }),
          Option.match(AsyncResult.value(h.queries.media), {
            onNone: () =>
              AsyncResult.isFailure(h.queries.media) ? null : uiSkeleton(h, "h-24 w-full"),
            onSome: (page) =>
              page.items.length === 0
                ? uiEmptyState(h, { title: tr.t("Media.library.emptyTitle") })
                : h.div.class("flex flex-col gap-2").children(
                    uiListFrame(
                      h,
                      ...page.items.map((asset) =>
                        h.div
                          .key(asset.assetId)
                          .class("flex items-center justify-between gap-2 px-3 py-2 text-xs")
                          .children(
                            h.span
                              .class("truncate text-foreground")
                              .children(`${asset.contentType} · ${asset.assetId}`),
                            uiButton(h, {
                              onPress: StudioMsg.ClickedAddMedia({
                                label: `${asset.contentType} · ${asset.assetId}`,
                                mediaId: asset.assetId,
                              }),
                              size: "xs",
                              variant: "outline",
                            }).children("Add"),
                          ),
                      ),
                    ),
                    page.more._tag === "Available" &&
                      uiButton(h, {
                        disabled: h.queries.media.waiting,
                        onPress: StudioMsg.ClickedLoadMoreMedia(),
                        size: "xs",
                        variant: "outline",
                      }).children(tr.t("Media.library.loadMore")),
                  ),
          }),
        ),
      ),
    );
  },
});
