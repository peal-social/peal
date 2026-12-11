import { Context, Effect, Layer, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import type { ConsentAnswer } from "#auth/consent-scopes.ts";
import { confirmationResultOf } from "#auth/email-confirmation.ts";
import type { ConfirmationResult } from "#auth/email-confirmation.ts";
import { isOAuthRedirect } from "#auth/oauth-redirect.ts";
import { signUpInvitationHeader } from "#auth/sign-in-settings.ts";
import { signedInAtSignUp } from "#auth/sign-up-answer.ts";

const signedQueryParameterNameParam = "ba_param";

const dangerousUrlSchemes: ReadonlySet<string> = new Set(["javascript:", "data:", "vbscript:"]);

/**
 * Extracts Better Auth's signed OAuth authorization query subset (`sig`,
 * `ba_param`, and every parameter named in `ba_param`) from a page's URL search
 * string so OAuth-resuming auth POSTs carry `oauth_query` over plain HTTP.
 */
export const buildSignedOAuthQuery = (search: string): string | undefined => {
  const params = new URLSearchParams(search);

  if (!params.has("sig")) {
    return undefined;
  }

  const signedParameterNames = params.getAll(signedQueryParameterNameParam);

  if (signedParameterNames.length === 0) {
    return undefined;
  }

  const allowed = new Set(signedParameterNames);
  const signedParams = new URLSearchParams();

  for (const [key, value] of params.entries()) {
    if (key === "sig" || key === signedQueryParameterNameParam || allowed.has(key)) {
      signedParams.append(key, value);
    }
  }

  const encoded = signedParams.toString();

  return encoded === "" ? undefined : encoded;
};

/**
 * Guards navigation targets returned by Better Auth's OAuth endpoints: blocks
 * code-executing schemes (`javascript:`, `data:`, `vbscript:`) while allowing
 * root-relative paths, `http:`/`https:`, and native app OAuth redirect URIs.
 */
export const isSafeRedirectUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value);

    return !dangerousUrlSchemes.has(parsed.protocol);
  } catch {
    return true;
  }
};

const ProviderRedirectSchema = Schema.Struct({
  url: Schema.String,
});

const decodeProviderRedirect = Schema.decodeUnknownOption(ProviderRedirectSchema);

const extractRedirectUrl = (raw: unknown): string | undefined =>
  isOAuthRedirect(raw) && isSafeRedirectUrl(raw.url) ? raw.url : undefined;

const extractProviderRedirectUrl = (raw: unknown): string | undefined =>
  decodeProviderRedirect(raw).pipe(
    Option.map(({ url }) => url),
    Option.filter(isSafeRedirectUrl),
    Option.getOrUndefined,
  );

/** Typed failure returned by `AuthService` operations. */
export class AuthError extends Schema.TaggedError<AuthError, { readonly brand: unique symbol }>()(
  "AuthError",
  {
    code: Schema.String,
    message: Schema.String,
    status: Schema.optionalKey(Schema.Finite),
  },
) {}

export const SignInOutcomeSchema = Schema.Union([
  Schema.TaggedStruct("TwoFactorRequired", {}),
  Schema.TaggedStruct("SignedIn", {
    redirectUrl: Schema.optionalKey(Schema.String),
    userId: Schema.NullOr(Schema.String),
  }),
]);

export type SignInOutcome = typeof SignInOutcomeSchema.Type;

export const SignUpOutcomeSchema = Schema.Union([
  Schema.TaggedStruct("SignedIn", {
    redirectUrl: Schema.optionalKey(Schema.String),
    userId: Schema.NullOr(Schema.String),
  }),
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

const AuthErrorBodySchema = Schema.Struct({
  code: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
  error_description: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
});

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

const TwoFactorEnableDataSchema = Schema.Struct({
  backupCodes: Schema.Array(Schema.String),
  totpURI: Schema.String,
});

const RawSessionItemSchema = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  token: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  userAgent: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
});

