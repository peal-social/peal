import { Effect, Layer, Option, Schema } from "effect";
import { HttpClient } from "effect/http";
import { Command } from "effect/ui";
import { setActiveWorkspaceEffect } from "#auth/active-workspace.ts";
import { makeChooseWorkspace } from "#auth/choose-workspace.ts";
import { consentAnswer } from "#auth/consent-scopes.ts";
import {
  AuthError,
  AuthService,
  AuthSessionsListSchema,
  ConfirmationResultSchema,
  SignInOutcomeSchema,
  SignUpOutcomeSchema,
  TwoFactorEnrolledSchema,
} from "#auth/service.ts";
import { tellOtherTabsEffect } from "#auth/session-news.ts";
import { expectSignIn, forgetSignIn } from "#auth/sign-in-arrival.ts";
import {
  SignedOutNoticeSchema,
  tabStorage,
  takeSignedOutNoticeEffect,
} from "#auth/signed-out-notice.ts";
import { BrowserStorage } from "#browser/storage.ts";

const LocaleSchema = Schema.Literals(["en", "fr"]);

/** Signs in with email + redacted password and notifies sibling tabs when a session starts. */
export class AuthSignInCommand extends Command.Service<AuthSignInCommand>()("peal/Auth/SignIn", {
  args: Schema.Struct({
    captchaToken: Schema.optionalKey(Schema.String),
    email: Schema.String,
    password: Schema.Redacted(Schema.String),
  }),
  error: AuthError,
  success: SignInOutcomeSchema,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;
      const storage = yield* BrowserStorage;

      return ({ captchaToken, email, password }) =>
        auth
          .signInEmail({
            ...(captchaToken === undefined ? {} : { captchaToken }),
            email,
            password,
          })
          .pipe(
            Effect.tap((outcome) =>
              outcome._tag === "SignedIn" && outcome.userId !== null
                ? tellOtherTabsEffect({ kind: "signedIn", userId: outcome.userId }).pipe(
                    Effect.provideService(BrowserStorage, storage),
                  )
                : Effect.void,
            ),
          );
    }),
  );
}

/** Starts a Google/OIDC provider sign-in, marking sign-in arrival for sibling tabs. */
export class AuthSignInProviderCommand extends Command.Service<AuthSignInProviderCommand>()(
  "peal/Auth/SignInProvider",
  {
    args: Schema.Struct({
      callbackURL: Schema.String,
      errorCallbackURL: Schema.String,
      invitationId: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
      newUserCallbackURL: Schema.optionalKey(Schema.String),
      providerId: Schema.Literals(["google", "oidc"]),
      requestSignUp: Schema.optionalKey(Schema.Boolean),
    }),
    error: AuthError,
    success: Schema.Struct({ redirectUrl: Schema.String }),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;

      return (input) =>
        Effect.sync(() => {
          Option.map(tabStorage(), expectSignIn);
        }).pipe(
          Effect.flatMap(() => auth.signInWithProvider(input)),
          Effect.tapError(() =>
            Effect.sync(() => {
              Option.map(tabStorage(), forgetSignIn);
            }),
          ),
        );
    }),
  );
}

/** Verifies a redacted TOTP code (during sign-in or 2FA enrollment). */
export class AuthVerifyTotpCommand extends Command.Service<AuthVerifyTotpCommand>()(
  "peal/Auth/VerifyTotp",
  {
    args: Schema.Struct({
      code: Schema.Redacted(Schema.String),
      notifyTabs: Schema.optionalKey(Schema.Boolean),
      trustDevice: Schema.optionalKey(Schema.Boolean),
    }),
    error: AuthError,
    success: Schema.Struct({
      redirectUrl: Schema.optionalKey(Schema.String),
      userId: Schema.NullOr(Schema.String),
    }),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;
      const storage = yield* BrowserStorage;

      return ({ code, notifyTabs, trustDevice }) =>
        auth
          .verifyTotp({
            code,
            ...(trustDevice === undefined ? {} : { trustDevice }),
          })
          .pipe(
            Effect.tap(({ userId }) =>
              notifyTabs === true && userId !== null
                ? tellOtherTabsEffect({ kind: "signedIn", userId }).pipe(
                    Effect.provideService(BrowserStorage, storage),
                  )
                : Effect.void,
            ),
          );
    }),
  );
}

