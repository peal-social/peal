import { RuntimeContext } from "alchemy";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { UserId } from "peal-domain-shared/User.id";
import { Auth } from "./Auth.ts";
import { Authenticator } from "./Authenticator.ts";
import { localeOf } from "./AuthOptions.ts";
import { trustedOriginsOf } from "./AuthSettings.ts";
import { modelsData } from "./PersonalData.ts";

/** The session's cookie a request came with: what a copy reads the models with, as the person. */
const cookieOf = (request: HttpServerRequest) => request.headers["cookie"] ?? "";

// The signed-in person's own routes beside Better Auth's: what the web app
// reads of their account that the session does not carry, their choice about
// its measurement, an application they stop, and a copy of their data.

export const noStoreJson = (status: number, body: unknown) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });

export const inAuth = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

/** Better Auth's context: its adapter over the tables, and its internal adapter. */
export const authContext = Effect.gen(function* () {
  const auth = yield* Auth;
  const instance = yield* inAuth(auth.auth);
  return yield* Effect.promise(() => instance.$context);
});

/**
 * The person a browser's session is, read fresh, in their own session:
 * none for staff acting as them. A change (`write`) also needs a trusted
 * origin; a read carries none.
 */
const personOf = (write: boolean) =>
  Effect.gen(function* () {
    const auth = yield* Auth;
    const request = yield* HttpServerRequest;
    if (write) {
      const origin = request.headers["origin"];
      if (origin === undefined || !trustedOriginsOf(auth.settings).includes(origin))
        return Option.none();
    }
    const session = yield* inAuth(
      auth.api.getSession({
        headers: new globalThis.Headers(Object.entries(request.headers)),
        query: { disableCookieCache: true },
      }),
    ).pipe(Effect.orElseSucceed(() => null));
    if (
      session === null ||
      (session.session as { readonly impersonatedBy?: string | null }).impersonatedBy
    ) {
      return Option.none();
    }
    return Option.some(session);
  });

/** The choice about the web app's measurement: linking what one does in it to one's account, and recording sessions. */
const MeasurementChoice = Schema.Literals(["granted", "refused"]);
type MeasurementChoice = typeof MeasurementChoice.Type;

/**
 * How long a choice stands, a consent as a refusal, before the person is
 * asked again: six months, as the CNIL calls good practice.
 */
const choiceStandsFor = Duration.days(183);

/** The two columns of the person's row the choice is kept in, as Better Auth gives them back. */
const ChoiceRow = Schema.Struct({
  measurement: MeasurementChoice.pipe(Schema.NullOr, Schema.optional),
  measurementAt: Schema.Union([Schema.DateTimeUtcFromDate, Schema.DateTimeUtcFromString]).pipe(
    Schema.NullOr,
    Schema.optional,
  ),
});

/** The choice that still stands at `now`: none once it is older than {@link choiceStandsFor}. */
const standingChoice = (row: unknown, now: DateTime.Utc) => {
  const decoded = Schema.decodeUnknownOption(ChoiceRow)(row);
  if (Option.isNone(decoded)) return null;
  const { measurement, measurementAt } = decoded.value;
  if (measurement == null || measurementAt == null) return null;
  return DateTime.isLessThan(now, DateTime.addDuration(measurementAt, choiceStandsFor))
    ? { choice: measurement, decidedAt: DateTime.formatIso(measurementAt) }
    : null;
};

/** Looks up one Better Auth `user` row by id, returning `null` if absent or unreadable. */
export const userRow = (userId: string) =>
  Effect.flatMap(authContext, (context) =>
    Effect.promise(() =>
      context.adapter.findOne<Record<string, unknown>>({
        model: "user",
        where: [{ field: "id", value: userId }],
      }),
    ),
  ).pipe(Effect.orElseSucceed(() => null));

/** Authenticates a staff session on a server route, returning a 401/403 response on refusal. */
export const authenticateStaff = (write: boolean) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const authenticator = yield* Authenticator;
    const actor = yield* authenticator.authenticate(request.headers, { write }).pipe(Effect.option);
    if (actor._tag === "None") {
      return {
        _tag: "Denied" as const,
        response: noStoreJson(401, { _tag: "Unauthorized" }),
      };
    }
    if (actor.value._tag !== "Staff") {
      return {
        _tag: "Denied" as const,
        response: noStoreJson(403, { _tag: "StaffOnly" }),
      };
    }
    return { _tag: "Staff" as const, staffId: actor.value.staffId };
  });

