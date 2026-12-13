import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { rateCard } from "peal-contract/rate-card";
import { InternalApi as AuditLogsInternalApi } from "peal-domain-audit-logs/InternalApi.api";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { Authenticator } from "../Auth/Authenticator.ts";
import { dateAt } from "../Dates.ts";
import { randomUuid } from "../RandomIds.ts";
import { RateWindows, requestsPerMinuteConfig, windowOf } from "./RateLimit.ts";
import { maxWorkspacePerMinute, WorkspaceLimits } from "./WorkspaceLimits.ts";

// The public API's rate limit as staff read it on the console's rate-limits
// page: the limits this server applies, and the callers that sent the most
// in a minute over the last ten (what `api.rate_windows` keeps), each named
// by its key's id or its application's client id and person, never a secret.

const answer = <T>(status: number, body: T) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { "cache-control": "no-store" } });

/** How many minutes back the page reads: what the windows keep. */
export const minutesRead = 10;

/** How many of the busiest minutes the page lists. */
export const callersListed = 50;

/** A caller as the windows name it: `key:<id>`, or `app:<client id>:<user id>`. */
export const callerOf = (subject: string) => {
  const [kind = "", ...rest] = subject.split(":");
  if (kind === "key")
    return { kind: "key" as const, keyId: rest.join(":"), clientId: null, userId: null };
  if (kind === "app")
    return {
      kind: "application" as const,
      keyId: null,
      clientId: rest[0] ?? "",
      userId: rest.slice(1).join(":") || null,
    };
  return { kind: "other" as const, keyId: null, clientId: null, userId: null };
};

/** Staff in their own session: their id, or the answer that refuses anyone else. */
const staffOf = (write: boolean) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const authenticator = yield* Authenticator;
    const actor = yield* authenticator
      .authenticate(request.headers, { write, staff: true })
      .pipe(Effect.option);

    if (actor._tag === "None") return Result.fail(answer(401, { _tag: "Unauthorized" }));
    if (actor.value._tag !== "Staff") return Result.fail(answer(403, { _tag: "StaffOnly" }));
    const staffId: string = actor.value.staffId;
    return Result.succeed(staffId);
  });

/**
 * `GET /staff/rate-limits`: `{ perMinute, withoutPaymentMethod, since,
 * callers, workspaces }`, for staff in their own session (401 or 403
 * otherwise). `perMinute` is `PEAL_API_REQUESTS_PER_MINUTE`,
 * `withoutPaymentMethod` the rate card's limit for a billing account
 * without one where the server bills; each caller's minute says whether it
 * went past `perMinute` (a caller on the free tier is held at the lower
 * figure too, which the windows do not tell apart). `workspaces` are the
 * limits staff set for one workspace, each with its reason, who set it and
 * when.
 */
const rateLimits = (perMinute: number) =>
  Effect.gen(function* () {
    const staff = yield* staffOf(false);
    if (Result.isFailure(staff)) return staff.failure;
    const windows = yield* RateWindows;
    const nowMillis = yield* Clock.currentTimeMillis;
    const since = dateAt(windowOf(nowMillis).getTime() - (minutesRead - 1) * 60_000);
    const busiest = yield* windows.busiest(since, callersListed);
    const own = yield* (yield* WorkspaceLimits).list;

    return answer(200, {
      perMinute,
      withoutPaymentMethod: rateCard.apiRequestsPerMinute.withoutPaymentMethod,
      since: since.toISOString(),
      callers: busiest.map(({ subject, window, count }) => ({
        ...callerOf(subject),
        minute: window.toISOString(),
        count,
        overLimit: count > perMinute,
      })),
      workspaces: own.map((limit) => ({ ...limit, setAt: limit.setAt.toISOString() })),
    });
  });

const LimitBody = Schema.Struct({
  reason: StaffReason,
  /** What each key and application of the workspace may send a minute; null gives it the server's again. */
  requestsPerMinute: Schema.NullOr(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxWorkspacePerMinute })),
  ),
});

/**
 * `PUT /staff/rate-limits/{workspaceId}` `{ reason, requestsPerMinute }`:
 * sets the workspace's own rate limit, or gives it the server's again
 * (null), as main's staff could; kept in the staff's audit log first, with
 * the reason and the limit (`apiStaff.setRequestLimit`, a year). It holds
 * within a minute, as each process reads a limit again after one.
 */
const setLimit = Effect.gen(function* () {
  const staff = yield* staffOf(true);
  if (Result.isFailure(staff)) return staff.failure;
  const request = yield* HttpServerRequest;
  const body = yield* request.json.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(LimitBody)),
    Effect.option,
  );
  if (Option.isNone(body)) {
    return answer(400, {
      _tag: "BadRequest",
      message: `Say why, and give a limit from 1 to ${maxWorkspacePerMinute} a minute, or null.`,
    });
  }
  const workspaceId = (yield* HttpRouter.params)["workspaceId"] ?? "";
  if (workspaceId === "") return answer(404, { _tag: "WorkspaceNotFound" });
  const now = yield* DateTime.now;
  const auditLogs = yield* AuditLogsInternalApi.Client;
  const requestId = request.headers["x-request-id"] ?? (yield* randomUuid);
  yield* auditLogs
    .RecordStaffEntry(
      {
        day: calendarDayOf(now),
        staffId: staff.success,
        action: "apiStaff.setRequestLimit",
        reason: body.value.reason,
        result: "success",
        refusal: null,
        surface: "internal",
        targets: [{ type: "workspace", id: workspaceId }],
        requestId,
      },
      { commandId: `staff:${yield* randomUuid}` },
    )
    .pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not keep a rate limit staff set in the staff's audit log", cause),
      ),
    );
  yield* (yield* WorkspaceLimits).set(workspaceId, {
    perMinute: body.value.requestsPerMinute,
    reason: body.value.reason,
    setBy: staff.success,
    setAt: DateTime.toDateUtc(now),
  });

  return answer(200, { workspaceId, requestsPerMinute: body.value.requestsPerMinute });
});

/** The staff's read of the public API's rate limit, and the limits they set for one workspace. */
// The server's limit is read once, when the routes are built: a request never fails on a setting.
export const StaffRateLimitRoutes = Layer.unwrap(
  Effect.map(requestsPerMinuteConfig, (perMinute) =>
    HttpRouter.addAll([
      HttpRouter.route("GET", "/staff/rate-limits", rateLimits(perMinute)),
      HttpRouter.route("PUT", "/staff/rate-limits/:workspaceId", setLimit),
    ]),
  ),
);
