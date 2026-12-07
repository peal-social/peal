import { Effect, Layer, Schema } from "effect";
import { HttpClient } from "effect/http";
import { Command } from "effect/ui";
import { setActiveWorkspaceEffect } from "#auth/active-workspace.ts";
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
import { BrowserStorage } from "#browser/storage.ts";

const LocaleSchema = Schema.Literals(["en", "fr"]);

/** Signs in with email + redacted password and notifies sibling tabs when a session starts. */
export class AuthSignInCommand extends Command.Service<AuthSignInCommand>()("peal/Auth/SignIn", {
  args: Schema.Struct({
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

      return ({ email, password }) =>
        auth
          .signInEmail({ email, password })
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
    email: Schema.String,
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

      return ({ callbackURL, email, name, password }) =>
        auth
          .signUpEmail({ callbackURL, email, name, password })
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
      email: Schema.String,
      redirectTo: Schema.String,
    }),
    success: Schema.Void,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;

      return ({ email, redirectTo }) =>
        auth.requestPasswordReset({ email, redirectTo }).pipe(Effect.ignore);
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

/** Combined Effect UI layer for all Better Auth `Command.Service`s. */
export const AuthCommandsLayer = Layer.mergeAll(
  AuthSignInCommand.layer,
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
);
