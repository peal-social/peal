import { Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Trash2, Upload } from "lucide";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { icon } from "peal-ui/effect/icon";
import {
  inputClasses,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiListFrame,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { MediaUI } from "#api/domain-ui.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { createTranslator } from "#i18n/translator.ts";

const MediaKindFilter = Schema.Literals(["", "image", "video"]);

const MediaMsg = UiSchema.TaggedEnum({
  ChangedKind: { kind: MediaKindFilter },
  ChangedSearch: { value: Schema.String },
  ClearedSearch: {},
  ClickedDelete: { assetId: Schema.String },
  ClickedMore: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  Done: {},
  Failed: { assetId: Schema.String, failure: MediaUI.DeleteAsset.error },
});

const retryMediaListCmd = Command.make("MediaPage/RetryList", {}, () => MediaUI.List.invalidate());

const runDeleteAsset = (assetId: string, workspaceId: string, commandId?: string) =>
  MediaUI.DeleteAsset.make({
    commandId,
    input: {
      assetId: MediaAssetId.make(assetId),
      workspaceId: WorkspaceId.make(workspaceId),
    },
  }).pipe(
    Command.match({
      onFailure: (failure) => MediaMsg.Failed({ assetId, failure }),
      onSuccess: () => MediaMsg.Done(),
    }),
  );

export const MediaPage = Html.component({
  message: MediaMsg,
  model: Schema.Struct({
    failedAssetId: Schema.NullOr(Schema.String),
    failure: Schema.NullOr(MediaUI.DeleteAsset.error),
    kind: MediaKindFilter,
    search: Schema.String,
  }),
  name: "MediaPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    assets: {
      args: ({ model }) => ({
        input: {
          ...(model.kind === "" ? {} : { kind: model.kind }),
          ...(model.search.trim() === "" ? {} : { name: model.search.trim() }),
        },
      }),
      query: MediaUI.List,
    },
  },
}).make({
  init: () => ({ failedAssetId: null, failure: null, kind: "", search: "" }),
  update: {
    ChangedKind: ($, { kind }) => $.evolve({ kind }),
    ChangedSearch: ($, { value }) => $.evolve({ search: value }),
    ClearedSearch: ($) => $.evolve({ kind: "", search: "" }),
    ClickedDelete: ($, { assetId }) =>
      $.evolve({ failedAssetId: null, failure: null }).run(
        runDeleteAsset(assetId, $.props.workspaceId),
      ),
    ClickedMore: ($) => $.loadMore("assets"),
    ClickedRetryCommand: ($, { commandId }) =>
      $.model.failedAssetId === null
        ? $.model
        : $.evolve({ failedAssetId: null, failure: null }).run(
            runDeleteAsset($.model.failedAssetId, $.props.workspaceId, commandId),
          ),
    ClickedRetryRead: ($) => $.run(retryMediaListCmd.make().pipe(Command.asNoop)),
    Done: ($) => $.evolve({ failedAssetId: null, failure: null }),
    Failed: ($, { assetId, failure }) => $.evolve({ failedAssetId: assetId, failure }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const hasFilter = model.search.trim() !== "" || model.kind !== "";

    return h.div.class("mx-auto flex max-w-4xl flex-col gap-4 p-6").children(
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => MediaMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      h.div
        .class("flex flex-wrap items-center justify-between gap-2")
        .children(
          h.p
            .class("text-xs text-muted-foreground")
            .children(tr.t("Media.page.description", { workspace: h.props.workspaceId })),
          h.label
            .class(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/80",
            )
            .children(
              icon(h, Upload, "size-3.5"),
              tr.t("Media.library.upload"),
              h.input.attrs({ class: "sr-only", multiple: "", type: "file" }),
            ),
        ),
      h.div.class("flex flex-wrap items-center gap-2").children(
        h.input
          .attrs({
            "aria-label": "Search the library",
            placeholder: "Search the library",
            type: "search",
          })
          .class(Html.classNames(inputClasses, "max-w-xs"))
          .value(model.search)
          .on("input", ({ value }) => MediaMsg.ChangedSearch({ value })),
        h.div.class("flex items-center gap-1").children(
          uiButton(h, {
            onPress: MediaMsg.ChangedKind({ kind: "" }),
            size: "xs",
            variant: model.kind === "" ? "secondary" : "ghost",
          }).children("All"),
          uiButton(h, {
            onPress: MediaMsg.ChangedKind({ kind: "image" }),
            size: "xs",
            variant: model.kind === "image" ? "secondary" : "ghost",
          }).children("Image"),
          uiButton(h, {
            onPress: MediaMsg.ChangedKind({ kind: "video" }),
            size: "xs",
            variant: model.kind === "video" ? "secondary" : "ghost",
          }).children("Video"),
        ),
      ),
      AsyncResult.isFailure(h.queries.assets) &&
        readFailureAlert(h, readFailureOf(h.queries.assets), {
          fallbackKey: "Media.library.loadFailed",
          locale: h.props.locale,
          onRetry: MediaMsg.ClickedRetryRead(),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      Option.match(AsyncResult.value(h.queries.assets), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.assets)
            ? null
            : h.div
                .class("flex flex-col gap-2")
                .children(uiSkeleton(h, "h-14 w-full"), uiSkeleton(h, "h-14 w-full")),
        onSome: (value) => {
          const { items } = value;

          if (items.length === 0) {
            if (hasFilter) {
              return uiEmptyState(h, {
                action: uiButton(h, {
                  onPress: MediaMsg.ClearedSearch(),
                  size: "sm",
                  variant: "outline",
                }).children("Clear the search"),
                title: "No matching files",
              });
            }

            return uiEmptyState(h, {
              description: tr.t("Media.library.empty"),
              title: tr.t("Media.library.emptyTitle"),
            });
          }

          return h.div.class("flex flex-col gap-3").children(
            h.p
              .class("text-xs text-muted-foreground")
              .children(items.length === 1 ? "1 file shown." : `${items.length} files shown.`),
            uiListFrame(
              h,
              ...items.map((item) =>
                h.div
                  .key(item.assetId)
                  .class("flex items-center justify-between gap-3 px-4 py-3 text-sm")
                  .children(
                    h.div
                      .class("min-w-0 flex-1")
                      .children(
                        h.p.class("truncate font-medium text-foreground").children(item.assetId),
                        h.div
                          .class("mt-0.5 flex items-center gap-2 text-xs text-muted-foreground")
                          .children(h.span(item.contentType), uiBadge(h, item.status, "secondary")),
                      ),
                    uiButton(h, {
                      ariaLabel: tr.t("Webhooks.delete"),
                      onPress: MediaMsg.ClickedDelete({ assetId: item.assetId }),
                      size: "icon-sm",
                      variant: "ghost",
                    }).children(icon(h, Trash2, "size-3.5")),
                  ),
              ),
            ),
            value.more._tag === "Available" &&
              h.div.class("flex justify-center").children(
                uiButton(h, {
                  onPress: MediaMsg.ClickedMore(),
                  size: "sm",
                  variant: "outline",
                }).children(tr.t("Media.library.loadMore")),
              ),
          );
        },
      }),
    );
  },
});