/** Signs up with email + redacted password and notifies sibling tabs when auto-signed-in. */
export class AuthSignUpCommand extends Command.Service<AuthSignUpCommand>()("peal/Auth/SignUp", {
  args: Schema.Struct({
    callbackURL: Schema.String,
    captchaToken: Schema.optionalKey(Schema.String),
    email: Schema.String,
    invitationId: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    name: Schema.String,
    password: Schema.Redacted(Schema.String),
  }),
  error: AuthError,
  success: SignUpOutcomeSchema,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;
      const storage = yield* BrowserStorage;

      return ({ callbackURL, captchaToken, email, invitationId, name, password }) =>
        auth
          .signUpEmail({
            callbackURL,
            ...(captchaToken === undefined ? {} : { captchaToken }),
            email,
            ...(invitationId === undefined ? {} : { invitationId }),
            name,
            password,
          })
          .pipe(
            Effect.tap((outcome) =>
              outcome._tag === "SignedIn" && outcome.userId !== null
                ? tellOtherTabsEffect({ kind: "signedIn", userId: outcome.userId }).pipe(
                    Effect.provideService(BrowserStorage, storage),
                  )
                : Effect.void,
            ),
          );
    }),
  );
}

/** Confirms an emailed address token via Better Auth. */
export class AuthConfirmEmailCommand extends Command.Service<AuthConfirmEmailCommand>()(
  "peal/Auth/ConfirmEmail",
  {
    args: Schema.Struct({
      token: Schema.Redacted(Schema.String),
    }),
    success: ConfirmationResultSchema,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;

      return ({ token }) => auth.confirmEmail({ token });
    }),
  );
}

/** Requests a password reset email; always resolves cleanly to avoid account enumeration. */
export class AuthRequestPasswordResetCommand extends Command.Service<AuthRequestPasswordResetCommand>()(
  "peal/Auth/RequestPasswordReset",
  {
    args: Schema.Struct({
      captchaToken: Schema.optionalKey(Schema.String),
      email: Schema.String,
      redirectTo: Schema.String,
    }),
    success: Schema.Void,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;

      return ({ captchaToken, email, redirectTo }) =>
        auth
          .requestPasswordReset({
            ...(captchaToken === undefined ? {} : { captchaToken }),
            email,
            redirectTo,
          })
          .pipe(Effect.ignore);
    }),
  );
}

/** Resets a password using a redacted reset token and redacted new password. */
export class AuthResetPasswordCommand extends Command.Service<AuthResetPasswordCommand>()(
  "peal/Auth/ResetPassword",
  {
    args: Schema.Struct({
      newPassword: Schema.Redacted(Schema.String),
      token: Schema.Redacted(Schema.String),
    }),
    error: AuthError,
    success: Schema.Void,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;

      return ({ newPassword, token }) => auth.resetPassword({ newPassword, token });
    }),
  );
}

/** Approves an RFC 8628 CLI device authorization code through Better Auth. */
export class AuthApproveDeviceCommand extends Command.Service<AuthApproveDeviceCommand>()(
  "peal/Auth/ApproveDevice",
  {
    args: Schema.Struct({ userCode: Schema.Redacted(Schema.String) }),
    error: AuthError,
    success: Schema.Void,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;

      return ({ userCode }) => auth.approveDevice({ userCode });
    }),
  );
}

/** Accepts a workspace invitation via the authenticated session. */
export class AuthAcceptInvitationCommand extends Command.Service<AuthAcceptInvitationCommand>()(
  "peal/Auth/AcceptInvitation",
  {
    args: Schema.Struct({ id: Schema.String }),
    error: AuthError,
    success: Schema.Void,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;

      return ({ id }) => auth.acceptInvitation({ id });
    }),
  );
}

/** Persists the user's preferred language on their Better Auth user record. */
export class AuthUpdateLocaleCommand extends Command.Service<AuthUpdateLocaleCommand>()(
  "peal/Auth/UpdateLocale",
  {
    args: Schema.Struct({ locale: LocaleSchema }),
    success: Schema.Void,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;

      return ({ locale }) => auth.updateLocale({ locale }).pipe(Effect.ignore);
    }),
  );
}