const RawSessionListSchema = Schema.Array(RawSessionItemSchema);

const OAuthContinueDataSchema = Schema.Struct({
  redirect_uri: Schema.optionalKey(Schema.String),
});

const decodeErrorBody = Schema.decodeUnknownOption(AuthErrorBodySchema);
const decodeSignInData = Schema.decodeUnknownOption(SignInDataSchema);
const decodeSignUpData = Schema.decodeUnknownOption(SignUpDataSchema);
const decodeTwoFactorEnableData = Schema.decodeUnknownOption(TwoFactorEnableDataSchema);
const decodeRawSessionList = Schema.decodeUnknownOption(RawSessionListSchema);
const decodeOAuthContinueData = Schema.decodeUnknownOption(OAuthContinueDataSchema);

const toAuthErrorFromResponse = (
  body: unknown,
  status: number,
  fallbackCode: string,
  fallbackMessage = fallbackCode,
): AuthError => {
  const parsed = Option.getOrUndefined(decodeErrorBody(body));
  const code = parsed?.code ?? parsed?.error ?? parsed?.message ?? fallbackCode;
  const message =
    parsed?.message ??
    parsed?.error_description ??
    parsed?.code ??
    parsed?.error ??
    fallbackMessage;

  return AuthError.make({
    code,
    message,
    status,
  });
};

const fromUnknownCause = (cause: unknown, fallbackCode: string): AuthError =>
  AuthError.make({
    code: fallbackCode,
    message: cause instanceof Error ? cause.message : fallbackCode,
  });

export interface AuthServiceShape {
  readonly acceptInvitation: (input: { readonly id: string }) => Effect.Effect<void, AuthError>;
  readonly approveDevice: (input: {
    readonly userCode: Redacted.Redacted<string>;
  }) => Effect.Effect<void, AuthError>;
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
  ) => Effect.Effect<{ readonly redirectUrl?: string; readonly redirected: boolean }, AuthError>;
  readonly oauth2Continue: (input: {
    readonly selected: boolean;
  }) => Effect.Effect<{ readonly redirectUri: string | null }, AuthError>;
  readonly requestPasswordReset: (input: {
    readonly captchaToken?: string;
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
    readonly captchaToken?: string;
    readonly email: string;
    readonly password: Redacted.Redacted<string>;
  }) => Effect.Effect<SignInOutcome, AuthError>;
  readonly signInWithProvider: (input: {
    readonly callbackURL: string;
    readonly errorCallbackURL: string;
    readonly invitationId?: string | null;
    readonly newUserCallbackURL?: string;
    readonly providerId: "google" | "oidc";
    readonly requestSignUp?: boolean;
  }) => Effect.Effect<{ readonly redirectUrl: string }, AuthError>;
  readonly signOut: Effect.Effect<void, AuthError>;
  readonly signUpEmail: (input: {
    readonly callbackURL: string;
    readonly captchaToken?: string;
    readonly email: string;
    readonly invitationId?: string | null;
    readonly name: string;
    readonly password: Redacted.Redacted<string>;
  }) => Effect.Effect<SignUpOutcome, AuthError>;
  readonly updateLocale: (input: {
    readonly locale: "en" | "fr";
  }) => Effect.Effect<void, AuthError>;
  readonly verifyTotp: (input: {
    readonly code: Redacted.Redacted<string>;
    readonly trustDevice?: boolean;
  }) => Effect.Effect<{ readonly redirectUrl?: string; readonly userId: string | null }, AuthError>;
}

const ssrUnavailable = AuthError.make({
  code: "SSR_UNAVAILABLE",
  message: "Interactive auth calls are unavailable during server rendering.",
});

const defaultSsrService: AuthServiceShape = {
  acceptInvitation: () => Effect.fail(ssrUnavailable),
  approveDevice: () => Effect.fail(ssrUnavailable),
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
  signInWithProvider: () => Effect.fail(ssrUnavailable),
  signOut: Effect.void,
  signUpEmail: () => Effect.fail(ssrUnavailable),
  updateLocale: () => Effect.fail(ssrUnavailable),
  verifyTotp: () => Effect.fail(ssrUnavailable),
};

