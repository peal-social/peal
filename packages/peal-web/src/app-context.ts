import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpServerRequest } from "effect/http";
import { Command, Query } from "effect/ui";
import { Toaster } from "effect/ui/kit";
import { CalendarDay, calendarDayOf } from "peal-domain-shared/CalendarDay";
import { forgetConversation } from "peal-ui/lib/support/crisp";
import { DownloadExportCommand } from "#analytics/export-download.ts";
import { serverUrl } from "#api/server-url.ts";
import { SessionLoadError } from "#api/session-load-error.ts";
import { StaffHttpQueriesLayer } from "#api/staff-queries.ts";
import { AuthCommandsLayer } from "#auth/commands.ts";
import { forgetPersonKeysEffect } from "#auth/person-storage.ts";
import { AuthService } from "#auth/service.ts";
import { tellOtherTabsEffect } from "#auth/session-news.ts";
import { SignUpModeSchema } from "#auth/sign-in-settings.ts";
import { signOutAndLoad } from "#auth/sign-out.ts";
import { keepSignedOutNoticeEffect, SignedOutNoticeSchema } from "#auth/signed-out-notice.ts";
import { markLeaving, tabPerson } from "#auth/tab-person.ts";
import { BrowserStorageCommandsLayer } from "#browser/storage-commands.ts";
import { BrowserStorage } from "#browser/storage.ts";
import { measurementOf, webMeasurementConfig } from "#measurement/settings.ts";
import { tellTabsEffect } from "#measurement/tabs.ts";
import type { Locale } from "#routes.ts";
import {
  browserSupportWebsiteId,
  supportWebsiteIdFor,
  webSupportWebsiteIdConfig,
} from "#support/settings.ts";

export { SessionLoadError } from "#api/session-load-error.ts";

export const SessionUserSchema = Schema.Struct({
  activeWorkspaceId: Schema.NullOr(Schema.String),
  email: Schema.String,
  emailVerified: Schema.Boolean,
  id: Schema.String,
  impersonatedBy: Schema.NullOr(Schema.String),
  language: Schema.NullOr(Schema.String),
  name: Schema.String,
  role: Schema.NullOr(Schema.String),
  twoFactorEnabled: Schema.Boolean,
});

export type SessionUser = typeof SessionUserSchema.Type;

export const MeasurementSettingsSchema = Schema.Struct({
  consent: Schema.Literals(["granted", "refused", "undecided"]),
  decidedAt: Schema.NullOr(Schema.String),
  environment: Schema.String,
  excludedWorkspaceIds: Schema.Array(Schema.String),
  token: Schema.String,
});

export const SessionStateSchema = Schema.Struct({
  hasPassword: Schema.Boolean,
  measurement: MeasurementSettingsSchema.pipe(Schema.NullOr, Schema.optionalKey),
  origin: Schema.String,
  supportWebsiteId: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  user: Schema.NullOr(SessionUserSchema),
});

export type SessionState = typeof SessionStateSchema.Type;

const OptionalNullString = Schema.String.pipe(Schema.NullOr, Schema.optionalKey);

const RawSessionSchema = Schema.Struct({
  session: Schema.Struct({
    activeWorkspaceId: OptionalNullString,
    impersonatedBy: OptionalNullString,
  }).pipe(Schema.NullOr, Schema.optionalKey),
  user: Schema.Struct({
    email: Schema.optionalKey(Schema.String),
    emailVerified: Schema.optionalKey(Schema.Boolean),
    id: Schema.String,
    language: OptionalNullString,
    locale: OptionalNullString,
    name: Schema.optionalKey(Schema.String),
    role: OptionalNullString,
    twoFactorEnabled: Schema.optionalKey(Schema.Boolean),
  }).pipe(Schema.NullOr, Schema.optionalKey),
});

const RawMeSchema = Schema.Struct({
  hasPassword: Schema.optionalKey(Schema.Boolean),
  measurement: Schema.Struct({
    choice: Schema.Literals(["granted", "refused"]),
    decidedAt: Schema.String,
  }).pipe(Schema.NullOr, Schema.optionalKey),
});

