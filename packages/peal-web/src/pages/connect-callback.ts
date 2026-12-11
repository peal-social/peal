import { Effect, Redacted, Schema } from "effect";
import { Command, Router, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiCheckbox,
  uiLinkButton,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { OfferedAdAccountSchema } from "#ads/sign-in.ts";
import { loadAnew } from "#app-context.ts";
import {
  CompleteAdsCallbackCommand,
  CompletePlatformCallbackCommand,
  SubmitAdsChoiceCommand,
  SubmitPlatformChoiceCommand,
} from "#browser/storage-commands.ts";
import { ConnectOptionSchema } from "#channels/connect-api.ts";
import { frameOf, isCallbackPage } from "#connect-link/frame.ts";
import { PendingBrandSchema } from "#connect-link/pending-link.ts";
import { createTranslator } from "#i18n/translator.ts";
import { SignedOutHeading, signedOutFrame, signedOutText } from "#pages/signed-out.ts";
import { AppRoute, localizedRouteOf, localizePath } from "#routes.ts";

// ---------------------------------------------------------------------------
// Social Account OAuth Callback & Multi-Account Picker
// (/connect/:platform/callback & /connect/wordpress-com/callback)
// ---------------------------------------------------------------------------

const redirectToConnectLinkCmd = Command.make(
  "ConnectCallback/ReturnToLink",
  { args: Schema.Struct({ token: Schema.Redacted(Schema.String) }) },
  ({ token }) =>
    Effect.sync(() => {
      loadAnew(`/connect/link#${Redacted.value(token)}`);
    }),
);

const redirectToHandoffUrlCmd = Command.make(
  "ConnectCallback/ReturnToHandoff",
  { args: Schema.Struct({ url: Schema.String }) },
  ({ url }) =>
    Effect.sync(() => {
      loadAnew(url);
    }),
);

const focusHeading = HtmlCommand.focus(SignedOutHeading, (found) => found).pipe(Command.asNoop);

const PlatformCallbackMsg = UiSchema.TaggedEnum({
  ChoiceLoaded: {
    options: Schema.Array(ConnectOptionSchema),
    selection: Schema.String,
    workspaceId: Schema.String,
  },
  Connected: { workspaceId: Schema.String },
  Failed: {
    brand: Schema.NullOr(PendingBrandSchema),
    hosted: Schema.Boolean,
    message: Schema.String,
    workspaceId: Schema.NullOr(Schema.String),
  },
  HandoffChoiceLoaded: {
    brand: Schema.NullOr(PendingBrandSchema),
    options: Schema.Array(ConnectOptionSchema),
    selection: Schema.String,
  },
  HandoffRedirect: { url: Schema.String },
  LinkChoiceLoaded: {
    brand: Schema.NullOr(PendingBrandSchema),
    linkToken: Schema.Redacted(Schema.String),
    options: Schema.Array(ConnectOptionSchema),
    selection: Schema.String,
  },
  LinkConnected: {
    brand: Schema.NullOr(PendingBrandSchema),
    linkToken: Schema.Redacted(Schema.String),
  },
  SubmittedChoice: {},
  ToggledOption: { checked: Schema.Boolean, platformAccountId: Schema.String },
});

export const PlatformConnectCallbackPage = Html.component({
  message: PlatformCallbackMsg,
  model: Schema.Struct({
    brand: Schema.NullOr(PendingBrandSchema),
    error: Schema.NullOr(Schema.String),
    handoff: Schema.Boolean,
    hosted: Schema.Boolean,
    linkToken: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
    options: Schema.Array(ConnectOptionSchema),
    phase: Schema.Literals(["completing", "choosing", "submitting", "failed"]),
    picked: Schema.Array(Schema.String),
    selection: Schema.NullOr(Schema.String),
    workspaceId: Schema.NullOr(Schema.String),
  }),
  name: "PlatformConnectCallbackPage",
  props: Schema.Struct({
    code: Schema.NullOr(Schema.String),
    error: Schema.NullOr(Schema.String),
    iss: Schema.NullOr(Schema.String),
    locale: Schema.Literals(["en", "fr"]),
    platform: Schema.String,
    state: Schema.NullOr(Schema.String),
  }),
}).make({
  init: ($) =>
    $.set({
      brand: null,
      error: null,
      handoff: false,
      hosted: false,
      linkToken: null,
      options: [],
      phase: "completing" as const,
      picked: [],
      selection: null,
      workspaceId: null,
    }).run(
      CompletePlatformCallbackCommand.make({
        code: $.props.code,
        error: $.props.error,
        iss: $.props.iss,
        locale: $.props.locale,
        platform: $.props.platform,
        state: $.props.state,
      }).pipe(
        Command.map((outcome) => {
          switch (outcome._tag) {
            case "Connected": {
              return PlatformCallbackMsg.Connected({ workspaceId: outcome.workspaceId });
            }

            case "ChoiceLoaded": {
              return PlatformCallbackMsg.ChoiceLoaded({
                options: outcome.options,
                selection: outcome.selection,
                workspaceId: outcome.workspaceId,
              });
            }

            case "LinkConnected": {
              return PlatformCallbackMsg.LinkConnected({
                brand: outcome.brand ?? null,
                linkToken: outcome.linkToken,
              });
            }

            case "LinkChoiceLoaded": {
              return PlatformCallbackMsg.LinkChoiceLoaded({
                brand: outcome.brand ?? null,
                linkToken: outcome.linkToken,
                options: outcome.options,
                selection: outcome.selection,
              });
            }

            case "HandoffRedirect": {
              return PlatformCallbackMsg.HandoffRedirect({ url: outcome.url });
            }

            case "HandoffChoiceLoaded": {
              return PlatformCallbackMsg.HandoffChoiceLoaded({
                brand: outcome.brand ?? null,
                options: outcome.options,
                selection: outcome.selection,
              });
            }

            case "Failed": {
              return PlatformCallbackMsg.Failed({
                brand: outcome.brand ?? null,
                hosted: outcome.hosted === true,
                message: outcome.message,
                workspaceId: outcome.workspaceId,
              });
            }
          }
        }),
      ),
    ),
  update: {
    ChoiceLoaded: ($, { options, selection, workspaceId }) =>
      $.evolve({
        error: null,
        hosted: false,
        linkToken: null,
        options,
        phase: "choosing" as const,
        picked: options.map((o) => o.platformAccountId),
        selection,
        workspaceId,
      }),
    Connected: ($, { workspaceId }) =>
      $.run(
        Router.push(
          AppRoute,
          localizedRouteOf(AppRoute.WorkspaceChannels({ params: { workspaceId } }), $.props.locale),
        ).pipe(Command.asNoop),
      ),
    // The page gives way to its status: focus goes to its heading.
    Failed: ($, { brand, hosted, message, workspaceId }) =>
      $.evolve({
        brand: brand ?? $.model.brand,
        error: message,
        hosted: hosted || $.model.hosted,
        phase: "failed" as const,
        workspaceId: workspaceId ?? $.model.workspaceId,
      }).run(focusHeading),
    HandoffChoiceLoaded: ($, { brand, options, selection }) =>
      $.evolve({
        brand: brand ?? $.model.brand,
        error: null,
        handoff: true,
        hosted: true,
        linkToken: null,
        options,
        phase: "choosing" as const,
        picked: options.map((o) => o.platformAccountId),
        selection,
        workspaceId: null,
      }),
    HandoffRedirect: ($, { url }) =>
      $.evolve({ hosted: true }).run(redirectToHandoffUrlCmd.make({ url }).pipe(Command.asNoop)),
    LinkChoiceLoaded: ($, { brand, linkToken, options, selection }) =>
      $.evolve({
        brand: brand ?? $.model.brand,
        error: null,
        handoff: false,
        hosted: true,
        linkToken,
        options,
        phase: "choosing" as const,
        picked: options.map((o) => o.platformAccountId),
        selection,
        workspaceId: null,
      }),
    LinkConnected: ($, { brand, linkToken }) =>
      $.evolve({ brand: brand ?? $.model.brand, hosted: true }).run(
        redirectToConnectLinkCmd.make({ token: linkToken }).pipe(Command.asNoop),
      ),
    SubmittedChoice: ($) => {
      if (
        $.model.phase === "submitting" ||
        $.model.selection === null ||
        (!$.model.handoff && $.model.workspaceId === null && $.model.linkToken === null) ||
        $.model.picked.length === 0
      ) {
        return $.model;
      }

      return $.evolve({ error: null, phase: "submitting" as const }).run(
        SubmitPlatformChoiceCommand.make({
          ...($.model.handoff ? { handoff: true } : {}),
          linkToken: $.model.linkToken,
          locale: $.props.locale,
          picked: $.model.picked,
          platform: $.props.platform,
          selection: $.model.selection,
          workspaceId: $.model.workspaceId ?? "",
        }).pipe(
          Command.map((outcome) => {
            switch (outcome._tag) {
              case "Connected": {
                return PlatformCallbackMsg.Connected({ workspaceId: outcome.workspaceId });
              }

              case "LinkConnected": {
                return PlatformCallbackMsg.LinkConnected({
                  brand: null,
                  linkToken: outcome.linkToken,
                });
              }

              case "HandoffRedirect": {
                return PlatformCallbackMsg.HandoffRedirect({ url: outcome.url });
              }

              case "Failed": {
                return PlatformCallbackMsg.Failed({
                  brand: null,
                  hosted: outcome.hosted === true,
                  message: outcome.message,
                  workspaceId: outcome.workspaceId === "" ? null : outcome.workspaceId,
                });
              }
            }
          }),
        ),
      );
    },
    ToggledOption: ($, { checked, platformAccountId }) =>
      $.evolve({
        picked: checked
          ? [...new Set([...$.model.picked, platformAccountId])]
          : $.model.picked.filter((id) => id !== platformAccountId),
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const callbackPath = `/connect/${h.props.platform}/callback`;
    const isHostedFrame =
      isCallbackPage(callbackPath) && frameOf(callbackPath, model.hosted) === "hosted";
    const backHref =
      model.workspaceId === null
        ? localizePath("/", h.props.locale)
        : localizePath(`/${model.workspaceId}/channels`, h.props.locale);
    const backLabel =
      model.workspaceId === null
        ? tr.t("ConnectCallbackPage.toWorkspaces")
        : tr.t("ConnectCallbackPage.toChannels");

    const frameBrand = model.brand !== null ? { brand: model.brand } : {};

    if (model.phase === "completing") {
      return signedOutFrame(
        h,
        {
          ...frameBrand,
          locale: h.props.locale,
          path: `/connect/${h.props.platform}/callback`,
          subtitle: tr.t("ConnectCallbackPage.description"),
          title: tr.t("ConnectCallbackPage.title"),
        },
        h.div
          .class("flex flex-col gap-4")
          .children(
            signedOutText(h, tr.t("ConnectCallbackPage.connecting")),
            uiSkeleton(h, "h-11 w-full rounded-card"),
          ),
      );
    }

    if (model.phase === "failed") {
      return signedOutFrame(
        h,
        {
          ...frameBrand,
          locale: h.props.locale,
          path: `/connect/${h.props.platform}/callback`,
          title: isHostedFrame
            ? tr.t("ConnectLink.failedTitle")
            : tr.t("ConnectCallbackPage.failedTitle"),
        },
        h.div.class("flex flex-col gap-6").children(
          model.error !== null &&
            uiAlert(h, {
              description: model.error,
              variant: "destructive",
            }),
          !isHostedFrame &&
            uiLinkButton(h, {
              className: "w-full",
              href: backHref,
              size: "xl",
              variant: "secondary",
            }).children(backLabel),
        ),
      );
    }

    const platformParam = h.props.platform === "wordpress-com" ? "wordpressCom" : h.props.platform;
    const count = model.picked.length;

    return signedOutFrame(
      h,
      {
        ...frameBrand,
        locale: h.props.locale,
        path: `/connect/${h.props.platform}/callback`,
        subtitle: tr.t("MetaChannels.chooseDescription", { platform: platformParam }),
        title: tr.t("MetaChannels.chooseTitle", { platform: platformParam }),
      },
      h.form
        .on("submit", () => PlatformCallbackMsg.SubmittedChoice(), { preventDefault: true })
        .class("flex flex-col gap-4")
        .children(
          model.error !== null &&
            uiAlert(h, {
              description: model.error,
              variant: "destructive",
            }),
          h.fieldset.class("flex flex-col gap-2").children(
            ...model.options.map((opt) => {
              const id = `pick-account-${opt.platformAccountId}`;
              const checked = model.picked.includes(opt.platformAccountId);
              const title = opt.displayName ?? opt.handle;
              const showHandle = opt.displayName !== null && opt.displayName !== opt.handle;

              return h.div
                .key(opt.platformAccountId)
                .class("hairline flex min-h-11 items-center gap-3 rounded-card px-3 py-2 text-ui")
                .children(
                  uiCheckbox(h, {
                    checked,
                    disabled: model.phase === "submitting",
                    id,
                    onToggle: (next) =>
                      PlatformCallbackMsg.ToggledOption({
                        checked: next,
                        platformAccountId: opt.platformAccountId,
                      }),
                  }),
                  h.label
                    .attr("for", id)
                    .class("flex min-w-0 flex-1 cursor-pointer flex-col")
                    .children(
                      h.span.class("truncate font-medium text-foreground").children(title),
                      showHandle &&
                        h.span.class("truncate text-ui-xs text-ink-muted").children(opt.handle),
                    ),
                );
            }),
          ),
          uiButton(h, {
            className: "w-full",
            disabled: model.phase === "submitting" || count === 0,
            size: "xl",
            type: "submit",
            variant: "brand",
          }).children(
            model.phase === "submitting"
              ? tr.t("MetaChannels.connectingChosen")
              : tr.t("MetaChannels.connectChosen", { count }),
          ),
          !isHostedFrame &&
            uiLinkButton(h, {
              className: "w-full",
              href: backHref,
              size: "xl",
              variant: "secondary",
            }).children(backLabel),
        ),
    );
  },
});

// ---------------------------------------------------------------------------
// Ad Network OAuth Callback & Ad Account Picker
// (/connect/ads/:network/callback)
// ---------------------------------------------------------------------------

const AdsCallbackMsg = UiSchema.TaggedEnum({
  Connected: { workspaceId: Schema.String },
  Failed: { message: Schema.String, workspaceId: Schema.NullOr(Schema.String) },
  ListingLoaded: {
    accounts: Schema.Array(OfferedAdAccountSchema),
    selection: Schema.String,
    workspaceId: Schema.String,
  },
  SubmittedChoice: {},
  ToggledAccount: { checked: Schema.Boolean, networkAccountId: Schema.String },
});

export const AdsConnectCallbackPage = Html.component({
  message: AdsCallbackMsg,
  model: Schema.Struct({
    accounts: Schema.Array(OfferedAdAccountSchema),
    error: Schema.NullOr(Schema.String),
    phase: Schema.Literals(["completing", "choosing", "submitting", "failed"]),
    picked: Schema.Array(Schema.String),
    selection: Schema.NullOr(Schema.String),
    workspaceId: Schema.NullOr(Schema.String),
  }),
  name: "AdsConnectCallbackPage",
  props: Schema.Struct({
    code: Schema.NullOr(Schema.String),
    error: Schema.NullOr(Schema.String),
    locale: Schema.Literals(["en", "fr"]),
    network: Schema.String,
    state: Schema.NullOr(Schema.String),
  }),
}).make({
  init: ($) =>
    $.set({
      accounts: [],
      error: null,
      phase: "completing" as const,
      picked: [],
      selection: null,
      workspaceId: null,
    }).run(
      CompleteAdsCallbackCommand.make({
        code: $.props.code,
        error: $.props.error,
        locale: $.props.locale,
        network: $.props.network,
        state: $.props.state,
      }).pipe(
        Command.map((outcome) =>
          outcome._tag === "ListingLoaded"
            ? AdsCallbackMsg.ListingLoaded({
                accounts: outcome.accounts,
                selection: outcome.selection,
                workspaceId: outcome.workspaceId,
              })
            : AdsCallbackMsg.Failed({
                message: outcome.message,
                workspaceId: outcome.workspaceId,
              }),
        ),
      ),
    ),
  update: {
    Connected: ($, { workspaceId }) =>
      $.run(
        Router.push(
          AppRoute,
          localizedRouteOf(AppRoute.WorkspaceAds({ params: { workspaceId } }), $.props.locale),
        ).pipe(Command.asNoop),
      ),
    // The page gives way to its status: focus goes to its heading.
    Failed: ($, { message, workspaceId }) =>
      $.evolve({
        error: message,
        phase: "failed" as const,
        workspaceId: workspaceId ?? $.model.workspaceId,
      }).run(focusHeading),
    ListingLoaded: ($, { accounts, selection, workspaceId }) =>
      $.evolve({
        accounts,
        error: null,
        phase: "choosing" as const,
        picked: accounts.filter((a) => a.connectable).map((a) => a.networkAccountId),
        selection,
        workspaceId,
      }),
    SubmittedChoice: ($) => {
      if (
        $.model.phase === "submitting" ||
        $.model.selection === null ||
        $.model.workspaceId === null ||
        $.model.picked.length === 0
      ) {
        return $.model;
      }

      return $.evolve({ error: null, phase: "submitting" as const }).run(
        SubmitAdsChoiceCommand.make({
          locale: $.props.locale,
          network: $.props.network,
          picked: $.model.picked,
          selection: $.model.selection,
          workspaceId: $.model.workspaceId,
        }).pipe(
          Command.map((outcome) =>
            outcome._tag === "Connected"
              ? AdsCallbackMsg.Connected({ workspaceId: outcome.workspaceId })
              : AdsCallbackMsg.Failed({
                  message: outcome.message,
                  workspaceId: outcome.workspaceId,
                }),
          ),
        ),
      );
    },
    ToggledAccount: ($, { checked, networkAccountId }) =>
      $.evolve({
        picked: checked
          ? [...new Set([...$.model.picked, networkAccountId])]
          : $.model.picked.filter((id) => id !== networkAccountId),
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const backHref =
      model.workspaceId === null
        ? localizePath("/", h.props.locale)
        : localizePath(`/${model.workspaceId}/ads`, h.props.locale);
    const backLabel =
      model.workspaceId === null ? tr.t("Ads.callback.toWorkspaces") : tr.t("Ads.callback.toAds");

    if (model.phase === "completing") {
      return signedOutFrame(
        h,
        {
          locale: h.props.locale,
          path: `/connect/ads/${h.props.network}/callback`,
          subtitle: tr.t("Ads.callback.description"),
          title: tr.t("Ads.callback.title"),
        },
        h.div
          .class("flex flex-col gap-4")
          .children(
            signedOutText(h, tr.t("Ads.callback.completing")),
            uiSkeleton(h, "h-11 w-full rounded-card"),
          ),
      );
    }

    const backButton = uiLinkButton(h, {
      className: "w-full",
      href: backHref,
      size: "xl",
      variant: "secondary",
    }).children(backLabel);

    if (model.phase === "failed") {
      return signedOutFrame(
        h,
        {
          locale: h.props.locale,
          path: `/connect/ads/${h.props.network}/callback`,
          title: tr.t("Ads.callback.failedTitle"),
        },
        h.div.class("flex flex-col gap-6").children(
          model.error !== null &&
            uiAlert(h, {
              description: model.error,
              variant: "destructive",
            }),
          backButton,
        ),
      );
    }

    if (model.accounts.length === 0) {
      return signedOutFrame(
        h,
        {
          locale: h.props.locale,
          path: `/connect/ads/${h.props.network}/callback`,
          subtitle: tr.t("Ads.callback.chooseDescription"),
          title: tr.t("Ads.callback.chooseTitle"),
        },
        h.div
          .class("flex flex-col gap-6")
          .children(signedOutText(h, tr.t("Ads.callback.none")), backButton),
      );
    }

    const count = model.picked.length;

    return signedOutFrame(
      h,
      {
        locale: h.props.locale,
        path: `/connect/ads/${h.props.network}/callback`,
        subtitle: tr.t("Ads.callback.chooseDescription"),
        title: tr.t("Ads.callback.chooseTitle"),
      },
      h.form
        .on("submit", () => AdsCallbackMsg.SubmittedChoice(), { preventDefault: true })
        .class("flex flex-col gap-4")
        .children(
          model.error !== null &&
            uiAlert(h, {
              description: model.error,
              variant: "destructive",
            }),
          h.fieldset.class("flex flex-col gap-2").children(
            ...model.accounts.map((acc) => {
              const id = `pick-ad-${acc.networkAccountId}`;
              const checked = model.picked.includes(acc.networkAccountId);
              const detail = tr.t("Ads.callback.detail", {
                currency: acc.currency,
                status: tr.t("Ads.accounts.status", { status: acc.status }),
                timeZone: acc.timeZone ?? tr.t("Ads.callback.noTimeZone"),
              });

              return h.div
                .key(acc.networkAccountId)
                .class("hairline flex min-h-11 items-center gap-3 rounded-card px-3 py-2 text-ui")
                .children(
                  uiCheckbox(h, {
                    checked,
                    disabled: !acc.connectable || model.phase === "submitting",
                    id,
                    onToggle: (next) =>
                      AdsCallbackMsg.ToggledAccount({
                        checked: next,
                        networkAccountId: acc.networkAccountId,
                      }),
                  }),
                  h.label
                    .attr("for", id)
                    .class("flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5")
                    .children(
                      h.span.class("truncate font-medium text-foreground").children(acc.name),
                      h.span.class("truncate text-ui-xs text-ink-muted").children(detail),
                      !acc.connectable &&
                        uiBadge(
                          h,
                          tr.t("Ads.callback.unsupported", { reason: "timeZoneUnknown" }),
                          "destructive",
                        ),
                    ),
                );
            }),
          ),
          uiButton(h, {
            className: "w-full",
            disabled: model.phase === "submitting" || count === 0,
            size: "xl",
            type: "submit",
            variant: "brand",
          }).children(
            model.phase === "submitting"
              ? tr.t("Ads.callback.connectingChosen")
              : tr.t("Ads.callback.connectChosen", { count }),
          ),
          backButton,
        ),
    );
  },
});