const signInMethodsOf = (userId: string) =>
  Effect.flatMap(authContext, (context) =>
    Effect.promise(() => context.internalAdapter.findAccounts(userId)).pipe(
      Effect.map((accounts) =>
        accounts.map((account) => ({
          providerId: account.providerId,
          createdAt: account.createdAt,
        })),
      ),
    ),
  );

/**
 * `GET /api/me`: what the web app reads of the person's account beside the
 * session: whether they have a password (an account a sign-in provider
 * made has none until they set one), and their measurement choice that
 * still stands, else null. 401 without a session of their own.
 */
const me = Effect.gen(function* () {
  const person = yield* personOf(false);
  if (Option.isNone(person)) return noStoreJson(401, { _tag: "Unauthorized" });
  const userId = person.value.user.id;
  const methods = yield* signInMethodsOf(userId);
  const row = yield* userRow(userId);
  return noStoreJson(200, {
    hasPassword: methods.some(({ providerId }) => providerId === "credential"),
    measurement: standingChoice(row, yield* DateTime.now),
  });
});

const ChoiceBody = Schema.Struct({ choice: MeasurementChoice });

/**
 * `PUT /api/me/measurement` `{ choice }`: keeps the person's choice about
 * the web app's measurement, on the server's clock, for them in their own
 * session (never staff acting as them) from a trusted origin. Answers the
 * choice as `GET /api/me` will.
 */
const chooseMeasurement = Effect.gen(function* () {
  const request = yield* HttpServerRequest;
  const person = yield* personOf(true);
  if (Option.isNone(person)) return noStoreJson(401, { _tag: "Unauthorized" });
  const body = yield* request.json.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(ChoiceBody)),
    Effect.option,
  );
  if (Option.isNone(body))
    return noStoreJson(400, { _tag: "BadRequest", message: "Send { choice: granted | refused }." });
  const now = yield* DateTime.now;
  const context = yield* authContext;
  yield* Effect.promise(() =>
    context.internalAdapter.updateUser(person.value.user.id, {
      measurement: body.value.choice,
      measurementAt: DateTime.toDateUtc(now),
    }),
  );
  return noStoreJson(200, { choice: body.value.choice, decidedAt: DateTime.formatIso(now) });
});

const ConsentRow = Schema.Struct({
  id: Schema.String,
  clientId: Schema.String,
  userId: Schema.String.pipe(Schema.NullOr, Schema.optional),
  referenceId: Schema.String.pipe(Schema.NullOr, Schema.optional),
  scopes: Schema.optional(Schema.Unknown),
  createdAt: Schema.optional(Schema.Unknown),
});

const consentsOf = (userId: string) =>
  Effect.flatMap(authContext, (context) =>
    Effect.promise(() =>
      context.adapter.findMany<Record<string, unknown>>({
        model: "oauthConsent",
        where: [{ field: "userId", value: userId }],
      }),
    ),
  ).pipe(
    Effect.map((rows) =>
      rows.flatMap((row) => Option.toArray(Schema.decodeUnknownOption(ConsentRow)(row))),
    ),
  );

/**
 * `POST /api/me/applications/{consentId}/revoke`: stops an application
 * acting for the person: its refresh tokens and access tokens issued under
 * that consent (same client, same workspace) are deleted, then the consent.
 * An access token already handed out is a JWT checked where it is used: it
 * lasts its fifteen minutes at most, and cannot be renewed. 404 for a
 * consent that is not the person's; 204 once done.
 */
const revokeApplication = Effect.gen(function* () {
  const params = yield* HttpRouter.params;
  const person = yield* personOf(true);
  if (Option.isNone(person)) return noStoreJson(401, { _tag: "Unauthorized" });
  const userId = person.value.user.id;
  const consent = (yield* consentsOf(userId)).find(({ id }) => id === params["consentId"]);
  if (consent === undefined) return noStoreJson(404, { _tag: "ConsentNotFound" });
  const context = yield* authContext;
  const grantWhere = [
    { field: "userId", value: userId },
    { field: "clientId", value: consent.clientId },
    { field: "referenceId", value: consent.referenceId ?? null },
  ];
  yield* Effect.promise(() =>
    context.adapter.transaction(async (trx) => {
      await trx.delete({
        model: "oauthConsent",
        where: [{ field: "id", value: consent.id }],
      });
      await trx.deleteMany({
        model: "oauthAccessToken",
        where: grantWhere,
      });
      await trx.deleteMany({
        model: "oauthRefreshToken",
        where: grantWhere,
      });
    }),
  );
  return HttpServerResponse.empty({ status: 204 });
});