const decodeRawSession = Schema.decodeUnknownOption(RawSessionSchema);
const decodeRawMe = Schema.decodeUnknownOption(RawMeSchema);

const parseSessionUser = (raw: unknown): SessionUser | null => {
  const decoded = decodeRawSession(raw);

  if (Option.isNone(decoded)) {
    return null;
  }

  const { session, user } = decoded.value;

  if (user === undefined || user === null) {
    return null;
  }

  return {
    activeWorkspaceId: session?.activeWorkspaceId ?? null,
    email: user.email ?? "",
    emailVerified: user.emailVerified ?? false,
    id: user.id,
    impersonatedBy: session?.impersonatedBy ?? null,
    language: user.locale ?? user.language ?? null,
    name: user.name ?? "",
    role: user.role ?? null,
    twoFactorEnabled: user.twoFactorEnabled ?? false,
  };
};

const originOfRequest = (req: HttpServerRequest.HttpServerRequest): string => {
  const host = req.headers["x-forwarded-host"]?.split(",")[0]?.trim() || req.headers["host"];
  const isLocal = host !== undefined && /^(?:localhost|127\.0\.0\.1)(?::|$)/u.test(host);
  const proto =
    req.headers["x-forwarded-proto"]?.split(",")[0]?.trim() || (isLocal ? "http" : "https");

  return host === undefined ? "https://app.peal.social" : `${proto}://${host}`;
};

const ssrForwardHeaders = [
  "cookie",
  "cf-connecting-ip",
  "x-forwarded-for",
  "x-real-ip",
  "traceparent",
  "tracestate",
] as const;

/**
 * Extracts per-request headers that SSR must forward to `peal-api` so
 * rate-limiting keys on the real client address (not `peal-web`'s container IP)
 * and distributed traces stay linked across the hop.
 */
export const forwardedSsrHeaders = (
  incoming: Readonly<Record<string, string | undefined>>,
): Readonly<Record<string, string>> => {
  const forwarded: Record<string, string> = {};

  for (const name of ssrForwardHeaders) {
    const value = incoming[name];

    if (value !== undefined && value !== "") {
      forwarded[name] = value;
    }
  }

  return forwarded;
};

/** Whether a status from `/api/auth/get-session` signals a transient error rather than signed-out. */
export const isTransientSessionStatus = (status: number): boolean =>
  status === 429 || status >= 500;

/**
 * Effect UI Query service that loads the current Better Auth session + `/api/me`
 * facts on both server (forwarding the request cookie) and browser via Effect
 * `HttpClient` + `Schema`. Fails with `SessionLoadError` when the server is
 * unreachable or returns a 5xx so outages never look like a signed-out state.
 */
