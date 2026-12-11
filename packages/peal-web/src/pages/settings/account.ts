import { Effect, Option, Redacted, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Copy } from "lucide";
import {
  complaintRight,
  dataRights,
  recipientCategories,
  retentionPeriods,
} from "peal-contract/data-processing";
import { UserId } from "peal-domain-shared/User.id";
import { emptyChannelsIllustration } from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import { uiSelect } from "peal-ui/effect/overlays";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiInput,
  uiLinkButton,
  uiListFrame,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSettingsRow,
  uiSettingsTitle,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { closingOf } from "#account/closure.ts";
import { AccessUI, LegalUI } from "#api/domain-ui.ts";
import { readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import {
  CurrentSessionQuery,
  loadAnew,
  SessionUserSchema,
  ShowToastCommand,
} from "#app-context.ts";
import type { SessionUser } from "#app-context.ts";
import {
  AuthDisableTwoFactorCommand,
  AuthEnableTwoFactorCommand,
  AuthListSessionsCommand,
  AuthRevokeOtherSessionsCommand,
  AuthRevokeSessionCommand,
  AuthUpdateLocaleCommand,
  AuthVerifyTotpCommand,
} from "#auth/commands.ts";
import { AuthSessionItemSchema } from "#auth/service.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";
import { settingsErrorKey } from "#settings/errors.ts";
import type { SettingsErrorKey } from "#settings/errors.ts";
import { signOutOtherSessions } from "#settings/revoke-others.ts";
import { qrCodeSvg } from "#ui/widgets.ts";
import {
  LocaleSchema,
  formatMediumDate,
  settingsCommandFailureAlert,
  wordSettingsAuthError,
  copySecretCmd,
} from "./shared.ts";

const PreferencesMsg = UiSchema.TaggedEnum({
  ChangedLanguage: { language: LocaleSchema },
  ClosedLanguage: {},
  LanguageSaved: { language: LocaleSchema },
  OpenedLanguage: {},
});

const reloadLanguageCmd = Command.make(
  "Preferences/ReloadLanguage",
  {
    args: Schema.Struct({
      language: LocaleSchema,
      pathname: Schema.String,
    }),
  },
  ({ language, pathname }) =>
    Effect.sync(() => {
      loadAnew(localizePath(pathname, language));
    }),
);

export const AccountPreferencesPage = Html.component({
  message: PreferencesMsg,
  model: Schema.Struct({
    language: LocaleSchema,
    /** The language's select list is open. */
    languageOpen: Schema.Boolean,
  }),
  name: "AccountPreferencesPage",
  props: Schema.Struct({
    locale: LocaleSchema,
    pathname: Schema.String,
  }),
}).make({
  init: ($) => ({ language: $.props.locale, languageOpen: false }),
  update: {
    ChangedLanguage: ($, { language }) =>
      language === $.model.language
        ? $.evolve({ languageOpen: false })
        : $.evolve({ language, languageOpen: false }).run(
            AuthUpdateLocaleCommand.make({ locale: language }).pipe(
              Command.map(() => PreferencesMsg.LanguageSaved({ language })),
            ),
          ),
    ClosedLanguage: ($) => $.evolve({ languageOpen: false }),
    LanguageSaved: ($, { language }) =>
      $.run(reloadLanguageCmd.make({ language, pathname: $.props.pathname }).pipe(Command.asNoop)),
    OpenedLanguage: ($) => $.evolve({ languageOpen: true }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { heading: "page", title: tr.t("WorkspaceShell.pages.preferences") },
        uiSettingsCard(
          h,
          uiSettingsRow(
            h,
            { label: tr.t("AccountSettings.language.label") },
            uiSelect(h, {
              ariaLabel: tr.t("AccountSettings.language.label"),
              items: [
                { label: "English", value: "en" },
                { label: "Français", value: "fr" },
              ],
              key: "account-language",
              onChange: (value) =>
                PreferencesMsg.ChangedLanguage({
                  language: value === "fr" ? "fr" : "en",
                }),
              onClose: () => PreferencesMsg.ClosedLanguage(),
              onOpen: () => PreferencesMsg.OpenedLanguage(),
              open: model.languageOpen,
              size: "sm",
              value: model.language,
              width: "fit",
            }),
          ),
        ),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// Account Profile, Legal / GDPR Disclosures & Account Closure (/settings/account)
// ---------------------------------------------------------------------------

const retryAccountPageCmd = Command.make(
  "AccountProfile/RetryReads",
  { args: Schema.Struct({ userId: Schema.String }) },
  ({ userId }) =>
    Effect.all(
      [
        AccessUI.Closure.invalidate({ key: UserId.make(userId) }),
        LegalUI.Connections.invalidate({ input: {} }),
      ],
      { concurrency: 1 },
    ).pipe(Effect.asVoid),
);

const AccountProfileMsg = UiSchema.TaggedEnum({
  ChangedConfirmEmail: { value: Schema.String },
  ClickedCancelClose: {},
  ClickedLoadMoreConnections: {},
  ClickedOpenClose: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  CloseFailed: { failure: AccessUI.CloseAccount.error },
  CloseRequested: {},
  SubmittedClose: {},
});

export const AccountProfilePage = Html.component({
  message: AccountProfileMsg,
  model: Schema.Struct({
    closing: Schema.Boolean,
    confirmEmail: Schema.String,
    confirmOpen: Schema.Boolean,
    failure: Schema.NullOr(AccessUI.CloseAccount.error),
    requested: Schema.Boolean,
  }),
  name: "AccountProfilePage",
  props: Schema.Struct({
    locale: LocaleSchema,
    user: SessionUserSchema,
    workspaceId: Schema.String,
  }),
  queries: {
    closure: {
      args: ({ props }) => ({ key: UserId.make(props.user.id) }),
      query: AccessUI.Closure,
    },
    connections: {
      args: () => ({ input: {} }),
      query: LegalUI.Connections,
    },
    workspaces: {
      args: () => ({ input: {} }),
      query: AccessUI.Workspaces,
    },
  },
}).make({
  init: () => ({
    closing: false,
    confirmEmail: "",
    confirmOpen: false,
    failure: null,
    requested: false,
  }),
  update: {
    ChangedConfirmEmail: ($, { value }) => $.evolve({ confirmEmail: value, failure: null }),
    ClickedCancelClose: ($) => $.evolve({ confirmEmail: "", confirmOpen: false, failure: null }),
    ClickedLoadMoreConnections: ($) => $.loadMore("connections"),
    ClickedOpenClose: ($) => $.evolve({ confirmEmail: "", confirmOpen: true, failure: null }),
    ClickedRetryCommand: ($, { commandId }) =>
      $.model.closing
        ? $.model
        : $.evolve({ closing: true, failure: null }).run(
            AccessUI.CloseAccount.make({
              commandId,
              input: { userId: UserId.make($.props.user.id) },
            }).pipe(
              Command.match({
                onFailure: (failure) => AccountProfileMsg.CloseFailed({ failure }),
                onSuccess: () => AccountProfileMsg.CloseRequested(),
              }),
            ),
          ),
    ClickedRetryRead: ($) =>
      $.run(retryAccountPageCmd.make({ userId: $.props.user.id }).pipe(Command.asNoop)),
    CloseFailed: ($, { failure }) => $.evolve({ closing: false, failure }),
    CloseRequested: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        closing: false,
        confirmEmail: "",
        confirmOpen: false,
        failure: null,
        requested: true,
      }).run(
        retryAccountPageCmd.make({ userId: $.props.user.id }).pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "account-close-requested",
          title: tr.t("AccountSettings.delete.deleted"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    SubmittedClose: ($) => {
      const matches =
        $.model.confirmEmail.trim().toLowerCase() === $.props.user.email.trim().toLowerCase();

      if ($.model.closing || !matches) {
        return $.model;
      }

      return $.evolve({ closing: true, failure: null }).run(
        AccessUI.CloseAccount.make({
          input: { userId: UserId.make($.props.user.id) },
        }).pipe(
          Command.match({
            onFailure: (failure) => AccountProfileMsg.CloseFailed({ failure }),
            onSuccess: () => AccountProfileMsg.CloseRequested(),
          }),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const locale = h.props.locale;

    const workspaceNames: Record<string, string> = Option.match(
      AsyncResult.value(h.queries.workspaces),
      {
        onNone: () => ({}),
        onSome: (list) =>
          Object.fromEntries(list.workspaces.map((w) => [w.workspaceId, w.name] as const)),
      },
    );

    const closureState = Option.match(AsyncResult.value(h.queries.closure), {
      onNone: () => null,
      onSome: (snapshot) => Option.getOrNull(snapshot.state),
    });

    const closingState = closingOf(closureState, workspaceNames);
    const isClosing =
      model.requested ||
      Option.match(closingState, {
        onNone: () => false,
        onSome: (c) => c._tag === "Closing",
      });
    const heldWorkspaces = Option.match(closingState, {
      onNone: () => [],
      onSome: (c) => (c._tag === "Held" ? c.workspaces : []),
    });

    const emailMatches =
      model.confirmEmail.trim().toLowerCase() === h.props.user.email.trim().toLowerCase();
    const connectionsFailure = readFailureOf(h.queries.connections);

    return uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        {
          description: tr.t("AccountSettings.description", { email: h.props.user.email }),
          heading: "page",
          title: tr.t("WorkspaceShell.pages.account"),
        },
        uiSettingsCard(
          h,
          uiSettingsRow(
            h,
            { label: tr.t("AccountSettings.profile.name") },
            h.span.class("text-ui text-foreground").children(h.props.user.name),
          ),
          uiSettingsRow(
            h,
            {
              description: tr.t("AccountSettings.profile.emailHint"),
              label: tr.t("AccountSettings.profile.email"),
            },
            h.span.class("text-ui text-foreground").children(h.props.user.email),
          ),
        ),
      ),
      uiSettingsGroup(
        h,
        {
          description: tr.t("AccountSettings.export.description"),
          title: tr.t("AccountSettings.export.title"),
        },
        uiSettingsCard(
          h,
          uiSettingsCardBody(
            h,
            h.div.class("flex flex-col gap-3").children(
              h.p.class("text-ui-xs text-ink-tertiary").children(
                tr.t("AccountSettings.legalHold.identification", {
                  accountYears: retentionPeriods.legalAccount.years,
                  identityYears: retentionPeriods.legalIdentity.years,
                }),
              ),
              h.div.class("flex flex-col gap-2").children(
                h.h3
                  .class("text-ui font-medium text-foreground")
                  .children(tr.t("AccountSettings.privacy.rightsTitle")),
                uiListFrame(
                  h,
                  ...dataRights.map((item) =>
                    h.div
                      .key(item.id)
                      .class("flex flex-col gap-1 px-4 py-3 text-ui-xs")
                      .children(
                        h.div
                          .class("flex flex-wrap items-center gap-2")
                          .children(
                            uiBadge(
                              h,
                              tr.t("AccountSettings.privacy.article", { article: item.article }),
                              "outline",
                            ),
                            h.span
                              .class("font-medium text-foreground")
                              .children(item.right[locale]),
                          ),
                        h.p.class("text-ink-tertiary").children(item.how[locale]),
                      ),
                  ),
                ),
              ),
              h.div.class("flex flex-col gap-2").children(
                h.h3
                  .class("text-ui font-medium text-foreground")
                  .children(tr.t("AccountSettings.privacy.recipientsTitle")),
                uiListFrame(
                  h,
                  ...recipientCategories.map((item, idx) =>
                    h.div
                      .key(`recipient-${String(idx)}`)
                      .class("px-4 py-2.5 text-ui-xs text-ink-muted")
                      .children(item.recipient[locale]),
                  ),
                ),
              ),
              uiAlert(h, {
                description: complaintRight[locale],
                title: tr.t("AccountSettings.privacy.complaintTitle"),
              }),
            ),
          ),
        ),
      ),
      uiSettingsGroup(
        h,
        {
          description: tr.t("AccountSettings.legalHold.exported"),
          title: tr.t("Staff.legal.answer.connections"),
        },
        Option.match(AsyncResult.value(h.queries.connections), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.connections)
              ? readFailureAlert(h, connectionsFailure, {
                  fallbackKey: "Refusals.generic",
                  locale,
                  onRetry: AccountProfileMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (page) =>
            h.div.class("flex flex-col gap-3").children(
              AsyncResult.isFailure(h.queries.connections) &&
                readFailureAlert(h, connectionsFailure, {
                  fallbackKey: "Refusals.generic",
                  locale,
                  onRetry: AccountProfileMsg.ClickedRetryRead(),
                  tr,
                  workspaceId: h.props.workspaceId,
                }),
              page.items.length === 0
                ? uiEmptyState(h, {
                    illustration: emptyChannelsIllustration(h),
                    title: tr.t("Staff.legal.answer.noConnections"),
                  })
                : uiListFrame(
                    h,
                    ...page.items.map((conn) =>
                      h.div
                        .key(conn.id)
                        .class(
                          "flex min-h-14 flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-ui-xs",
                        )
                        .children(
                          h.div.class("flex min-w-0 flex-1 flex-col gap-0.5").children(
                            h.div.class("flex flex-wrap items-center gap-2").children(
                              uiBadge(
                                h,
                                tr.t("Staff.legal.answer.signedInWith", {
                                  way: conn.signedInWith,
                                }),
                                "secondary",
                              ),
                              h.span
                                .class("font-mono text-foreground")
                                .children(conn.protocol.toUpperCase()),
                              conn.address !== null &&
                                h.span.class("font-mono text-ink-tertiary").children(conn.address),
                            ),
                          ),
                          h.span
                            .class("tabular-nums text-ink-tertiary")
                            .children(formatMediumDate(locale, conn.at)),
                        ),
                    ),
                  ),
              page.more._tag === "Available" &&
                h.div.class("flex justify-center").children(
                  uiButton(h, {
                    disabled: h.queries.connections.waiting,
                    onPress: AccountProfileMsg.ClickedLoadMoreConnections(),
                    variant: "outline",
                  }).children(tr.t("InboxList.showMore")),
                ),
            ),
        }),
      ),
      uiSettingsGroup(
        h,
        {
          description: tr.t("AccountSettings.delete.description"),
          title: tr.t("AccountSettings.delete.title"),
        },
        model.failure !== null &&
          settingsCommandFailureAlert(h, model.failure, {
            locale,
            onRetry: (commandId) => AccountProfileMsg.ClickedRetryCommand({ commandId }),
            tr,
            workspaceId: h.props.workspaceId,
          }),
        heldWorkspaces.length > 0 &&
          uiSettingsCard(
            h,
            uiSettingsCardBody(
              h,
              h.div.class("flex flex-col gap-2.5").children(
                uiAlert(h, {
                  description: tr.t("AccountSettings.delete.lastOwnerDescription"),
                  title: tr.t("AccountSettings.delete.lastOwnerTitle"),
                  variant: "destructive",
                }),
                uiListFrame(
                  h,
                  ...heldWorkspaces.map((ws) =>
                    h.div
                      .key(ws.workspaceId)
                      .class("flex items-center justify-between gap-2 px-4 py-2.5 text-ui")
                      .children(
                        h.span.class("font-medium text-foreground").children(ws.name),
                        uiLinkButton(h, {
                          href: localizePath(`/${ws.workspaceId}/settings/members`, locale),
                          size: "xs",
                          variant: "outline",
                        }).children(tr.t("WorkspaceShell.pages.members")),
                      ),
                  ),
                ),
              ),
            ),
          ),
        uiSettingsCard(
          h,
          isClosing
            ? uiSettingsCardBody(
                h,
                uiAlert(h, {
                  description: tr.t("AccountSettings.delete.deleted"),
                  title: tr.t("AccountSettings.delete.deleting"),
                }),
              )
            : !model.confirmOpen
              ? uiSettingsRow(
                  h,
                  {
                    description: tr.t("Settings.dangerZone"),
                    label: tr.t("AccountSettings.delete.title"),
                  },
                  uiButton(h, {
                    disabled: model.closing,
                    onPress: AccountProfileMsg.ClickedOpenClose(),
                    variant: "destructive",
                  }).children(tr.t("AccountSettings.delete.open")),
                )
              : uiSettingsCardBody(
                  h,
                  h.form
                    .on("submit", () => AccountProfileMsg.SubmittedClose(), {
                      preventDefault: true,
                    })
                    .class("flex flex-col gap-3")
                    .children(
                      h.p
                        .class("text-ui font-medium text-foreground")
                        .children(tr.t("AccountSettings.delete.confirmTitle")),
                      h.p
                        .class("text-ui-xs text-ink-tertiary")
                        .children(tr.t("AccountSettings.delete.closeDescription")),
                      h.div.class("flex flex-col gap-1").children(
                        h.label
                          .attr("for", "close-account-confirm-email")
                          .class(labelClasses)
                          .children(
                            tr.t("AccountSettings.delete.typeEmail", {
                              email: h.props.user.email,
                            }),
                          ),
                        uiInput(h, {
                          id: "close-account-confirm-email",
                          onUpdate: (value) => AccountProfileMsg.ChangedConfirmEmail({ value }),
                          placeholder: h.props.user.email,
                          required: true,
                          type: "email",
                          value: model.confirmEmail,
                        }),
                      ),
                      h.div.class("flex items-center justify-end gap-2").children(
                        uiButton(h, {
                          disabled: model.closing,
                          onPress: AccountProfileMsg.ClickedCancelClose(),
                          variant: "ghost",
                        }).children(tr.t("Settings.cancel")),
                        uiButton(h, {
                          disabled: model.closing || !emailMatches,
                          type: "submit",
                          variant: "destructive",
                        }).children(
                          model.closing
                            ? tr.t("AccountSettings.delete.deleting")
                            : tr.t("AccountSettings.delete.confirm"),
                        ),
                      ),
                    ),
                ),
        ),
      ),
    );
  },
});

export const renderAccountProfilePage = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly locale: "en" | "fr";
    readonly user: SessionUser;
    readonly workspaceId: string;
  },
) =>
  AccountProfilePage(h, {
    key: `account-profile-${options.user.id}`,
    props: {
      locale: options.locale,
      user: options.user,
      workspaceId: options.workspaceId,
    },
  });

const AccountSecuritySession = AuthSessionItemSchema;

const TwoFactorPhaseSchema = Schema.Literals([
  "idle",
  "enrolling",
  "verifying",
  "codes",
  "disabling",
]);

const extractTotpSecret = (uri: string): string => {
  try {
    const parsed = new URL(uri);

    return parsed.searchParams.get("secret") ?? uri;
  } catch {
    return uri;
  }
};

const AccountTwoFactorMsg = UiSchema.TaggedEnum({
  ChangedPassword: { value: Schema.Redacted(Schema.String) },
  ChangedTotpCode: { value: Schema.Redacted(Schema.String) },
  ClickedCancelTwoFactor: {},
  ClickedCopyRecoveryCodes: {},
  ClickedCopyTotpKey: {},
  ClickedDoneRecoveryCodes: {},
  ClickedStartDisableTwoFactor: {},
  ClickedStartEnableTwoFactor: {},
  SubmittedDisableTwoFactor: {},
  SubmittedEnableTwoFactor: {},
  SubmittedVerifyTotp: {},
  TwoFactorDisabled: {},
  TwoFactorEnrolled: {
    backupCodes: Schema.String.pipe(Schema.Redacted, Schema.Array),
    totpUri: Schema.Redacted(Schema.String),
  },
  TwoFactorFailed: { message: Schema.String },
  TwoFactorVerified: {},
});

const AccountSessionsErrorSchema = Schema.Struct({
  code: Schema.optionalKey(Schema.String),
  status: Schema.Finite,
});

const AccountSessionsMsg = UiSchema.TaggedEnum({
  ClickedRevokeOne: { id: Schema.String, token: Schema.Redacted(Schema.String) },
  ClickedRevokeOthers: {},
  ClickedSignInAgain: {},
  Loaded: {
    fresh: Schema.Boolean,
    sessions: Schema.Array(AccountSecuritySession),
  },
  RevokedOne: { id: Schema.String },
  RevokedOthers: {},
  RevokeFailed: { errorKey: Schema.String },
  RevokeOthersAnswered: { error: Schema.NullOr(AccountSessionsErrorSchema) },
});

const settleRevokeOthersCmd = Command.make(
  "AccountSecurity/SettleRevokeOthers",
  { args: Schema.Struct({ error: Schema.NullOr(AccountSessionsErrorSchema) }) },
  ({ error }) =>
    Effect.promise(async () => {
      let refusedReason: SettingsErrorKey = "unknown";
      let signedOut = false;

      await signOutOtherSessions({
        refused: (reason) => {
          refusedReason = reason;
        },
        revoke: async () => ({ error }),
        signedOut: () => {
          signedOut = true;
        },
      });

      return signedOut
        ? AccountSessionsMsg.RevokedOthers()
        : AccountSessionsMsg.RevokeFailed({ errorKey: refusedReason });
    }),
);

const refreshSessionCmd = Command.make("AccountSecurity/RefreshSession", {}, () =>
  CurrentSessionQuery.invalidate({}),
);

const signInAgainCmd = Command.make(
  "AccountSecurity/SignInAgain",
  { args: Schema.Struct({ next: Schema.String }) },
  ({ next }) =>
    Effect.sync(() => {
      loadAnew(`/login?next=${encodeURIComponent(next)}`);
    }),
);

// Secret-holding leaf for two-step verification so AccountSecurityPage and CurrentSessionQuery hydrate on SSR.
const AccountTwoFactorCard = Html.component({
  message: AccountTwoFactorMsg,
  model: Schema.Struct({
    backupCodes: Schema.String.pipe(Schema.Redacted, Schema.Array),
    password: Schema.Redacted(Schema.String),
    totpCode: Schema.Redacted(Schema.String),
    totpUri: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
    twoFactorBusy: Schema.Boolean,
    twoFactorError: Schema.NullOr(Schema.String),
    twoFactorOverride: Schema.NullOr(Schema.Boolean),
    twoFactorPhase: TwoFactorPhaseSchema,
  }),
  name: "AccountTwoFactorCard",
  props: Schema.Struct({
    initialEnabled: Schema.Boolean,
    locale: LocaleSchema,
  }),
}).make({
  init: () => ({
    backupCodes: [],
    password: Redacted.make(""),
    totpCode: Redacted.make(""),
    totpUri: null,
    twoFactorBusy: false,
    twoFactorError: null,
    twoFactorOverride: null,
    twoFactorPhase: "idle" as const,
  }),
  update: {
    ChangedPassword: ($, { value }) => $.evolve({ password: value, twoFactorError: null }),
    ChangedTotpCode: ($, { value }) => $.evolve({ totpCode: value, twoFactorError: null }),
    ClickedCancelTwoFactor: ($) =>
      $.evolve({
        backupCodes: [],
        password: Redacted.make(""),
        totpCode: Redacted.make(""),
        totpUri: null,
        twoFactorError: null,
        twoFactorPhase: "idle" as const,
      }),
    ClickedCopyRecoveryCodes: ($) => {
      const tr = createTranslator($.props.locale);
      const joined = $.model.backupCodes.map((c) => Redacted.value(c)).join("\n");

      return $.run(
        copySecretCmd.make({ secret: Redacted.make(joined) }).pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "recovery-codes-copied",
          title: tr.t("TwoStep.copied"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    ClickedCopyTotpKey: ($) => {
      if ($.model.totpUri === null) {
        return $.model;
      }

      const tr = createTranslator($.props.locale);
      const key = $.model.totpUri.pipe(Redacted.value, extractTotpSecret);

      return $.run(
        copySecretCmd.make({ secret: Redacted.make(key) }).pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "totp-key-copied",
          title: tr.t("TwoStep.copied"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    ClickedDoneRecoveryCodes: ($) =>
      $.evolve({
        backupCodes: [],
        totpUri: null,
        twoFactorPhase: "idle" as const,
      }),
    ClickedStartDisableTwoFactor: ($) =>
      $.evolve({
        password: Redacted.make(""),
        twoFactorError: null,
        twoFactorPhase: "disabling" as const,
      }),
    ClickedStartEnableTwoFactor: ($) =>
      $.evolve({
        password: Redacted.make(""),
        totpCode: Redacted.make(""),
        twoFactorError: null,
        twoFactorPhase: "enrolling" as const,
      }),
    SubmittedDisableTwoFactor: ($) =>
      $.model.twoFactorBusy || Redacted.value($.model.password).trim() === ""
        ? $.model
        : $.evolve({ twoFactorBusy: true, twoFactorError: null }).run(
            AuthDisableTwoFactorCommand.make({ password: $.model.password }).pipe(
              Command.match({
                onFailure: (error) =>
                  AccountTwoFactorMsg.TwoFactorFailed({
                    message: wordSettingsAuthError(error, createTranslator($.props.locale)),
                  }),
                onSuccess: () => AccountTwoFactorMsg.TwoFactorDisabled(),
              }),
            ),
          ),
    SubmittedEnableTwoFactor: ($) =>
      $.model.twoFactorBusy || Redacted.value($.model.password).trim() === ""
        ? $.model
        : $.evolve({ twoFactorBusy: true, twoFactorError: null }).run(
            AuthEnableTwoFactorCommand.make({ password: $.model.password }).pipe(
              Command.match({
                onFailure: (error) =>
                  AccountTwoFactorMsg.TwoFactorFailed({
                    message: wordSettingsAuthError(error, createTranslator($.props.locale)),
                  }),
                onSuccess: ({ backupCodes, totpUri }) =>
                  AccountTwoFactorMsg.TwoFactorEnrolled({ backupCodes, totpUri }),
              }),
            ),
          ),
    SubmittedVerifyTotp: ($) =>
      $.model.twoFactorBusy || Redacted.value($.model.totpCode).trim() === ""
        ? $.model
        : $.evolve({ twoFactorBusy: true, twoFactorError: null }).run(
            AuthVerifyTotpCommand.make({ code: $.model.totpCode }).pipe(
              Command.match({
                onFailure: (error) =>
                  AccountTwoFactorMsg.TwoFactorFailed({
                    message: wordSettingsAuthError(error, createTranslator($.props.locale)),
                  }),
                onSuccess: () => AccountTwoFactorMsg.TwoFactorVerified(),
              }),
            ),
          ),
    TwoFactorDisabled: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        backupCodes: [],
        password: Redacted.make(""),
        totpUri: null,
        twoFactorBusy: false,
        twoFactorError: null,
        twoFactorOverride: false,
        twoFactorPhase: "idle" as const,
      }).run(
        refreshSessionCmd.make().pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "two-factor-disabled",
          title: tr.t("TwoStep.turnedOff"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    TwoFactorEnrolled: ($, { backupCodes, totpUri }) =>
      $.evolve({
        backupCodes,
        password: Redacted.make(""),
        totpCode: Redacted.make(""),
        totpUri,
        twoFactorBusy: false,
        twoFactorError: null,
        twoFactorPhase: "verifying" as const,
      }),
    TwoFactorFailed: ($, { message }) =>
      $.evolve({ twoFactorBusy: false, twoFactorError: message }),
    TwoFactorVerified: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        totpCode: Redacted.make(""),
        twoFactorBusy: false,
        twoFactorError: null,
        twoFactorOverride: true,
        twoFactorPhase: $.model.backupCodes.length > 0 ? ("codes" as const) : ("idle" as const),
      }).run(
        refreshSessionCmd.make().pipe(Command.asNoop),
        ShowToastCommand.make({
          id: "two-factor-enabled",
          title: tr.t("TwoStep.turnedOn"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const twoFactorOn = model.twoFactorOverride ?? h.props.initialEnabled;

    return h.div.class("flex flex-col gap-3").children(
      model.twoFactorError !== null &&
        uiAlert(h, { description: model.twoFactorError, variant: "destructive" }),
      uiSettingsCard(
        h,
        model.twoFactorPhase === "idle" &&
          uiSettingsRow(
            h,
            {
              description: twoFactorOn ? tr.t("TwoStep.on") : tr.t("TwoStep.off"),
              label: tr.t("TwoStep.title"),
            },
            h.div.class("flex items-center gap-2").children(
              uiBadge(
                h,
                twoFactorOn ? tr.t("TwoStep.on") : tr.t("TwoStep.off"),
                twoFactorOn ? "secondary" : "outline",
              ),
              twoFactorOn
                ? uiButton(h, {
                    onPress: AccountTwoFactorMsg.ClickedStartDisableTwoFactor(),
                    variant: "outline",
                  }).children(tr.t("TwoStep.turnOff"))
                : uiButton(h, {
                    onPress: AccountTwoFactorMsg.ClickedStartEnableTwoFactor(),
                    variant: "brand",
                  }).children(tr.t("TwoStep.turnOn")),
            ),
          ),
        model.twoFactorPhase === "enrolling" &&
          uiSettingsCardBody(
            h,
            h.form
              .on("submit", () => AccountTwoFactorMsg.SubmittedEnableTwoFactor(), {
                preventDefault: true,
              })
              .class("flex flex-col gap-3")
              .children(
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "two-factor-password")
                    .class(labelClasses)
                    .children(tr.t("TwoStep.password")),
                  h.p.class("text-ui-xs text-ink-tertiary").children(tr.t("TwoStep.passwordHint")),
                  uiInput(h, {
                    id: "two-factor-password",
                    onUpdate: (value) =>
                      AccountTwoFactorMsg.ChangedPassword({ value: Redacted.make(value) }),
                    required: true,
                    type: "password",
                    value: Redacted.value(model.password),
                  }),
                ),
                h.div.class("flex items-center justify-end gap-2").children(
                  uiButton(h, {
                    disabled: model.twoFactorBusy,
                    onPress: AccountTwoFactorMsg.ClickedCancelTwoFactor(),
                    variant: "ghost",
                  }).children(tr.t("TwoStep.cancel")),
                  uiButton(h, {
                    disabled: model.twoFactorBusy || Redacted.value(model.password).trim() === "",
                    type: "submit",
                    variant: "brand",
                  }).children(
                    model.twoFactorBusy ? tr.t("TwoStep.pending") : tr.t("TwoStep.continue"),
                  ),
                ),
              ),
          ),
        model.twoFactorPhase === "verifying" &&
          uiSettingsCardBody(
            h,
            h.form
              .on("submit", () => AccountTwoFactorMsg.SubmittedVerifyTotp(), {
                preventDefault: true,
              })
              .class("flex flex-col gap-3")
              .children(
                h.p.class("text-ui text-ink-muted").children(tr.t("TwoStep.scan")),
                model.totpUri !== null &&
                  h.div
                    .class("flex justify-center py-2")
                    .children(qrCodeSvg(h, Redacted.value(model.totpUri), 180)),
                model.totpUri !== null &&
                  h.div.class("flex flex-col gap-1.5").children(
                    h.span.class(labelClasses).children(tr.t("TwoStep.key")),
                    h.div.class("flex items-center gap-2").children(
                      h.code
                        .class(
                          "hairline flex-1 rounded-lg bg-surface-3/60 px-3 py-1.5 font-mono text-ui-xs break-all text-foreground",
                        )
                        .children(model.totpUri.pipe(Redacted.value, extractTotpSecret)),
                      uiButton(h, {
                        onPress: AccountTwoFactorMsg.ClickedCopyTotpKey(),
                        size: "xs",
                        variant: "outline",
                      }).children(icon(h, Copy, "size-3.5"), tr.t("TwoStep.copy")),
                    ),
                  ),
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "two-factor-code")
                    .class(labelClasses)
                    .children(tr.t("TwoStep.enterCode")),
                  uiInput(h, {
                    id: "two-factor-code",
                    onUpdate: (value) =>
                      AccountTwoFactorMsg.ChangedTotpCode({ value: Redacted.make(value) }),
                    placeholder: "123456",
                    required: true,
                    type: "text",
                    value: Redacted.value(model.totpCode),
                  }),
                ),
                h.div.class("flex items-center justify-end gap-2").children(
                  uiButton(h, {
                    disabled: model.twoFactorBusy,
                    onPress: AccountTwoFactorMsg.ClickedCancelTwoFactor(),
                    variant: "ghost",
                  }).children(tr.t("TwoStep.cancel")),
                  uiButton(h, {
                    disabled: model.twoFactorBusy || Redacted.value(model.totpCode).trim() === "",
                    type: "submit",
                    variant: "brand",
                  }).children(
                    model.twoFactorBusy ? tr.t("TwoStep.verifying") : tr.t("TwoStep.verify"),
                  ),
                ),
              ),
          ),
        model.twoFactorPhase === "codes" &&
          uiSettingsCardBody(
            h,
            h.div.class("flex flex-col gap-3").children(
              h.p
                .class("text-ui font-medium text-foreground")
                .children(tr.t("TwoStep.recoveryTitle")),
              h.p.class("text-ui-xs text-ink-tertiary").children(tr.t("TwoStep.recoveryAbout")),
              h.div.class("grid grid-cols-2 gap-1.5").children(
                ...model.backupCodes.map((code, idx) =>
                  h.code
                    .key(`recovery-${String(idx)}`)
                    .class(
                      "hairline rounded-lg bg-surface-3/60 px-2.5 py-1.5 text-center font-mono text-ui-xs text-foreground",
                    )
                    .children(Redacted.value(code)),
                ),
              ),
              h.div.class("flex items-center justify-end gap-2").children(
                uiButton(h, {
                  onPress: AccountTwoFactorMsg.ClickedCopyRecoveryCodes(),
                  variant: "outline",
                }).children(icon(h, Copy, "size-3.5"), tr.t("TwoStep.copy")),
                uiButton(h, {
                  onPress: AccountTwoFactorMsg.ClickedDoneRecoveryCodes(),
                  variant: "brand",
                }).children(tr.t("TwoStep.recoverySaved")),
              ),
            ),
          ),
        model.twoFactorPhase === "disabling" &&
          uiSettingsCardBody(
            h,
            h.form
              .on("submit", () => AccountTwoFactorMsg.SubmittedDisableTwoFactor(), {
                preventDefault: true,
              })
              .class("flex flex-col gap-3")
              .children(
                h.p
                  .class("text-ui font-medium text-foreground")
                  .children(tr.t("TwoStep.turnOffTitle")),
                h.p.class("text-ui-xs text-ink-tertiary").children(tr.t("TwoStep.turnOffAbout")),
                h.div.class("flex flex-col gap-1").children(
                  h.label
                    .attr("for", "two-factor-disable-password")
                    .class(labelClasses)
                    .children(tr.t("TwoStep.password")),
                  uiInput(h, {
                    id: "two-factor-disable-password",
                    onUpdate: (value) =>
                      AccountTwoFactorMsg.ChangedPassword({ value: Redacted.make(value) }),
                    required: true,
                    type: "password",
                    value: Redacted.value(model.password),
                  }),
                ),
                h.div.class("flex items-center justify-end gap-2").children(
                  uiButton(h, {
                    disabled: model.twoFactorBusy,
                    onPress: AccountTwoFactorMsg.ClickedCancelTwoFactor(),
                    variant: "ghost",
                  }).children(tr.t("TwoStep.cancel")),
                  uiButton(h, {
                    disabled: model.twoFactorBusy || Redacted.value(model.password).trim() === "",
                    type: "submit",
                    variant: "destructive",
                  }).children(
                    model.twoFactorBusy ? tr.t("TwoStep.pending") : tr.t("TwoStep.turnOff"),
                  ),
                ),
              ),
          ),
      ),
    );
  },
});

// Secret-holding leaf for active device sessions so bearer tokens stay Redacted out of
// browser history and DevTools logs while AccountSecurityPage hydrates cleanly on SSR.
const AccountSessionsCard = Html.component({
  message: AccountSessionsMsg,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
    fresh: Schema.Boolean,
    loaded: Schema.Boolean,
    revoking: Schema.Boolean,
    sessions: Schema.Array(AccountSecuritySession),
  }),
  name: "AccountSessionsCard",
  props: Schema.Struct({
    locale: LocaleSchema,
    pathname: Schema.String,
  }),
}).make({
  init: ($) =>
    $.set({
      error: null,
      fresh: true,
      loaded: false,
      revoking: false,
      sessions: [],
    }).run(
      AuthListSessionsCommand.make({}).pipe(
        Command.map(({ fresh, sessions }) => AccountSessionsMsg.Loaded({ fresh, sessions })),
      ),
    ),
  update: {
    ClickedRevokeOne: ($, { id, token }) =>
      $.model.revoking
        ? $.model
        : $.evolve({ error: null, revoking: true }).run(
            AuthRevokeSessionCommand.make({ token }).pipe(
              Command.match({
                onFailure: (error) =>
                  AccountSessionsMsg.RevokeFailed({
                    errorKey: settingsErrorKey({ code: error.code, status: error.status ?? 0 }),
                  }),
                onSuccess: () => AccountSessionsMsg.RevokedOne({ id }),
              }),
            ),
          ),
    ClickedRevokeOthers: ($) =>
      $.model.revoking
        ? $.model
        : $.evolve({ error: null, revoking: true }).run(
            AuthRevokeOtherSessionsCommand.make({}).pipe(
              Command.match({
                onFailure: (error) =>
                  AccountSessionsMsg.RevokeOthersAnswered({
                    error: { code: error.code, status: error.status ?? 0 },
                  }),
                onSuccess: () => AccountSessionsMsg.RevokeOthersAnswered({ error: null }),
              }),
            ),
          ),
    ClickedSignInAgain: ($) =>
      $.run(signInAgainCmd.make({ next: $.props.pathname }).pipe(Command.asNoop)),
    Loaded: ($, { fresh, sessions }) => $.evolve({ fresh, loaded: true, sessions }),
    RevokedOne: ($, { id }) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        revoking: false,
        sessions: $.model.sessions.filter((s) => s.id !== id),
      }).run(
        ShowToastCommand.make({
          id: "session-revoked",
          title: tr.t("AccountSettings.sessions.revoked"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    RevokedOthers: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({ revoking: false }).run(
        AuthListSessionsCommand.make({}).pipe(
          Command.map(({ fresh, sessions }) => AccountSessionsMsg.Loaded({ fresh, sessions })),
        ),
        ShowToastCommand.make({
          id: "sessions-revoked",
          title: tr.t("AccountSettings.sessions.othersRevoked"),
          type: "success",
        }).pipe(Command.asNoop),
      );
    },
    RevokeFailed: ($, { errorKey }) => $.evolve({ error: errorKey, revoking: false }),
    RevokeOthersAnswered: ($, { error }) => $.run(settleRevokeOthersCmd.make({ error })),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-3").children(
      model.error !== null &&
        uiAlert(h, { description: tr.t(`Settings.errors.${model.error}`), variant: "destructive" }),
      uiSettingsCard(
        h,
        !model.loaded
          ? uiSettingsCardBody(h, uiSkeleton(h, "h-16 w-full"))
          : !model.fresh
            ? uiSettingsCardBody(
                h,
                h.div.class("flex flex-col gap-3").children(
                  h.p
                    .class("text-ui text-ink-tertiary")
                    .children(tr.t("AccountSettings.sessions.notFresh")),
                  h.div.class("flex flex-wrap items-center gap-2").children(
                    uiButton(h, {
                      onPress: AccountSessionsMsg.ClickedSignInAgain(),
                      variant: "brand",
                    }).children(tr.t("AccountSettings.sessions.signInAgain")),
                    uiButton(h, {
                      disabled: model.revoking,
                      onPress: AccountSessionsMsg.ClickedRevokeOthers(),
                      variant: "outline",
                    }).children(tr.t("AccountSettings.sessions.revokeOthers")),
                  ),
                ),
              )
            : h.div.class("flex flex-col").children(
                uiSettingsRow(
                  h,
                  { label: tr.t("AccountSettings.sessions.current") },
                  uiButton(h, {
                    disabled: model.revoking,
                    onPress: AccountSessionsMsg.ClickedRevokeOthers(),
                    variant: "outline",
                  }).children(tr.t("AccountSettings.sessions.revokeOthers")),
                ),
                ...model.sessions.map((s) => {
                  const deviceLabel = s.userAgent ?? tr.t("AccountSettings.sessions.unknownDevice");

                  return uiSettingsRow(
                    h,
                    { label: deviceLabel },
                    s.token !== null
                      ? uiButton(h, {
                          ariaLabel: tr.t("AccountSettings.sessions.revokeSession", {
                            device: deviceLabel,
                          }),
                          disabled: model.revoking,
                          onPress: AccountSessionsMsg.ClickedRevokeOne({
                            id: s.id,
                            token: s.token,
                          }),
                          size: "xs",
                          variant: "outline",
                        }).children(tr.t("AccountSettings.sessions.revoke"))
                      : uiBadge(h, tr.t("AccountSettings.sessions.current"), "secondary"),
                  ).key(s.id);
                }),
              ),
      ),
    );
  },
});

export const AccountSecurityPage = Html.component({
  message: Schema.Never,
  model: Schema.Null,
  name: "AccountSecurityPage",
  props: Schema.Struct({
    locale: LocaleSchema,
    pathname: Schema.String,
  }),
  queries: {
    session: {
      args: () => ({}),
      query: CurrentSessionQuery,
    },
  },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const sessionUser = Option.match(AsyncResult.value(h.queries.session), {
      onNone: () => null,
      onSome: (s) => s.user,
    });
    const twoFactorOn = sessionUser?.twoFactorEnabled ?? false;

    return uiSettingsPage(
      h,
      uiSettingsTitle(h, { title: tr.t("WorkspaceShell.pages.accountSecurity") }),
      h.div.class("contents").children(
        uiSettingsGroup(
          h,
          {
            description: tr.t("TwoStep.about"),
            title: tr.t("TwoStep.title"),
          },
          AccountTwoFactorCard(h, {
            key: "account-two-factor-card",
            props: {
              initialEnabled: twoFactorOn,
              locale: h.props.locale,
            },
          }),
        ),
        uiSettingsGroup(
          h,
          {
            description: tr.t("AccountSettings.sessions.description"),
            title: tr.t("AccountSettings.sessions.title"),
          },
          AccountSessionsCard(h, {
            key: "account-sessions-card",
            props: {
              locale: h.props.locale,
              pathname: h.props.pathname,
            },
          }),
        ),
      ),
    );
  },
});
