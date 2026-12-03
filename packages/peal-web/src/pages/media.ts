import { Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Trash2, Upload } from "lucide";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { icon } from "peal-ui/effect/icon";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiListFrame,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { MediaUI } from "#api/domain-ui.ts";
import { createTranslator } from "#i18n/translator.ts";

const MediaMsg = UiSchema.TaggedEnum({
  ClickedDelete: { assetId: Schema.String },
  Done: {},
  Failed: { message: Schema.String },
});

export const MediaPage = Html.component({
  message: MediaMsg,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
  }),
  name: "MediaPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    assets: {
      args: () => ({ input: {} }),
      query: MediaUI.List,
    },
  },
}).make({
  init: () => ({ error: null }),
  update: {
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

    return h.div.class("mx-auto flex max-w-4xl flex-col gap-4 p-6").children(
      model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
      h.div
        .class("flex items-center justify-between gap-2")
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
            return uiEmptyState(h, {
              description: tr.t("Media.library.empty"),
              title: tr.t("Media.library.emptyTitle"),
            });
          }

          return uiListFrame(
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
          );
        },
      }),
    );
  },
});
