import { ActivityInternalApi } from "peal-activity/ActivityInternalApi.api";
import { calendarDayOf } from "peal-kernel/CalendarDay";
import { WorkspaceId } from "peal-kernel/Workspace.id";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { actorFrom } from "../Session.ts";
import { ActivityRecording } from "./ActivityRecording.ts";

// The status the public API answers each of its errors with.
const statusOf: Record<string, number> = {
  BadRequest: 400,
  InvalidDateRange: 400,
  Unauthenticated: 401,
  Forbidden: 403,
  ShortLinkNotFound: 404,
};

const snake = (tag: string) => tag.replace(/[A-Z]/gu, (letter, index) => `${index === 0 ? "" : "_"}${letter.toLowerCase()}`);

/** A request that only reads leaves nothing in the log. */
const reads = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Records each changing request after it is answered, through the activity
 * model's internal Api, with the request's id as the command id so a retry
 * records once. A request with no credential names no workspace and is not
 * kept. A record that fails is logged and never changes the answer.
 */
export const ActivityRecordingLive = Layer.effect(
  ActivityRecording,
  Effect.gen(function* () {
    const activity = yield* ActivityInternalApi.Client;
    return (httpEffect, { endpoint, group }) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest;
        if (reads.has(request.method)) return yield* httpEffect;
        const exit = yield* Effect.exit(httpEffect);
        const actor = actorFrom(request.headers);
        if (Option.isSome(actor) && actor.value._tag === "Member") {
          const member = actor.value;
          const failure = Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none();
          const tag = Option.map(failure, (error) => (error as { readonly _tag?: string })._tag ?? "Error");
          const requestId = Option.getOrElse(Headers.get(request.headers, "x-request-id"), () => crypto.randomUUID());
          yield* activity
            .RecordActivity(
              {
                workspaceId: Option.getOrElse(
                  Option.map(Headers.get(request.headers, "peal-workspace"), (id) => WorkspaceId.make(id)),
                  () => member.workspaceId,
                ),
                day: calendarDayOf(yield* DateTime.now),
                operation: `${group.identifier}.${endpoint.identifier}`,
                status: Exit.isSuccess(exit) ? exit.value.status : Option.match(tag, { onNone: () => 500, onSome: (t) => statusOf[t] ?? 500 }),
                errorCode: Option.getOrNull(Option.map(tag, snake)),
                actor: { _tag: "user", userId: member.userId },
                // The stand-in credential is a person's session.
                via: "session",
                application: null,
                impersonated: false,
                objectIds: {},
                requestId,
              },
              { commandId: requestId },
            )
            .pipe(Effect.catchCause((cause) => Effect.logWarning("Could not keep a request in the activity log", cause)));
        }
        return yield* exit;
      });
  }),
);