export class CurrentSessionQuery extends Query.Service<CurrentSessionQuery>()(
  "peal/CurrentSession",
  {
    args: Schema.Struct({}),
    error: SessionLoadError,
    staleTime: "10 seconds",
    success: SessionStateSchema,
  },
) {
  static readonly layer = this.toLayer(
    Effect.succeed(() =>
      Effect.gen(function* loadSession() {
        const request = yield* Effect.serviceOption(HttpServerRequest.HttpServerRequest);
        const client = yield* HttpClient.HttpClient;

        const isServer = Option.isSome(request);
        const configuredSupportWebsiteId = isServer
          ? yield* webSupportWebsiteIdConfig.pipe(Effect.orDie)
          : browserSupportWebsiteId();

        const forwarded: Readonly<Record<string, string>> = Option.match(request, {
          onNone: () => ({}),
          onSome: (req) => forwardedSsrHeaders(req.headers),
        });

        const origin = Option.match(request, {
          onNone: () =>
            globalThis.location === undefined
              ? "https://app.peal.social"
              : globalThis.location.origin,
          onSome: originOfRequest,
        });

        const base = isServer ? (yield* serverUrl.pipe(Effect.orDie)).replace(/\/+$/u, "") : origin;

        const sessionReq = HttpClientRequest.get(
          `${base}/api/auth/get-session?disableCookieCache=true`,
        ).pipe(HttpClientRequest.setHeaders(forwarded));

        const sessionRes = yield* client
          .execute(sessionReq)
          .pipe(
            Effect.mapError(() =>
              SessionLoadError.make({ message: "Could not reach the session endpoint." }),
            ),
          );

        if (isTransientSessionStatus(sessionRes.status)) {
          return yield* SessionLoadError.make({
            message: `Session endpoint returned ${String(sessionRes.status)}.`,
          });
        }

        if (sessionRes.status < 200 || sessionRes.status >= 300) {
          return { hasPassword: false, origin, user: null };
        }

        const rawSession: unknown = yield* sessionRes.json.pipe(Effect.orElseSucceed(() => null));
        const user = parseSessionUser(rawSession);

        if (user === null) {
          return { hasPassword: false, origin, user: null };
        }

        const meReq = HttpClientRequest.get(`${base}/api/me`).pipe(
          HttpClientRequest.setHeaders(forwarded),
        );

        const meInfo = yield* client.execute(meReq).pipe(
          Effect.flatMap((res) =>
            res.status >= 200 && res.status < 300
              ? res.json.pipe(
                  Effect.map((body) =>
                    Option.match(decodeRawMe(body), {
                      onNone: () => ({ hasPassword: true, choice: null }),
                      onSome: (me) => ({
                        choice: me.measurement ?? null,
                        hasPassword: me.hasPassword ?? true,
                      }),
                    }),
                  ),
                  Effect.orElseSucceed(() => ({ choice: null, hasPassword: true })),
                )
              : Effect.succeed({ choice: null, hasPassword: true }),
          ),
          Effect.orElseSucceed(() => ({ choice: null, hasPassword: true })),
        );

        const webConfig = isServer
          ? yield* webMeasurementConfig.pipe(Effect.orElseSucceed(() => null))
          : null;

        const measurement = measurementOf(webConfig, {
          choice: meInfo.choice,
          impersonatedBy: user.impersonatedBy,
          userId: user.id,
        });
        const supportWebsiteId = supportWebsiteIdFor(configuredSupportWebsiteId, {
          impersonatedBy: user.impersonatedBy,
        });

        return { hasPassword: meInfo.hasPassword, measurement, origin, supportWebsiteId, user };
      }).pipe(Effect.provide(FetchHttpClient.layer)),
    ),
  );
}

/**
 * Reads who is signed in right now from Better Auth (bypassing cookie cache),
 * used when the browser restores a page from the back-forward cache (`pageshow`).
 * Throws on network failure or 5xx so `restoredPage` leaves the page intact.
 */
export const fetchSignedInUserId = async (
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response> = globalThis.fetch,
): Promise<Option.Option<string>> => {
  const res = await fetchImpl("/api/auth/get-session?disableCookieCache=true", {
    credentials: "include",
  });

  if (isTransientSessionStatus(res.status)) {
    throw new Error(`Session endpoint returned ${String(res.status)}.`);
  }

  if (!res.ok) {
    return Option.none();
  }

  const raw: unknown = await res.json().catch(() => null);
  const user = parseSessionUser(raw);

  return user === null ? Option.none() : Option.some(user.id);
};

export const SignInSettingsSchema = Schema.Struct({
  signInProviders: Schema.Array(
    Schema.Struct({
      id: Schema.Literals(["google", "oidc"]),
      name: Schema.String,
    }),
  ),
  signUp: SignUpModeSchema,
  turnstileSiteKey: Schema.NullOr(Schema.String),
});

export type SignInSettings = typeof SignInSettingsSchema.Type;

const defaultSignInSettings: SignInSettings = {
  signInProviders: [],
  signUp: "open",
  turnstileSiteKey: null,
};

const decodeSignInSettings = Schema.decodeUnknownOption(SignInSettingsSchema);

