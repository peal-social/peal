import { RuntimeContext } from "alchemy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Cookies from "effect/http/Cookies";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { InternalApi as AuditLogsInternalApi } from "peal-domain-audit-logs/InternalApi.api";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { randomUuid } from "../RandomIds.ts";
import { Auth } from "./Auth.ts";
import { Authenticator, holdsStaffRole } from "./Authenticator.ts";
import {
  type AccountAction,
  banHolds,
  refusalOf,
  refusalTags,
  type RuledRequest,
} from "./StaffAccountRules.ts";

// What staff do to an account from the console: ban it and lift the ban,
// act as it for an hour, and stop, sign it out everywhere, send its
// confirmation link again, and reset its second step. Accounts are Better Auth's, so these are
// routes of the server's own beside the staff's reads (`StaffUsers.ts`),
// which call the admin plugin's functions (its own routes answer 404,
// `disabledPaths`). Each takes a reason, and each, done or refused, is kept
// in the staff's audit log (`accountsStaff.<action>`), bans and their
// lifting five years, the rest a year.

/** Better Auth would not end the session's acting as someone. */
class NotActing extends Schema.TaggedError<NotActing, { readonly brand: unique symbol }>()(
  "NotActing",
  {},
) {}

const answer = <T>(status: number, body: T) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });

const inAuth = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

/** The staff's audit log's name for each action. */
const actionNames = {
  ban: "accountsStaff.ban",
  unban: "accountsStaff.unban",
  impersonate: "accountsStaff.impersonate",
  stop: "accountsStaff.stopImpersonating",
  signOut: "accountsStaff.signOutEverywhere",
  resendConfirmation: "accountsStaff.resendConfirmation",
  resetTwoStep: "accountsStaff.resetTwoStep",
} as const;

/** Keeps one action in the staff's audit log; a record that fails is logged, never the action's answer. */
const keep = (entry: {
  readonly staffId: string;
  readonly action: keyof typeof actionNames;
  readonly userId: string;
  readonly reason: StaffReason | null;
  readonly refusal: string | null;
  /** A ban with no end: the staff's audit log keeps it while it holds. */
  readonly untilLifted?: boolean;
}) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const auditLogs = yield* AuditLogsInternalApi.Client;
    const requestId = request.headers["x-request-id"] ?? (yield* randomUuid);
    const now = yield* DateTime.now;
    yield* auditLogs.RecordStaffEntry(
      {
        day: calendarDayOf(now),
        staffId: entry.staffId,
        action: actionNames[entry.action],
        reason: entry.reason,
        result: entry.refusal === null ? "success" : "failure",
        refusal: entry.refusal,
        surface: "internal",
        targets: [{ type: "user", id: entry.userId }],
        requestId,
        ...(entry.untilLifted === true ? { untilLifted: true } : {}),
      },
      { commandId: `staff:${yield* randomUuid}` },
    );
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning(
        "Could not keep a staff action on an account in the staff's audit log",
        cause,
      ),
    ),
  );

const Reasoned = Schema.Struct({ reason: StaffReason });
const BanBody = Schema.Struct({
  reason: StaffReason,
  /** When the ban ends; null for a ban until staff lift it. */
  expiresAt: Schema.NullOr(Schema.DateTimeUtcFromString),
});

interface StaffTargetUserRow {
  readonly banExpires?: unknown;
  readonly banned?: unknown;
  readonly role?: unknown;
  readonly emailVerified?: unknown;
  readonly twoFactorEnabled?: unknown;
  readonly email?: unknown;
}

/** The account an action names, as the rules read it; none for an unknown id. */
const targetOf = (userId: string) =>
  Effect.gen(function* () {
    const auth = yield* Auth;
    const instance = yield* inAuth(auth.auth);
    const context = yield* Effect.promise(() => instance.$context);
    const row = yield* Effect.promise(() =>
      context.adapter.findOne<StaffTargetUserRow>({
        model: "user",
        where: [{ field: "id", value: userId }],
      }),
    ).pipe(Effect.orElseSucceed(() => null));

    if (row === null) return Option.none();
    const ends = row.banExpires;
    const expiresAt =
      ends instanceof Date || Predicate.isString(ends)
        ? DateTime.make(ends)
        : Option.none<DateTime.Utc>();
    const now = yield* DateTime.now;

    return Option.some({
      userId,
      banned: banHolds(row.banned === true, expiresAt, now),
      staff: holdsStaffRole(Predicate.isString(row.role) ? row.role : null),
      confirmed: row.emailVerified === true,
      twoStep: row.twoFactorEnabled === true,
      email: Predicate.isString(row.email) ? row.email : null,
    });
  });

/** The headers of a browser's request, as Better Auth reads them. */
const headersOf = (request: HttpServerRequest) =>
  new globalThis.Headers(Object.entries(request.headers));

