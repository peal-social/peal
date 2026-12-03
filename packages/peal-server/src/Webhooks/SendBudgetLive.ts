import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { bulkResendsPerHour, manualSendsPerHour } from "peal-domain-webhooks/Limits";
import { SendBudget, TooManySends } from "peal-domain-webhooks/SendBudget.middleware";
import { type SendKind, SendCounts } from "./SendCounts.ts";

const Payload = Schema.Struct({
  input: Schema.Struct({
    workspaceId: Schema.String,
    deliveryIds: Schema.Unknown.pipe(Schema.Array, Schema.optionalKey),
  }),
});
const decodePayload = Schema.decodeUnknownOption(Payload);

/** How long a count is kept after its hour. */
export const countsKeptFor = Duration.days(1);

/** When a refused send may be tried again, when the count itself is out of reach. */
const unavailableRetry = 60;

/**
 * The model's `SendBudget` middleware over {@link SendCounts}: a test or a
 * single resend counts one against `manualSendsPerHour`, a resend by the
 * many counts the deliveries it names against `bulkResendsPerHour`, taken
 * whole or not at all, per workspace and fixed UTC hour. A count that
 * cannot be kept refuses the send; a command refused after the count
 * gives it back; counts are dropped a day after their hour.
 */
export const SendBudgetLive = Layer.effect(
  SendBudget,
  Effect.gen(function* () {
    const counts = yield* SendCounts;
    return (effect, { payload, rpc }) =>
      Option.match(decodePayload(payload), {
        // Not one of the model's counted commands: nothing to count.
        onNone: () => effect,
        onSome: ({ input }) =>
          Effect.gen(function* () {
            const kind: SendKind = rpc._tag === "ResendDeliveries" ? "bulk" : "single";
            const count = kind === "bulk" ? (input.deliveryIds?.length ?? 0) : 1;
            const allowed = kind === "bulk" ? bulkResendsPerHour : manualSendsPerHour;
            const now = yield* DateTime.now;
            const hourStart = DateTime.startOf(now, "hour");
            const hour = DateTime.toDateUtc(hourStart);
            const retryAfterSeconds = Math.max(
              1,
              Math.ceil(
                Duration.toSeconds(DateTime.distance(now, DateTime.add(hourStart, { hours: 1 }))),
              ),
            );
            const taken = yield* counts
              .take({
                workspaceId: input.workspaceId,
                kind,
                hour,
                count,
                allowed,
                forgetBefore: DateTime.toDateUtc(
                  DateTime.subtractDuration(hourStart, countsKeptFor),
                ),
              })
              .pipe(
                Effect.catchTag("CountUnavailable", () =>
                  Effect.logWarning(
                    "Webhooks: manual sends could not be counted; the send is refused",
                  ).pipe(
                    Effect.andThen(
                      Effect.fail(TooManySends.make({ retryAfterSeconds: unavailableRetry })),
                    ),
                  ),
                ),
              );
            if (!taken) return yield* TooManySends.make({ retryAfterSeconds });
            return yield* effect.pipe(
              Effect.onExit((exit) =>
                Exit.isSuccess(exit)
                  ? Effect.void
                  : counts
                      .giveBack({ workspaceId: input.workspaceId, kind, hour, count })
                      .pipe(Effect.ignore),
              ),
            );
          }),
      });
  }),
);