/** Reads public sign-in settings (`GET /api/sign-in-settings`): sign-up mode, providers, and Turnstile site key. */
export class SignInSettingsQuery extends Query.Service<SignInSettingsQuery>()(
  "peal/SignInSettings",
  {
    args: Schema.Struct({}),
    error: Schema.Never,
    staleTime: "1 minute",
    success: SignInSettingsSchema,
  },
) {
  static readonly layer = this.toLayer(
    Effect.succeed(() =>
      Effect.gen(function* loadSettings() {
        const request = yield* Effect.serviceOption(HttpServerRequest.HttpServerRequest);
        const client = yield* HttpClient.HttpClient;
        const isServer = Option.isSome(request);
        const origin = Option.match(request, {
          onNone: () =>
            globalThis.location === undefined
              ? "https://app.peal.social"
              : globalThis.location.origin,
          onSome: originOfRequest,
        });
        const base = isServer ? (yield* serverUrl.pipe(Effect.orDie)).replace(/\/+$/u, "") : origin;

        const res = yield* client
          .execute(HttpClientRequest.get(`${base}/api/sign-in-settings`))
          .pipe(Effect.option);

        if (Option.isNone(res) || res.value.status < 200 || res.value.status >= 300) {
          return defaultSignInSettings;
        }

        const body: unknown = yield* res.value.json.pipe(Effect.orElseSucceed(() => null));

        return Option.getOrElse(decodeSignInSettings(body), () => defaultSignInSettings);
      }).pipe(Effect.provide(FetchHttpClient.layer)),
    ),
  );
}

let measurementSignOutHook: () => void = () => {};

/** Registers the browser measurement controller's sign-out cleanup callback. */
export const registerMeasurementSignOut = (fn: () => void): void => {
  measurementSignOutHook = fn;
};

/**
 * Single sanctioned sign-out command (AGENTS.md): signs out with Better Auth,
 * forgets measurement & Crisp support state, clears per-person browser storage,
 * tells other tabs, optionally stores a signed-out notice, and loads anew.
 */
export class SignOutCommand extends Command.Service<SignOutCommand>()("peal/SignOut", {
  args: Schema.Struct({
    notice: Schema.optionalKey(SignedOutNoticeSchema),
    redirectTo: Schema.String,
    sessionGone: Schema.optionalKey(Schema.Boolean),
  }),
  success: Schema.Void,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const auth = yield* AuthService;
      const ctx = yield* Effect.context<BrowserStorage>();
      const runWith = Effect.runPromiseWith(ctx);

      return ({ notice, redirectTo, sessionGone }) =>
        Effect.gen(function* signOut() {
          const person = tabPerson();
          const pending: Promise<void>[] = [];

          markLeaving();

          yield* Effect.promise(async () => {
            await signOutAndLoad(
              {
                endSession: () =>
                  runWith(
                    auth.signOut.pipe(
                      Effect.as(true),
                      Effect.orElseSucceed(() => false),
                    ),
                  ),
                forgetConversation: () => {
                  if (globalThis.location !== undefined) {
                    forgetConversation();
                  }
                },
                forgetMeasurement: () => {
                  measurementSignOutHook();

                  if (Option.isSome(person)) {
                    pending.push(runWith(forgetPersonKeysEffect(person.value)));
                  }
                },
                keepNotice: (kept) => {
                  pending.push(runWith(keepSignedOutNoticeEffect(kept)));
                },
                load: () => {
                  // Deferred until pending browser storage operations settle below.
                },
                tellOtherTabs: () => {
                  pending.push(runWith(tellOtherTabsEffect({ kind: "signedOut" })));
                },
              },
              {
                ...(notice === undefined ? {} : { notice }),
                sessionGone: sessionGone ?? true,
                to: redirectTo,
              },
            );

            // Each write has already started: wait for all of them.
            for (const task of pending) {
              await task;
            }

            if (globalThis.window !== undefined) {
              globalThis.window.location.assign(redirectTo);
            }
          });
        });
    }),
  );
}

