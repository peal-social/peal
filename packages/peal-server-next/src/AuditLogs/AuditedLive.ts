import type * as Domain from "@alchemy.run/domain";
import { objectIdsOf, Surface } from "peal-domain-audit-logs/Entry";
import { InternalApi as AuditLogsInternalApi } from "peal-domain-audit-logs/InternalApi.api";
import { Audited, surfaceHeader } from "peal-domain-shared/Audit.middleware";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MemberApi as ShortLinksApi } from "peal-domain-shortlinks/MemberApi.api";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * The member-facing Apis whose commands are audited. A command's rpc is the
 * same in every Api that serves it, so the middleware cannot tell which Api
 * a call came through: the operation is named from this list instead, as
 * `<api>.<Command>`. A new member-facing Api joins it.
 *
 * Keyed by the command's own rpc, not its tag: tags are unique within a
 * model only, so two models may each have a `ChooseDefault`, and each is
 * named after its own Api.
 */
const audited: ReadonlyArray<Domain.Api.Any> = [ShortLinksApi];

const operations = new Map<unknown, string>(
  audited.flatMap((api) => api.commands.map((command) => [command.rpc, `${api.apiName}.${command.tag}`] as const)),
);

const decodeSurface = Schema.decodeUnknownOption(Surface);
const Payload = Schema.Struct({
  commandId: Schema.optional(Schema.NullOr(Schema.String)),
  input: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
});
const decodePayload = Schema.decodeUnknownOption(Payload);

/**
 * The `Audited` middleware: around each command, records it through the
 * audit logs' internal Api with the workspace and the actor from
 * `CurrentActor`, the operation, how it ended, the surface the entry route
 * set, and the request's id as the command id (so a retried request is
 * recorded once). A record that fails is logged and never changes the
 * command's answer. Only a member's command is recorded: it names its
 * workspace.
 */
export const AuditedLive = Layer.effect(
  Audited,
  Effect.gen(function* () {
    const auditLogs = yield* AuditLogsInternalApi.Client;
    return (effect, { rpc, payload, headers }) =>
      Effect.gen(function* () {
        const actor = yield* CurrentActor;
        const exit = yield* Effect.exit(effect);
        if (actor._tag !== "Member") return yield* exit;
        const failure = Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none();
        const outcome = Exit.isSuccess(exit)
          ? "succeeded"
          : Option.match(failure, {
              onNone: () => "failed",
              onSome: (error) =>
                typeof error === "object" && error !== null && "_tag" in error && typeof error._tag === "string"
                  ? error._tag
                  : "failed",
            });
        const call = decodePayload(payload);
        const requestId = Option.getOrElse(
          Option.orElse(Headers.get(headers, "x-request-id"), () =>
            Option.flatMap(call, (p) => Option.fromNullishOr(p.commandId)),
          ),
          () => crypto.randomUUID(),
        );
        yield* auditLogs
          .RecordEntry(
            {
              workspaceId: actor.workspaceId,
              day: calendarDayOf(yield* DateTime.now),
              operation: operations.get(rpc) ?? `unknown.${rpc._tag}`,
              outcome,
              surface: Option.getOrElse(Option.flatMap(Headers.get(headers, surfaceHeader), decodeSurface), () => "internal" as const),
              actor: { _tag: "user", userId: actor.userId },
              objectIds: Option.match(call, { onNone: () => ({}), onSome: (p) => objectIdsOf(p.input ?? {}) }),
              requestId,
            },
            { commandId: requestId },
          )
          .pipe(Effect.catchCause((cause) => Effect.logWarning("Could not keep a command in the audit log", cause)));
        return yield* exit;
      });
  }),
);