/** A reply that carries the cookies Better Auth set (an impersonation's start or end). */
const withCookies = <T>(status: number, body: T, headers: globalThis.Headers) =>
  HttpServerResponse.jsonUnsafe(body, {
    status,
    headers: { "cache-control": "no-store" },
  }).pipe(HttpServerResponse.mergeCookies(Cookies.fromSetCookie(headers.getSetCookie())));

/**
 * One action on the account `:userId`, by staff in their own session from a
 * trusted origin (the session's rule for every staff command): the body
 * read with `body`, the rules checked, then `act`. 401 or 403 for anyone
 * else, 400 without a reason, 404 for an unknown account, 409
 * with the refusal's tag (`refusalTags`) and `reason` when the rules
 * refuse it.
 */
const onAccount = <B extends { readonly reason: StaffReason }, E, R>(
  action: AccountAction,
  body: Schema.Decoder<B>,
  ruled: (body: B) => RuledRequest,
  act: (input: {
    readonly staffId: string;
    readonly userId: string;
    readonly body: B;
  }) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const authenticator = yield* Authenticator;
    const actor = yield* authenticator
      .authenticate(request.headers, { write: true, staff: true })
      .pipe(Effect.option);
    if (actor._tag === "None") return answer(401, { _tag: "Unauthorized" });
    if (actor.value._tag !== "Staff") return answer(403, { _tag: "StaffOnly" });
    const staffId: string = actor.value.staffId;
    const decoded = yield* request.json.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(body)),
      Effect.option,
    );
    if (Option.isNone(decoded))
      return answer(400, { _tag: "BadRequest", message: "Say why, in 1 to 500 characters." });
    const userId = (yield* HttpRouter.params)["userId"] ?? "";
    const target = yield* targetOf(userId);
    if (Option.isNone(target)) return answer(404, { _tag: "UserNotFound" });
    const input = decoded.value;
    const now = yield* DateTime.now;
    const refused = refusalOf(staffId, target.value, ruled(input), now);
    if (Option.isSome(refused)) {
      const tag = refusalTags[refused.value];
      yield* keep({ staffId, action, userId, reason: input.reason, refusal: tag });
      return answer(409, { _tag: tag, reason: refused.value });
    }
    const done = yield* act({ staffId, userId, body: input });
    const request_ = ruled(input);
    const untilLifted = request_.action === "ban" && Option.isNone(request_.expiresAt);
    yield* keep({ staffId, action, userId, reason: input.reason, refusal: null, untilLifted });

    return done;
  });

/**
 * `POST /staff/users/{userId}/ban` `{ reason, expiresAt }`: bans the account
 * until `expiresAt`, or until staff lift it (null), and ends its sessions,
 * any staff acting as it included. The reason is the ban's, which the
 * account is told when it tries to sign in, and the audit log's.
 */
const ban = onAccount(
  "ban",
  BanBody,
  ({ expiresAt }) => ({ action: "ban", expiresAt: Option.fromNullOr(expiresAt) }),
  ({ userId, body }) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest;
      const auth = yield* Auth;
      const instance = yield* inAuth(auth.auth);
      const now = yield* DateTime.now;
      const seconds =
        body.expiresAt === null
          ? undefined
          : Math.ceil(
              (DateTime.toEpochMillis(body.expiresAt) - DateTime.toEpochMillis(now)) / 1000,
            );
      yield* Effect.promise(() =>
        instance.api.banUser({
          body: {
            userId,
            banReason: body.reason,
            ...(seconds === undefined ? {} : { banExpiresIn: seconds }),
          },
          headers: headersOf(request),
        }),
      );

      return answer(200, {
        banned: true,
        expiresAt: body.expiresAt === null ? null : DateTime.formatIso(body.expiresAt),
      });
    }),
);

/** `POST /staff/users/{userId}/unban` `{ reason }`: lifts the ban that holds the account. */
const unban = onAccount(
  "unban",
  Reasoned,
  () => ({ action: "unban" }),
  ({ userId }) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest;
      const auth = yield* Auth;
      const instance = yield* inAuth(auth.auth);
      yield* Effect.promise(() =>
        instance.api.unbanUser({ body: { userId }, headers: headersOf(request) }),
      );

      return answer(200, { banned: false });
    }),
);

/**
 * `POST /staff/users/{userId}/impersonate` `{ reason }`: signs the staff
 * member's browser in as the account for an hour (the admin plugin keeps
 * their own session aside), with the cookies of that session. While it
 * lasts, the web app shows a banner with the way back, the account's
 * workspaces withhold what staff may not do in someone's name, and each
 * command sent is kept in the staff's audit log too.
 */
const impersonate = onAccount(
  "impersonate",
  Reasoned,
  () => ({ action: "impersonate" }),
  ({ userId }) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest;
      const auth = yield* Auth;
      const instance = yield* inAuth(auth.auth);
      const { headers } = yield* Effect.promise(() =>
        instance.api.impersonateUser({
          body: { userId },
          headers: headersOf(request),
          returnHeaders: true,
        }),
      );

      return withCookies(200, { impersonating: userId }, headers);
    }),
);

