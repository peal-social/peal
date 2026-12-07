import { Context, Effect, Layer, Option, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { authClient } from "#auth/client.ts";
import type { ConsentAnswer } from "#auth/consent-scopes.ts";
import { confirmationResultOf } from "#auth/email-confirmation.ts";
import type { ConfirmationResult } from "#auth/email-confirmation.ts";
import { isOAuthRedirect } from "#auth/oauth-redirect.ts";

/** Typed failure returned by `AuthService` operations. */
export class AuthError extends Schema.TaggedError<AuthError>()("AuthError", {
  code: Schema.String,
  message: Schema.String,
  status: Schema.optionalKey(Schema.Number),
}) {}

export const SignInOutcomeSchema = Schema.Union([
  Schema.TaggedStruct("TwoFactorRequired", {}),
  Schema.TaggedStruct("SignedIn", { userId: Schema.NullOr(Schema.String) }),
]);

export type SignInOutcome = typeof SignInOutcomeSchema.Type;

export const SignUpOutcomeSchema = Schema.Union([
  Schema.TaggedStruct("SignedIn", { userId: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct("NeedsConfirmation", {}),
]);

export type SignUpOutcome = typeof SignUpOutcomeSchema.Type;

export const ConfirmationResultSchema = Schema.Literals([
  "expired",
  "failed",
  "invalid",
  "signedIn",
]);

export const AuthSessionItemSchema = Schema.Struct({
  id: Schema.String,
  token: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
  userAgent: Schema.NullOr(Schema.String),
});

export type AuthSessionItem = typeof AuthSessionItemSchema.Type;

export const AuthSessionsListSchema = Schema.Struct({
  fresh: Schema.Boolean,
  sessions: Schema.Array(AuthSessionItemSchema),
});

export type AuthSessionsList = typeof AuthSessionsListSchema.Type;

export const TwoFactorEnrolledSchema = Schema.Struct({
  backupCodes: Schema.String.pipe(Schema.Redacted, Schema.Array),
  totpUri: Schema.Redacted(Schema.String),
});

export type TwoFactorEnrolled = typeof TwoFactorEnrolledSchema.Type;

const SignInDataSchema = Schema.Struct({
  twoFactorRedirect: Schema.optionalKey(Schema.Boolean),
  user: Schema.Struct({
    id: Schema.optionalKey(Schema.String),
  }).pipe(Schema.NullOr, Schema.optionalKey),
});

const SignUpDataSchema = Schema.Struct({
  token: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  user: Schema.Struct({
    id: Schema.optionalKey(Schema.String),
  }).pipe(Schema.NullOr, Schema.optionalKey),
});

const OAuthContinueDataSchema = Schema.Struct({
  redirect_uri: Schema.optionalKey(Schema.String),
});

const decodeSignInData = Schema.decodeUnknownOption(SignInDataSchema);
const decodeSignUpData = Schema.decodeUnknownOption(SignUpDataSchema);
const decodeOAuthContinueData = Schema.decodeUnknownOption(OAuthContinueDataSchema);

const toAuthError = (
  error:
    | {
        readonly code?: string | undefined;
        readonly message?: string | undefined;
        readonly status?: number | undefined;
      }
    | null
    | undefined,
  fallbackCode: string,
  fallbackMessage = fallbackCode,
): AuthError =>
  AuthError.make({
    code: error?.code ?? error?.message ?? fallbackCode,
    message: error?.message ?? error?.code ?? fallbackMessage,
    ...(typeof error?.status === "number" ? { status: error.status } : {}),
  });

const fromUnknownCause = (cause: unknown, fallbackCode: string): AuthError =>
  AuthError.make({
    code: fallbackCode,
    message: cause instanceof Error ? cause.message : fallbackCode,
  });

export interface AuthServiceShape {
  readonly acceptInvitation: (input: { readonly id: string }) => Effect.Effect<void, AuthError>;
  readonly confirmEmail: (input: {
    readonly token: Redacted.Redacted<string>;
  }) => Effect.Effect<ConfirmationResult>;
  readonly disableTwoFactor: (input: {
    readonly password: Redacted.Redacted<string>;
  }) => Effect.Effect<void, AuthError>;
  readonly enableTwoFactor: (input: {
    readonly password: Redacted.Redacted<string>;
  }) => Effect.Effect<TwoFactorEnrolled, AuthError>;
  readonly listSessions: Effect.Effect<AuthSessionsList, AuthError>;
  readonly oauth2Consent: (
    payload: ConsentAnswer | { readonly accept: false },
  ) => Effect.Effect<{ readonly redirected: boolean }, AuthError>;
  readonly oauth2Continue: (input: {
    readonly selected: boolean;
  }) => Effect.Effect<{ readonly redirectUri: string | null }, AuthError>;
  readonly requestPasswordReset: (input: {
    readonly email: string;
    readonly redirectTo: string;
  }) => Effect.Effect<void, AuthError>;
  readonly resetPassword: (input: {
    readonly newPassword: Redacted.Redacted<string>;
    readonly token: Redacted.Redacted<string>;
  }) => Effect.Effect<void, AuthError>;
  readonly revokeOtherSessions: Effect.Effect<void, AuthError>;
  readonly revokeSession: (input: {
    readonly token: Redacted.Redacted<string>;
  }) => Effect.Effect<void, AuthError>;
  readonly signInEmail: (input: {
    readonly email: string;
    readonly password: Redacted.Redacted<string>;
  }) => Effect.Effect<SignInOutcome, AuthError>;
  readonly signOut: Effect.Effect<void, AuthError>;
  readonly signUpEmail: (input: {
    readonly callbackURL: string;
    readonly email: string;
    readonly name: string;
    readonly password: Redacted.Redacted<string>;
  }) => Effect.Effect<SignUpOutcome, AuthError>;
  readonly updateLocale: (input: {
    readonly locale: "en" | "fr";
  }) => Effect.Effect<void, AuthError>;
  readonly verifyTotp: (input: {
    readonly code: Redacted.Redacted<string>;
    readonly trustDevice?: boolean;
  }) => Effect.Effect<{ readonly userId: string | null }, AuthError>;
}

const ssrUnavailable = AuthError.make({
  code: "SSR_UNAVAILABLE",
  message: "Interactive auth calls are unavailable during server rendering.",
});

const defaultSsrService: AuthServiceShape = {
  acceptInvitation: () => Effect.fail(ssrUnavailable),
  confirmEmail: () => Effect.succeed("failed"),
  disableTwoFactor: () => Effect.fail(ssrUnavailable),
  enableTwoFactor: () => Effect.fail(ssrUnavailable),
  listSessions: Effect.fail(ssrUnavailable),
  oauth2Consent: () => Effect.fail(ssrUnavailable),
  oauth2Continue: () => Effect.fail(ssrUnavailable),
  requestPasswordReset: () => Effect.fail(ssrUnavailable),
  resetPassword: () => Effect.fail(ssrUnavailable),
  revokeOtherSessions: Effect.fail(ssrUnavailable),
  revokeSession: () => Effect.fail(ssrUnavailable),
  signInEmail: () => Effect.fail(ssrUnavailable),
  signOut: Effect.void,
  signUpEmail: () => Effect.fail(ssrUnavailable),
  updateLocale: () => Effect.fail(ssrUnavailable),
  verifyTotp: () => Effect.fail(ssrUnavailable),
};

/**
 * Typed Effect service encapsulating all Better Auth browser flows with strict
 * `Schema.Redacted` handling on passwords, TOTP/backup codes, tokens, and
 * session bearers.
 */
export class AuthService extends Context.Service<AuthService, AuthServiceShape>()(
  "@peal/web/AuthService",
) {
  /** Live browser layer backed by the React-free Better Auth client and Effect `HttpClient`. */
  static readonly liveLayer = Layer.effect(
    AuthService,
    Effect.gen(function* makeLiveAuth() {
      const http = yield* HttpClient.HttpClient;

      return {
        acceptInvitation: ({ id }) =>
          http
            .execute(HttpClientRequest.post(`/api/invitations/${encodeURIComponent(id)}/accept`))
            .pipe(
              Effect.mapError((cause) => fromUnknownCause(cause, "ACCEPT_FAILED")),
              Effect.flatMap((res) =>
                res.status >= 200 && res.status < 300
                  ? Effect.void
                  : Effect.fail(
                      AuthError.make({
                        code: "ACCEPT_FAILED",
                        message: "Could not accept invitation.",
                        status: res.status,
                      }),
                    ),
              ),
            ),

        confirmEmail: ({ token }) =>
          Effect.tryPromise({
            catch: () => "failed" as const,
            try: async () => {
              const res = await authClient.$fetch("/confirm-email", {
                body: { token: Redacted.value(token) },
                method: "POST",
              });

              return confirmationResultOf(res);
            },
          }).pipe(Effect.orElseSucceed((): ConfirmationResult => "failed")),

        disableTwoFactor: ({ password }) =>
          Effect.tryPromise({
            catch: (cause) => fromUnknownCause(cause, "Failed"),
            try: () =>
              authClient.twoFactor.disable({
                password: Redacted.value(password),
              }),
          }).pipe(
            Effect.flatMap((res) =>
              res.error ? Effect.fail(toAuthError(res.error, "Failed")) : Effect.void,
            ),
          ),

        enableTwoFactor: ({ password }) =>
          Effect.tryPromise({
            catch: (cause) => fromUnknownCause(cause, "Failed"),
            try: () =>
              authClient.twoFactor.enable({
                password: Redacted.value(password),
              }),
          }).pipe(
            Effect.flatMap((res) => {
              if (res.error || !res.data || !("totpURI" in res.data)) {
                return Effect.fail(toAuthError(res.error, "Failed"));
              }

              return Effect.succeed({
                backupCodes: res.data.backupCodes.map((code) => Redacted.make(code)),
                totpUri: Redacted.make(res.data.totpURI),
              });
            }),
          ),

        listSessions: Effect.tryPromise({
          catch: (cause) => fromUnknownCause(cause, "Failed"),
          try: () => authClient.listSessions(),
        }).pipe(
          Effect.map((res) => {
            if (res.error) {
              const code = String(res.error.code ?? "").toUpperCase();
              const fresh = !(
                res.error.status === 403 ||
                code.includes("FRESH") ||
                String(res.error.message ?? "")
                  .toLowerCase()
                  .includes("fresh")
              );

              return { fresh, sessions: [] };
            }

            const sessions: AuthSessionItem[] = Array.isArray(res.data)
              ? res.data.map((s) => ({
                  id: String(s.id ?? ""),
                  token: typeof s.token === "string" ? Redacted.make(s.token) : null,
                  userAgent: typeof s.userAgent === "string" ? s.userAgent : null,
                }))
              : [];

            return { fresh: true, sessions };
          }),
        ),

        oauth2Consent: (payload) =>
          Effect.tryPromise({
            catch: (cause) => fromUnknownCause(cause, "OAUTH_CONSENT_FAILED"),
            try: () => authClient.oauth2.consent(payload),
          }).pipe(
            Effect.flatMap((res) =>
              res.error !== null && res.error !== undefined
                ? Effect.fail(toAuthError(res.error, "OAUTH_CONSENT_FAILED"))
                : Effect.succeed({ redirected: isOAuthRedirect(res.data) }),
            ),
          ),

        oauth2Continue: ({ selected }) =>
          Effect.tryPromise({
            catch: (cause) => fromUnknownCause(cause, "OAUTH_CONTINUE_FAILED"),
            try: () => authClient.oauth2.continue({ selected }),
          }).pipe(
            Effect.flatMap((res) => {
              if (res.error !== null && res.error !== undefined) {
                return Effect.fail(toAuthError(res.error, "OAUTH_CONTINUE_FAILED"));
              }

              const parsed = decodeOAuthContinueData(res.data);

              return Effect.succeed({
                redirectUri: Option.match(parsed, {
                  onNone: () => null,
                  onSome: (data) => data.redirect_uri ?? null,
                }),
              });
            }),
          ),

        requestPasswordReset: ({ email, redirectTo }) =>
          http
            .execute(
              HttpClientRequest.post("/api/auth/request-password-reset").pipe(
                HttpClientRequest.bodyJsonUnsafe({ email, redirectTo }),
              ),
            )
            .pipe(
              Effect.mapError((cause) => fromUnknownCause(cause, "RESET_REQUEST_FAILED")),
              Effect.asVoid,
            ),

        resetPassword: ({ newPassword, token }) =>
          Effect.tryPromise({
            catch: (cause) => fromUnknownCause(cause, "RESET_FAILED"),
            try: () =>
              authClient.resetPassword({
                newPassword: Redacted.value(newPassword),
                token: Redacted.value(token),
              }),
          }).pipe(
            Effect.flatMap((res) =>
              res.error ? Effect.fail(toAuthError(res.error, "RESET_FAILED")) : Effect.void,
            ),
          ),

        revokeOtherSessions: Effect.tryPromise({
          catch: (cause) => fromUnknownCause(cause, "Failed"),
          try: () => authClient.revokeOtherSessions(),
        }).pipe(
          Effect.flatMap((res) =>
            res.error ? Effect.fail(toAuthError(res.error, "Failed")) : Effect.void,
          ),
        ),

        revokeSession: ({ token }) =>
          Effect.tryPromise({
            catch: (cause) => fromUnknownCause(cause, "Failed"),
            try: () => authClient.revokeSession({ token: Redacted.value(token) }),
          }).pipe(
            Effect.flatMap((res) =>
              res.error ? Effect.fail(toAuthError(res.error, "Failed")) : Effect.void,
            ),
          ),

        signInEmail: ({ email, password }) =>
          Effect.tryPromise({
            catch: () => AuthError.make({ code: "unexpected", message: "unexpected" }),
            try: () =>
              authClient.signIn.email({
                email,
                password: Redacted.value(password),
              }),
          }).pipe(
            Effect.flatMap((res): Effect.Effect<SignInOutcome, AuthError> => {
              if (res.error) {
                return Effect.fail(toAuthError(res.error, "INVALID_EMAIL_OR_PASSWORD"));
              }

              const data = Option.getOrUndefined(decodeSignInData(res.data));

              if (data?.twoFactorRedirect === true) {
                return Effect.succeed({ _tag: "TwoFactorRequired" as const });
              }

              return Effect.succeed({
                _tag: "SignedIn" as const,
                userId: data?.user?.id ?? null,
              });
            }),
          ),

        signOut: Effect.tryPromise({
          catch: (cause) => fromUnknownCause(cause, "SIGN_OUT_FAILED"),
          try: () => authClient.signOut(),
        }).pipe(Effect.asVoid),

        signUpEmail: ({ callbackURL, email, name, password }) =>
          Effect.tryPromise({
            catch: () => AuthError.make({ code: "unexpected", message: "unexpected" }),
            try: () =>
              authClient.signUp.email({
                callbackURL,
                email,
                name,
                password: Redacted.value(password),
              }),
          }).pipe(
            Effect.flatMap((res): Effect.Effect<SignUpOutcome, AuthError> => {
              if (res.error) {
                return Effect.fail(toAuthError(res.error, "SIGN_UP_FAILED"));
              }

              const data = Option.getOrUndefined(decodeSignUpData(res.data));

              if (data?.token !== undefined && data.token !== null && data.token !== "") {
                return Effect.succeed({
                  _tag: "SignedIn" as const,
                  userId: data.user?.id ?? null,
                });
              }

              return Effect.succeed({ _tag: "NeedsConfirmation" as const });
            }),
          ),

        updateLocale: ({ locale }) =>
          Effect.tryPromise({
            catch: (cause) => fromUnknownCause(cause, "UPDATE_USER_FAILED"),
            try: () => authClient.updateUser({ locale }),
          }).pipe(
            Effect.flatMap((res) =>
              res.error ? Effect.fail(toAuthError(res.error, "UPDATE_USER_FAILED")) : Effect.void,
            ),
          ),

        verifyTotp: ({ code, trustDevice }) =>
          Effect.tryPromise({
            catch: () =>
              AuthError.make({
                code: "INVALID_TWO_FACTOR_CODE",
                message: "INVALID_TWO_FACTOR_CODE",
              }),
            try: () =>
              authClient.twoFactor.verifyTotp({
                code: Redacted.value(code).trim(),
                ...(trustDevice === undefined ? {} : { trustDevice }),
              }),
          }).pipe(
            Effect.flatMap((res) => {
              if (res.error) {
                return Effect.fail(toAuthError(res.error, "INVALID_TWO_FACTOR_CODE"));
              }

              const data = Option.getOrUndefined(decodeSignInData(res.data));

              return Effect.succeed({ userId: data?.user?.id ?? null });
            }),
          ),
      };
    }),
  );

  /** SSR-safe layer with zero browser globals or network side effects. */
  static readonly ssrLayer = Layer.succeed(AuthService, defaultSsrService);

  /** Builds a mock `AuthService` layer for unit and `HtmlPlay` tests. */
  static readonly testLayer = (overrides: Partial<AuthServiceShape> = {}) =>
    Layer.succeed(AuthService, { ...defaultSsrService, ...overrides });
}