export const isoOf = (value: unknown): string | null =>
  value instanceof Date ? value.toISOString() : typeof value === "string" ? value : null;

/**
 * `GET /api/me/export`: the right of access, a copy of what this server
 * keeps of the person's account, for them in their own session: their
 * account (name, address, language, whether it is confirmed, its two-step
 * verification, when it was made), how they sign in (each method and since
 * when, never a secret), their sessions (when each started and ends, the
 * address and browser it came from), their measurement choice, the
 * applications acting for them, and the workspaces they are in with their
 * role; then what each model keeps of them (`PersonalData.ts`): the posts
 * and articles they wrote, and the whole of each workspace they alone
 * belong to (posts, articles, files, social accounts, webhook endpoints,
 * direct conversations, ad accounts and boosts, the assistant's daily
 * counts), their own agent skills, their notices and choices, the audit
 * logs of what they did, and whether a legal hold keeps their account's
 * identification. Saved as
 * a JSON file. Each copy is told to the account's address, so a copy
 * someone else took with a stolen session is noticed.
 */
const exportData = Effect.gen(function* () {
  const request = yield* HttpServerRequest;
  const person = yield* personOf(false);
  if (Option.isNone(person)) return noStoreJson(401, { _tag: "Unauthorized" });
  const userId = person.value.user.id;
  const context = yield* authContext;
  const row = (yield* userRow(userId)) ?? {};
  const now = yield* DateTime.now;
  const sessions = yield* Effect.promise(() => context.internalAdapter.listSessions(userId));
  const access = yield* AccessInternalApi.Client;
  const { workspaces } = yield* access
    .WorkspacesOf({ userId: UserId.make(userId) })
    .pipe(Effect.orDie);
  const body = {
    exportedAt: DateTime.formatIso(now),
    account: {
      id: userId,
      name: row["name"] ?? null,
      email: row["email"] ?? null,
      emailVerified: row["emailVerified"] === true,
      image: row["image"] ?? null,
      locale: row["locale"] ?? "en",
      twoStepEnabled: row["twoFactorEnabled"] === true,
      createdAt: isoOf(row["createdAt"]),
    },
    signInMethods: (yield* signInMethodsOf(userId)).map(({ providerId, createdAt }) => ({
      method: providerId === "credential" ? "password" : providerId,
      since: isoOf(createdAt),
    })),
    sessions: sessions.map((session) => ({
      createdAt: isoOf(session.createdAt),
      expiresAt: isoOf(session.expiresAt),
      ipAddress: session.ipAddress ?? null,
      userAgent: session.userAgent ?? null,
    })),
    measurement: standingChoice(row, now),
    connectedApplications: (yield* consentsOf(userId)).map((consent) => ({
      clientId: consent.clientId,
      workspaceId: consent.referenceId ?? null,
      scopes: consent.scopes ?? [],
      authorizedAt: isoOf(consent.createdAt),
    })),
    workspaces: workspaces.map(({ workspaceId, name, slug, role }) => ({
      workspaceId,
      name,
      slug,
      role,
    })),
    ...(yield* modelsData(
      UserId.make(userId),
      workspaces.map(({ workspaceId }) => workspaceId),
      cookieOf(request),
    )),
  };
  // Told at each copy, never awaited: a copy someone else took with a stolen session is noticed.
  if (typeof row["email"] === "string") {
    const locale = localeOf(row);
    const auth = yield* Auth;
    const context = yield* Effect.context<never>();
    Effect.runForkWith(context)(
      auth.send({
        _tag: "DataExported",
        to: row["email"],
        locale,
        url: `${auth.settings.publicUrl}${locale === "en" ? "" : `/${locale}`}`,
        via: "web",
      }),
    );
  }
  return HttpServerResponse.jsonUnsafe(body, {
    headers: {
      "cache-control": "no-store",
      "content-disposition": `attachment; filename="peal-account-${DateTime.formatIsoDateUtc(now)}.json"`,
    },
  });
});

/** The person's own routes. */
export const MeRoutes = HttpRouter.addAll([
  HttpRouter.route("GET", "/api/me", me),
  HttpRouter.route("PUT", "/api/me/measurement", chooseMeasurement),
  HttpRouter.route("POST", "/api/me/applications/:consentId/revoke", revokeApplication),
]);

/**
 * The person's copy of their data, which reads every model and the
 * stores (the audit logs' index): served with what `serving` holds.
 */
export const MeExportRoutes = HttpRouter.addAll([
  HttpRouter.route("GET", "/api/me/export", exportData),
]);