/** Lists active sessions for the current user (keeping session tokens redacted). */
export class AuthListSessionsCommand extends Command.Service<AuthListSessionsCommand>()(
  "peal/Auth/ListSessions",
  {
    args: Schema.Struct({}),
    success: AuthSessionsListSchema,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;

      return () =>
        auth.listSessions.pipe(Effect.orElseSucceed(() => ({ fresh: true, sessions: [] })));
    }),
  );
}

/** Revokes all sessions except the current one. */
export class AuthRevokeOtherSessionsCommand extends Command.Service<AuthRevokeOtherSessionsCommand>()(
  "peal/Auth/RevokeOtherSessions",
  {
    args: Schema.Struct({}),
    error: AuthError,
    success: Schema.Void,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;

      return () => auth.revokeOtherSessions;
    }),
  );
}

/** Revokes a single session by its redacted bearer token. */
export class AuthRevokeSessionCommand extends Command.Service<AuthRevokeSessionCommand>()(
  "peal/Auth/RevokeSession",
  {
    args: Schema.Struct({ token: Schema.Redacted(Schema.String) }),
    error: AuthError,
    success: Schema.Void,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;

      return ({ token }) => auth.revokeSession({ token });
    }),
  );
}

/** Enrolls two-factor authentication, returning redacted TOTP URI and backup codes. */
export class AuthEnableTwoFactorCommand extends Command.Service<AuthEnableTwoFactorCommand>()(
  "peal/Auth/EnableTwoFactor",
  {
    args: Schema.Struct({ password: Schema.Redacted(Schema.String) }),
    error: AuthError,
    success: TwoFactorEnrolledSchema,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;

      return ({ password }) => auth.enableTwoFactor({ password });
    }),
  );
}

/** Disables two-factor authentication after confirming the redacted password. */
export class AuthDisableTwoFactorCommand extends Command.Service<AuthDisableTwoFactorCommand>()(
  "peal/Auth/DisableTwoFactor",
  {
    args: Schema.Struct({ password: Schema.Redacted(Schema.String) }),
    error: AuthError,
    success: Schema.Void,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;

      return ({ password }) => auth.disableTwoFactor({ password });
    }),
  );
}

/**
 * Sets the active workspace for the OAuth session and resumes Better Auth's
 * `oauth2.continue` flow in a single Effect pipeline.
 */
export class AuthOAuthContinueCommand extends Command.Service<AuthOAuthContinueCommand>()(
  "peal/Auth/OAuthContinue",
  {
    args: Schema.Struct({ workspaceId: Schema.String }),
    error: AuthError,
    success: Schema.Struct({ redirectUri: Schema.NullOr(Schema.String) }),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;
      const http = yield* HttpClient.HttpClient;

      return ({ workspaceId }) =>
        Effect.gen(function* pickAndContinue() {
          const active = yield* setActiveWorkspaceEffect(workspaceId).pipe(
            Effect.provideService(HttpClient.HttpClient, http),
          );

          if (active.error !== null) {
            return yield* AuthError.make({
              code: active.error.code ?? "SET_ACTIVE_FAILED",
              message: `Could not select workspace (${String(active.error.status)}).`,
              status: active.error.status,
            });
          }

          return yield* auth.oauth2Continue({ selected: true });
        });
    }),
  );
}

export interface AnswerOAuthConsentInput {
  readonly accept: boolean;
  readonly activeWorkspaceId: string | null;
  readonly allowAds: boolean;
  readonly allowPublishing: boolean;
  readonly scopes: readonly string[];
}

/**
 * Re-pins the displayed workspace when allowing consent, then posts the OAuth
 * consent decision to Better Auth — all within Effect with zero `Effect.runPromise`.
 */
export const answerOAuthConsentEffect = ({
  accept,
  activeWorkspaceId,
  allowAds,
  allowPublishing,
  scopes,
}: AnswerOAuthConsentInput): Effect.Effect<
  { readonly redirectUrl?: string; readonly redirected: boolean },
  AuthError,
  AuthService | HttpClient.HttpClient
