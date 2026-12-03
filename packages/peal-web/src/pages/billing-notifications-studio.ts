import { Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { CheckCheck } from "lucide";
import { icon } from "peal-ui/effect/icon";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiEmptyState,
  uiListFrame,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { BillingUI, NotificationsUI } from "#api/domain-ui.ts";
import { createTranslator } from "#i18n/translator.ts";

// ---------------------------------------------------------------------------
// Billing Page (/billing)
// ---------------------------------------------------------------------------

export const BillingPage = Html.component({
  message: UiSchema.TaggedEnum({}),
  model: Schema.Struct({}),
  name: "BillingPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
    prices: {
      args: () => ({ input: {} as never }),
      query: BillingUI.Prices,
    },
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("mx-auto flex max-w-3xl flex-col gap-6 p-6").children(
      AsyncResult.match(h.queries.prices, {
        onFailure: () =>
          uiAlert(h, {
            description: tr.t("Billing.loadFailed"),
            variant: "destructive",
          }),
        onInitial: () => uiSkeleton(h, "h-32 w-full"),
        onSuccess: ({ value }) =>
          uiCard(h).children(
            h.h2
              .class("text-base font-semibold text-foreground")
              .children(
                value._tag === "Metered" ? tr.t("Billing.title") : tr.t("Billing.off.title"),
              ),
            h.p
              .class("text-sm text-muted-foreground")
              .children(
                value._tag === "Metered"
                  ? tr.t("Billing.payment.description")
                  : tr.t("Billing.off.description"),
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
  ClickedMarkAllRead: {},
  Done: {},
  Failed: { message: Schema.String },
});

export const NotificationsPage = Html.component({
  message: NotificationsMsg,
  model: Schema.Struct({ error: Schema.NullOr(Schema.String) }),
  name: "NotificationsPage",
  props: Schema.Struct({ locale: Schema.Literals(["en", "fr"]) }),
  queries: {
    list: {
      args: () => ({ input: {} as never }),
      query: NotificationsUI.List,
    },
  },
}).make({
  init: () => ({ error: null }),
  update: {
    ClickedMarkAllRead: ($) =>
      $.evolve({ error: null }).run(
        NotificationsUI.MarkAllRead.make({ input: {} as never }).pipe(
          Command.match({
            onFailure: (f) => NotificationsMsg.Failed({ message: f._tag }),
            onSuccess: () => NotificationsMsg.Done(),
          }),
        ),
      ),
    Done: ($) => $.evolve({ error: null }),
    Failed: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("mx-auto flex max-w-3xl flex-col gap-4 p-6").children(
      model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
      h.div.class("flex justify-end").children(
        uiButton(h, {
          onPress: NotificationsMsg.ClickedMarkAllRead(),
          size: "sm",
          variant: "outline",
        }).children(icon(h, CheckCheck, "size-3.5"), tr.t("Notices.page.markAllRead")),
      ),
      AsyncResult.match(h.queries.list, {
        onFailure: () =>
          uiAlert(h, {
            description: tr.t("Notices.page.loadFailed"),
            variant: "destructive",
          }),
        onInitial: () => uiSkeleton(h, "h-24 w-full"),
        onSuccess: ({ value }) => {
          const items = value.items ?? [];

          if (items.length === 0) {
            return uiEmptyState(h, { title: tr.t("Notices.page.empty") });
          }

          return uiListFrame(
            h,
            ...items.map((n) =>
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
          );
        },
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Video Studio Editor Page (/editor)
// ---------------------------------------------------------------------------

export const renderStudioEditorPage = <Msg>(
  h: Html.H<Msg>,
  options: { readonly locale: "en" | "fr" },
) => {
  const tr = createTranslator(options.locale);

  return h.div
    .class("flex h-full flex-col p-6")
    .children(
      uiCard(h, "flex-1 items-center justify-center text-center").children(
        h.h2
          .class("text-base font-semibold text-foreground")
          .children(tr.t("WorkspaceShell.pages.editor")),
        h.p
          .class("max-w-md text-xs text-muted-foreground")
          .children(tr.t("Studio.addFilesDescription")),
      ),
    );
};
