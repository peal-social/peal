import { Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Trash2, Upload } from "lucide";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { icon } from "peal-ui/effect/icon";
import {
  inputClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiListFrame,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { MediaUI } from "#api/domain-ui.ts";
import { createTranslator } from "#i18n/translator.ts";

const MediaKindFilter = Schema.Literals(["", "image", "video"]);

const MediaMsg = UiSchema.TaggedEnum({
  ChangedKind: { kind: MediaKindFilter },
  ChangedSearch: { value: Schema.String },
  ClearedSearch: {},
  ClickedDelete: { assetId: Schema.String },
  Done: {},
  Failed: { message: Schema.String },
});

export const MediaPage = Html.component({
  message: MediaMsg,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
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
  init: () => ({ error: null, kind: "", search: "" }),
  update: {
    ChangedKind: ($, { kind }) => $.evolve({ kind }),
    ChangedSearch: ($, { value }) => $.evolve({ search: value }),
    ClearedSearch: ($) => $.evolve({ kind: "", search: "" }),
    ClickedDelete: ($, { assetId }) =>
      $.evolve({ error: null }).run(
        MediaUI.DeleteAsset.make({
          input: {
            assetId: MediaAssetId.make(assetId),
            workspaceId: WorkspaceId.make($.props.workspaceId),
          },
        }).pipe(
          Command.match({
            onFailure: (f) => MediaMsg.Failed({ message: f._tag }),
            onSuccess: () => MediaMsg.Done(),
          }),
        ),
      ),
    Done: ($) => $.evolve({ error: null }),
    Failed: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const hasFilter = model.search.trim() !== "" || model.kind !== "";

    return h.div.class("mx-auto flex max-w-4xl flex-col gap-4 p-6").children(
      model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
      h.div
        .class("flex flex-wrap items-center justify-between gap-2")
        .children(
          h.p.class("text-xs text-muted-foreground").children(tr.t("Media.page.description")),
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
      AsyncResult.match(h.queries.assets, {
        onFailure: () =>
          uiAlert(h, {
            description: tr.t("Media.library.loadFailed"),
            variant: "destructive",
          }),
        onInitial: () =>
          h.div
            .class("flex flex-col gap-2")
            .children(uiSkeleton(h, "h-14 w-full"), uiSkeleton(h, "h-14 w-full")),
        onSuccess: ({ value }) => {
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

          return h.div.class("flex flex-col gap-2").children(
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
          );
        },
      }),
    );
  },
});