> =>
  Effect.gen(function* answerConsent() {
    const auth = yield* AuthService;
    const payload = accept
      ? consentAnswer(scopes, { ads: allowAds, publishing: allowPublishing })
      : ({ accept: false } as const);

    if (payload.accept && activeWorkspaceId !== null) {
      const active = yield* setActiveWorkspaceEffect(activeWorkspaceId);

      if (active.error !== null) {
        return yield* AuthError.make({
          code: active.error.code ?? "SET_ACTIVE_FAILED",
          message: "Could not complete authorization.",
          status: active.error.status,
        });
      }
    }

    const result = yield* auth.oauth2Consent(payload);

    if (!result.redirected) {
      return yield* AuthError.make({
        code: "OAUTH_CONSENT_FAILED",
        message: "Could not complete authorization.",
      });
    }

    return result;
  });

/**
 * Re-pins the displayed workspace when allowing consent, then posts the OAuth
 * consent decision to Better Auth — all within Effect with zero `Effect.runPromise`.
 */
export class AuthOAuthConsentCommand extends Command.Service<AuthOAuthConsentCommand>()(
  "peal/Auth/OAuthConsent",
  {
    args: Schema.Struct({
      accept: Schema.Boolean,
      activeWorkspaceId: Schema.NullOr(Schema.String),
      allowAds: Schema.Boolean,
      allowPublishing: Schema.Boolean,
      scopes: Schema.Array(Schema.String),
    }),
    error: AuthError,
    success: Schema.Struct({
      redirectUrl: Schema.optionalKey(Schema.String),
      redirected: Schema.Boolean,
    }),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;
      const http = yield* HttpClient.HttpClient;

      return (input) =>
        answerOAuthConsentEffect(input).pipe(
          Effect.provideService(AuthService, auth),
          Effect.provideService(HttpClient.HttpClient, http),
        );
    }),
  );
}

/** Consumes any one-shot signed-out notice (e.g. `accountDeleted`) stored across sign-out reload. */
export class TakeSignedOutNoticeCommand extends Command.Service<TakeSignedOutNoticeCommand>()(
  "peal/Auth/TakeSignedOutNotice",
  {
    args: Schema.Struct({}),
    success: Schema.NullOr(SignedOutNoticeSchema),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const storage = yield* BrowserStorage;

      return () =>
        takeSignedOutNoticeEffect.pipe(
          Effect.map(Option.getOrNull),
          Effect.provideService(BrowserStorage, storage),
        );
    }),
  );
}

/** Updates the Better Auth session's active workspace in the background without blocking navigation. */
export class SetActiveWorkspaceCommand extends Command.Service<SetActiveWorkspaceCommand>()(
  "peal/Auth/SetActiveWorkspace",
  {
    args: Schema.Struct({ workspaceId: Schema.String }),
    success: Schema.Void,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const ctx = yield* Effect.context<HttpClient.HttpClient>();
      const runWith = Effect.runPromiseWith(ctx);

      return ({ workspaceId }) =>
        Effect.promise(() => {
          const choose = makeChooseWorkspace({
            report: () => {},
            setActive: (id) => runWith(setActiveWorkspaceEffect(id)),
          });

          return choose(workspaceId);
        });
    }),
  );
}

/** Combined Effect UI layer for all Better Auth `Command.Service`s. */
export const AuthCommandsLayer = Layer.mergeAll(
  AuthSignInCommand.layer,
  AuthSignInProviderCommand.layer,
  AuthVerifyTotpCommand.layer,
  AuthSignUpCommand.layer,
  AuthConfirmEmailCommand.layer,
  AuthRequestPasswordResetCommand.layer,
  AuthResetPasswordCommand.layer,
  AuthApproveDeviceCommand.layer,
  AuthAcceptInvitationCommand.layer,
  AuthUpdateLocaleCommand.layer,
  AuthListSessionsCommand.layer,
  AuthRevokeOtherSessionsCommand.layer,
  AuthRevokeSessionCommand.layer,
  AuthEnableTwoFactorCommand.layer,
  AuthDisableTwoFactorCommand.layer,
  AuthOAuthContinueCommand.layer,
  AuthOAuthConsentCommand.layer,
  TakeSignedOutNoticeCommand.layer,
  SetActiveWorkspaceCommand.layer,
);