/** Shows a toast notification via the root `Toaster` service. */
export class ShowToastCommand extends Command.Service<ShowToastCommand>()("peal/ShowToast", {
  args: Schema.Struct({
    description: Schema.optional(Schema.String),
    id: Schema.String,
    title: Schema.String,
    type: Schema.optional(Schema.String),
  }),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const toaster = yield* Toaster;

      return (args) => toaster.add(args);
    }),
  );
}

/**
 * Opens a page outside the app (the docs, the changelog, the status page) in
 * a new tab that can't reach back to this one, so the app stays where it was.
 */
export const openInNewTab = (href: string): void => {
  if (globalThis.window !== undefined) {
    globalThis.window.open(href, "_blank", "noopener,noreferrer");
  }
};

/** Full-page reload navigation (used when the signed-in person changes). */
export const loadAnew = (href: string): void => {
  markLeaving();

  if (globalThis.window !== undefined) {
    globalThis.window.location.assign(href);
  }
};

/** Resolves the current UTC calendar day through Effect's `DateTime.now` (testable with `TestClock`). */
export class CurrentCalendarDayQuery extends Query.Service<CurrentCalendarDayQuery>()(
  "peal/CurrentCalendarDay",
  {
    args: Schema.Struct({}),
    error: Schema.Never,
    staleTime: "1 minute",
    success: CalendarDay,
  },
) {
  static readonly layer = this.toLayer(
    Effect.succeed(() => DateTime.now.pipe(Effect.map(calendarDayOf))),
  );
}

/** Saves the signed-in person's usage-measurement consent (`PUT /api/me/measurement`) and notifies sibling tabs. */
export class SaveMeasurementChoiceCommand extends Command.Service<SaveMeasurementChoiceCommand>()(
  "peal/Measurement/SaveChoice",
  {
    args: Schema.Struct({
      choice: Schema.Literals(["granted", "refused"]),
    }),
    success: Schema.Struct({
      choice: Schema.Literals(["granted", "refused"]),
      decidedAt: Schema.String,
      ok: Schema.Boolean,
    }),
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* layer() {
      const client = yield* HttpClient.HttpClient;
      const storage = yield* BrowserStorage;

      return ({ choice }) =>
        Effect.gen(function* saveChoice() {
          const req = HttpClientRequest.put("/api/me/measurement").pipe(
            HttpClientRequest.bodyJsonUnsafe({ choice }),
          );
          const res = yield* client
            .execute(req)
            .pipe(
              Effect.provideService(FetchHttpClient.RequestInit, { credentials: "same-origin" }),
              Effect.option,
            );
          const now = yield* DateTime.now;
          const fallbackAt = DateTime.formatIso(now);

          if (Option.isNone(res) || res.value.status < 200 || res.value.status >= 300) {
            return { choice, decidedAt: fallbackAt, ok: false };
          }

          const body: unknown = yield* res.value.json.pipe(Effect.orElseSucceed(() => null));
          const parsed = Schema.decodeUnknownOption(Schema.Struct({ decidedAt: Schema.String }))(
            body,
          );
          const decidedAt = Option.match(parsed, {
            onNone: () => fallbackAt,
            onSome: (row) => row.decidedAt,
          });

          yield* tellTabsEffect({ consent: choice, decidedAt, kind: "chosen" }).pipe(
            Effect.provideService(BrowserStorage, storage),
          );

          return { choice, decidedAt, ok: true };
        });
    }),
  );
}

export const AppRuntimeServicesLayer = Layer.mergeAll(
  AuthCommandsLayer,
  BrowserStorageCommandsLayer,
  CurrentCalendarDayQuery.layer,
  CurrentSessionQuery.layer,
  DownloadExportCommand.layer,
  SaveMeasurementChoiceCommand.layer,
  SignInSettingsQuery.layer,
  SignOutCommand.layer,
  StaffHttpQueriesLayer,
);

export const effectiveLocale = (urlLocale: Locale, user: SessionUser | null): Locale => {
  if (user?.language === "fr") {
    return "fr";
  }

  if (user?.language === "en") {
    return "en";
  }

  return urlLocale;
};