const defaultReadSearch = (): string =>
  globalThis.window === undefined ? "" : globalThis.window.location.search;

export interface LiveAuthServiceOptions {
  /** Reads the active page query string for signed OAuth continuation forwarding. */
  readonly readSearch?: () => string;
}

/**
 * Typed Effect service calling the server's `@alchemy.run/better-auth` HTTP
 * endpoints directly over Effect `HttpClient` + `Schema`, keeping passwords,
 * TOTP/backup codes, tokens, and session bearers wrapped in `Schema.Redacted`.
 */
export class AuthService extends Context.Service<AuthService, AuthServiceShape>()(
  "@peal/web/AuthService",
) {
  /** Constructs a live Effect `HttpClient`-backed `AuthService` layer (injectable for tests). */
  static readonly makeLive = (options: LiveAuthServiceOptions = {}) =>
    Layer.effect(
      AuthService,
      Effect.gen(function* makeLiveAuth() {
        const http = yield* HttpClient.HttpClient;
        const readSearch = options.readSearch ?? defaultReadSearch;

        const executeJson = (
          request: HttpClientRequest.HttpClientRequest,
          fallbackCode: string,
        ): Effect.Effect<
          { readonly body: unknown; readonly ok: boolean; readonly status: number },
          AuthError
        > =>
          http.execute(request).pipe(
            Effect.provideService(FetchHttpClient.RequestInit, { credentials: "same-origin" }),
            Effect.mapError((cause) => fromUnknownCause(cause, fallbackCode)),
            Effect.flatMap((response) =>
              response.json.pipe(
                Effect.orElseSucceed(() => null),
                Effect.map((body) => ({
                  body,
                  ok: response.status >= 200 && response.status < 300,
                  status: response.status,
                })),
              ),
            ),
          );

        const postAuth = (
          path: string,
          payload: Readonly<Record<string, unknown>>,
          fallbackCode: string,
          options?: {
            readonly headers?: Readonly<Record<string, string>>;
            readonly withOAuthQuery?: boolean;
          },
        ) => {
          const oauthQuery =
            options?.withOAuthQuery === true ? buildSignedOAuthQuery(readSearch()) : undefined;
          const body =
            oauthQuery !== undefined && payload["oauth_query"] === undefined
              ? { ...payload, oauth_query: oauthQuery }
              : payload;

          let req = HttpClientRequest.post(`/api/auth${path}`).pipe(
            HttpClientRequest.bodyJsonUnsafe(body),
          );

          if (options?.headers !== undefined) {
            for (const [key, value] of Object.entries(options.headers)) {
              req = req.pipe(HttpClientRequest.setHeader(key, value));
            }
          }

          return executeJson(req, fallbackCode);
        };

        return {
          acceptInvitation: ({ id }) =>
            executeJson(
              HttpClientRequest.post(`/api/invitations/${encodeURIComponent(id)}/accept`),
              "ACCEPT_FAILED",
            ).pipe(
              Effect.flatMap((res) =>
                res.ok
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

          approveDevice: ({ userCode }) =>
            postAuth(
              "/device/approve",
              { userCode: Redacted.value(userCode).trim() },
              "DEVICE_FAILED",
            ).pipe(
              Effect.flatMap((res) =>
                res.ok
                  ? Effect.void
                  : Effect.fail(toAuthErrorFromResponse(res.body, res.status, "DEVICE_FAILED")),
              ),
            ),

          confirmEmail: ({ token }) =>
            postAuth("/confirm-email", { token: Redacted.value(token) }, "FAILED").pipe(
              Effect.map((res) =>
                confirmationResultOf(
                  res.ok
                    ? { data: res.body, error: null }
                    : {
                        data: null,
                        error:
                          typeof res.body === "object" && res.body !== null
                            ? { ...res.body, status: res.status }
                            : { status: res.status },
                      },
                ),
              ),
              Effect.orElseSucceed((): ConfirmationResult => "failed"),
            ),

          disableTwoFactor: ({ password }) =>
            postAuth("/two-factor/disable", { password: Redacted.value(password) }, "Failed").pipe(
              Effect.flatMap((res) =>
                res.ok
                  ? Effect.void
                  : Effect.fail(toAuthErrorFromResponse(res.body, res.status, "Failed")),
              ),
            ),

          enableTwoFactor: ({ password }) =>
            postAuth("/two-factor/enable", { password: Redacted.value(password) }, "Failed").pipe(
              Effect.flatMap((res) => {
                if (!res.ok) {
                  return Effect.fail(toAuthErrorFromResponse(res.body, res.status, "Failed"));
                }

                const parsed = Option.getOrUndefined(decodeTwoFactorEnableData(res.body));

                if (parsed === undefined) {
                  return Effect.fail(
                    AuthError.make({
                      code: "Failed",
                      message: "Failed",
                      status: res.status,
                    }),
                  );
                }

                return Effect.succeed({
                  backupCodes: parsed.backupCodes.map((code) => Redacted.make(code)),
                  totpUri: Redacted.make(parsed.totpURI),
                });
              }),
            ),

          listSessions: executeJson(
            HttpClientRequest.get("/api/auth/list-sessions"),
            "Failed",
          ).pipe(
            Effect.map((res) => {
              if (!res.ok) {
                const parsedError = Option.getOrUndefined(decodeErrorBody(res.body));
                const code = String(parsedError?.code ?? "").toUpperCase();
                const message = String(parsedError?.message ?? "").toLowerCase();
                const fresh = !(
                  res.status === 403 ||
                  code.includes("FRESH") ||
                  message.includes("fresh")
                );

                return { fresh, sessions: [] };
              }

              const parsedList = Option.getOrUndefined(decodeRawSessionList(res.body));
              const sessions: AuthSessionItem[] =
                parsedList === undefined
                  ? []
                  : parsedList.map((s) => ({
                      id: s.id ?? "",
                      token: typeof s.token === "string" ? Redacted.make(s.token) : null,
                      userAgent: typeof s.userAgent === "string" ? s.userAgent : null,
                    }));

              return { fresh: true, sessions };
            }),
          ),

          oauth2Consent: (payload) =>
            postAuth(
              "/oauth2/consent",
              payload.accept
                ? payload.scope === undefined
                  ? { accept: true }
                  : { accept: true, scope: payload.scope }
                : { accept: false },
              "OAUTH_CONSENT_FAILED",
              { withOAuthQuery: true },
            ).pipe(
              Effect.flatMap((res) => {
                if (!res.ok) {
                  return Effect.fail(
                    toAuthErrorFromResponse(res.body, res.status, "OAUTH_CONSENT_FAILED"),
                  );
                }

                const redirectUrl = extractRedirectUrl(res.body);

                return Effect.succeed(
                  redirectUrl === undefined
                    ? { redirected: false }
                    : { redirectUrl, redirected: true },
                );
              }),
            ),

          oauth2Continue: ({ selected }) =>
            postAuth("/oauth2/continue", { selected }, "OAUTH_CONTINUE_FAILED", {
              withOAuthQuery: true,
            }).pipe(
              Effect.flatMap((res) => {
                if (!res.ok) {
                  return Effect.fail(
                    toAuthErrorFromResponse(res.body, res.status, "OAUTH_CONTINUE_FAILED"),
                  );
                }

                const directUrl = extractRedirectUrl(res.body);

                if (directUrl !== undefined) {
                  return Effect.succeed({ redirectUri: directUrl });
                }

                const parsed = decodeOAuthContinueData(res.body);

                return Effect.succeed({
                  redirectUri: Option.match(parsed, {
                    onNone: () => null,
                    onSome: (data) =>
                      data.redirect_uri !== undefined && isSafeRedirectUrl(data.redirect_uri)
                        ? data.redirect_uri
                        : null,
                  }),
                });
              }),
            ),

          requestPasswordReset: ({ captchaToken, email, redirectTo }) =>
            postAuth(
              "/request-password-reset",
              { email, redirectTo },
              "RESET_REQUEST_FAILED",
              captchaToken !== undefined && captchaToken !== ""
                ? { headers: { "x-captcha-response": captchaToken } }
                : undefined,
            ).pipe(Effect.asVoid),

          resetPassword: ({ newPassword, token }) =>
            postAuth(
              "/reset-password",
              {
                newPassword: Redacted.value(newPassword),
                token: Redacted.value(token),
              },
              "RESET_FAILED",
            ).pipe(
              Effect.flatMap((res) =>
                res.ok
                  ? Effect.void
                  : Effect.fail(toAuthErrorFromResponse(res.body, res.status, "RESET_FAILED")),
              ),
            ),

          revokeOtherSessions: postAuth("/revoke-other-sessions", {}, "Failed").pipe(
            Effect.flatMap((res) =>
              res.ok
                ? Effect.void
                : Effect.fail(toAuthErrorFromResponse(res.body, res.status, "Failed")),
            ),
          ),

          revokeSession: ({ token }) =>
            postAuth("/revoke-session", { token: Redacted.value(token) }, "Failed").pipe(
              Effect.flatMap((res) =>
                res.ok
                  ? Effect.void
                  : Effect.fail(toAuthErrorFromResponse(res.body, res.status, "Failed")),
              ),
            ),

          signInEmail: ({ captchaToken, email, password }) =>
            postAuth(
              "/sign-in/email",
              {
                email,
                password: Redacted.value(password),
              },
              "unexpected",
              {
                ...(captchaToken !== undefined && captchaToken !== ""
                  ? { headers: { "x-captcha-response": captchaToken } }
                  : {}),
                withOAuthQuery: true,
              },
            ).pipe(
              Effect.flatMap((res): Effect.Effect<SignInOutcome, AuthError> => {
                if (!res.ok) {
                  return Effect.fail(
                    toAuthErrorFromResponse(res.body, res.status, "INVALID_EMAIL_OR_PASSWORD"),
                  );
                }

                const data = Option.getOrUndefined(decodeSignInData(res.body));

                if (data?.twoFactorRedirect === true) {
                  return Effect.succeed({ _tag: "TwoFactorRequired" as const });
                }

                const redirectUrl = extractRedirectUrl(res.body);

                return Effect.succeed({
                  _tag: "SignedIn" as const,
                  ...(redirectUrl === undefined ? {} : { redirectUrl }),
                  userId: data?.user?.id ?? null,
                });
              }),
            ),

          signInWithProvider: ({
            callbackURL,
            errorCallbackURL,
            invitationId,
            newUserCallbackURL,
            providerId,
            requestSignUp,
          }) =>
            postAuth(
              "/sign-in/social",
              {
                ...(invitationId !== undefined && invitationId !== null
                  ? { additionalData: { invitationId } }
                  : {}),
                callbackURL,
                disableRedirect: true,
                errorCallbackURL,
                ...(newUserCallbackURL === undefined ? {} : { newUserCallbackURL }),
                provider: providerId,
                ...(requestSignUp === undefined ? {} : { requestSignUp }),
              },
              "PROVIDER_FAILED",
              { withOAuthQuery: true },
            ).pipe(
              Effect.flatMap((res) => {
                if (!res.ok) {
                  return Effect.fail(
                    toAuthErrorFromResponse(res.body, res.status, "PROVIDER_FAILED"),
                  );
                }

                const redirectUrl = extractProviderRedirectUrl(res.body);

                return redirectUrl === undefined
                  ? Effect.fail(
                      AuthError.make({
                        code: "PROVIDER_FAILED",
                        message: "Provider sign-in returned no redirect URL.",
                        status: res.status,
                      }),
                    )
                  : Effect.succeed({ redirectUrl });
              }),
            ),

          signOut: postAuth("/sign-out", {}, "SIGN_OUT_FAILED").pipe(Effect.asVoid),

          signUpEmail: ({ callbackURL, captchaToken, email, invitationId, name, password }) => {
            const headers: Record<string, string> = {};

            if (captchaToken !== undefined && captchaToken !== "") {
              headers["x-captcha-response"] = captchaToken;
            }

            if (invitationId !== undefined && invitationId !== null) {
              headers[signUpInvitationHeader] = invitationId;
            }

            return postAuth(
              "/sign-up/email",
              {
                callbackURL,
                email,
                name,
                password: Redacted.value(password),
              },
              "unexpected",
              {
                ...(Object.keys(headers).length === 0 ? {} : { headers }),
                withOAuthQuery: true,
              },
            ).pipe(
              Effect.flatMap((res): Effect.Effect<SignUpOutcome, AuthError> => {
                if (!res.ok) {
                  return Effect.fail(
                    toAuthErrorFromResponse(res.body, res.status, "SIGN_UP_FAILED"),
                  );
                }

                const data = Option.getOrUndefined(decodeSignUpData(res.body));
                const redirectUrl = extractRedirectUrl(res.body);
                const signedInUser =
                  data?.user?.id !== undefined
                    ? signedInAtSignUp({
                        token: data.token ?? null,
                        user: { id: data.user.id },
                      })
                    : Option.none<string>();

                if (redirectUrl !== undefined || Option.isSome(signedInUser)) {
                  return Effect.succeed({
                    _tag: "SignedIn" as const,
                    ...(redirectUrl === undefined ? {} : { redirectUrl }),
                    userId: Option.getOrNull(signedInUser),
                  });
                }

                return Effect.succeed({ _tag: "NeedsConfirmation" as const });
              }),
            );
          },

          updateLocale: ({ locale }) =>
            postAuth("/update-user", { locale }, "UPDATE_USER_FAILED").pipe(
              Effect.flatMap((res) =>
                res.ok
                  ? Effect.void
                  : Effect.fail(
                      toAuthErrorFromResponse(res.body, res.status, "UPDATE_USER_FAILED"),
                    ),
              ),
            ),

          verifyTotp: ({ code, trustDevice }) =>
            postAuth(
              "/two-factor/verify-totp",
              {
                code: Redacted.value(code).trim(),
                ...(trustDevice === undefined ? {} : { trustDevice }),
              },
              "INVALID_TWO_FACTOR_CODE",
              { withOAuthQuery: true },
            ).pipe(
              Effect.flatMap((res) => {
                if (!res.ok) {
                  return Effect.fail(
                    toAuthErrorFromResponse(res.body, res.status, "INVALID_TWO_FACTOR_CODE"),
                  );
                }

                const data = Option.getOrUndefined(decodeSignInData(res.body));
                const redirectUrl = extractRedirectUrl(res.body);

                return Effect.succeed({
                  ...(redirectUrl === undefined ? {} : { redirectUrl }),
                  userId: data?.user?.id ?? null,
                });
              }),
            ),
        };
      }),
    );

  /** Live browser layer backed purely by Effect `HttpClient` against `/api/auth/*`. */
  static readonly liveLayer = AuthService.makeLive();

  /** SSR-safe layer with zero browser globals or network side effects. */
  static readonly ssrLayer = Layer.succeed(AuthService, defaultSsrService);

  /** Builds a mock `AuthService` layer for unit and `HtmlPlay` tests. */
  static readonly testLayer = (overrides: Partial<AuthServiceShape> = {}) =>
    Layer.succeed(AuthService, { ...defaultSsrService, ...overrides });
}