/**
 * `POST /staff/users/{userId}/sign-out` `{ reason }`: ends every session of
 * the account, on every device (a stolen session, a shared computer).
 */
const signOut = onAccount(
  "signOut",
  Reasoned,
  () => ({ action: "signOut" }),
  ({ userId }) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest;
      const auth = yield* Auth;
      const instance = yield* inAuth(auth.auth);
      yield* Effect.promise(() =>
        instance.api.revokeUserSessions({ body: { userId }, headers: headersOf(request) }),
      );

      return answer(200, { signedOut: true });
    }),
);

/**
 * `POST /staff/users/{userId}/resend-confirmation` `{ reason }`: sends the
 * account's address its confirmation link again, for a person whose first
 * one went astray. 409 `AddressConfirmed` once it is confirmed.
 */
const resendConfirmation = onAccount(
  "resendConfirmation",
  Reasoned,
  () => ({ action: "resendConfirmation" }),
  ({ userId }) =>
    Effect.gen(function* () {
      const target = yield* targetOf(userId);
      const email = Option.flatMap(target, (each) => Option.fromNullOr(each.email));
      if (Option.isNone(email)) return answer(404, { _tag: "UserNotFound" });
      const auth = yield* Auth;
      const instance = yield* inAuth(auth.auth);
      yield* Effect.promise(() =>
        instance.api.sendVerificationEmail({ body: { email: email.value } }),
      );

      return answer(200, { sent: true });
    }),
);

/**
 * `POST /staff/users/{userId}/reset-two-step` `{ reason }`: turns the
 * account's second step off and forgets its secret and backup codes, for a
 * person who lost their device; they sign in with their password alone and
 * may set it up again. Never staff's own, nor another staff member's.
 */
const resetTwoStep = onAccount(
  "resetTwoStep",
  Reasoned,
  () => ({ action: "resetTwoStep" }),
  ({ userId }) =>
    Effect.gen(function* () {
      const auth = yield* Auth;
      const instance = yield* inAuth(auth.auth);
      const context = yield* Effect.promise(() => instance.$context);
      yield* Effect.promise(() =>
        context.adapter.deleteMany({
          model: "twoFactor",
          where: [{ field: "userId", value: userId }],
        }),
      );
      yield* Effect.promise(() =>
        context.internalAdapter.updateUser(userId, { twoFactorEnabled: false }),
      );

      return answer(200, { twoStep: false });
    }),
);

/**
 * `POST /staff/impersonation/stop`: staff stop acting as the account, from
 * the browser that does, from a trusted origin. Better Auth deletes the
 * session and signs their own back in, with its cookies; the end is kept
 * in the staff's audit log. 401 for a session that acts as no one.
 */
const stop = Effect.gen(function* () {
  const request = yield* HttpServerRequest;
  const auth = yield* Auth;
  const authenticator = yield* Authenticator;
  const actor = yield* authenticator
    .authenticate(request.headers, { write: true })
    .pipe(Effect.option);
  const via = Option.flatMap(actor, (a) =>
    "via" in a && a.via._tag === "Session"
      ? Option.fromUndefinedOr(a.via.impersonatedBy)
      : Option.none(),
  );
  const userId = Option.flatMap(actor, (a) =>
    "userId" in a ? Option.some<string>(a.userId) : Option.none(),
  );
  if (Option.isNone(via) || Option.isNone(userId))
    return answer(401, { _tag: "NotActingAsSomeone" });
  const instance = yield* inAuth(auth.auth);
  const ended = yield* Effect.tryPromise({
    try: () => instance.api.stopImpersonating({ headers: headersOf(request), returnHeaders: true }),
    catch: () => NotActing.make(),
  }).pipe(Effect.option);
  if (Option.isNone(ended)) return answer(401, { _tag: "NotActingAsSomeone" });
  yield* keep({
    staffId: via.value,
    action: "stop",
    userId: userId.value,
    reason: null,
    refusal: null,
  });

  return withCookies(200, { staffId: via.value }, ended.value.headers);
});

/** Staff's actions on accounts. */
export const StaffAccountRoutes = HttpRouter.addAll([
  HttpRouter.route("POST", "/staff/users/:userId/ban", ban),
  HttpRouter.route("POST", "/staff/users/:userId/unban", unban),
  HttpRouter.route("POST", "/staff/users/:userId/impersonate", impersonate),
  HttpRouter.route("POST", "/staff/users/:userId/sign-out", signOut),
  HttpRouter.route("POST", "/staff/users/:userId/resend-confirmation", resendConfirmation),
  HttpRouter.route("POST", "/staff/users/:userId/reset-two-step", resetTwoStep),
  HttpRouter.route("POST", "/staff/impersonation/stop", stop),
]);
