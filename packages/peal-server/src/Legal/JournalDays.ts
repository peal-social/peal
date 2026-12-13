import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import { InternalApi as LegalInternalApi } from "peal-domain-legal/InternalApi.api";
import type { CalendarDay } from "peal-domain-shared/CalendarDay";

/**
 * Marks the days the connection journal holds connections of, so each
 * day's term is armed: the journal writer asks it for the day of every
 * line it keeps.
 */
export class JournalDays extends Context.Service<
  JournalDays,
  {
    /** The journal holds connections of this UTC day. Never fails: a send that fails is logged and tried again with the next line. */
    readonly open: (day: CalendarDay) => Effect.Effect<void>;
  }
>()("Peal/Legal/JournalDays") {}

/**
 * {@link JournalDays} over the legal model's in-process internal client:
 * `OpenJournalDay` once per day and per process, with the command id
 * `open:<day>`, so every process that opens the same day records it once.
 */
export const JournalDaysLive = Layer.effect(
  JournalDays,
  Effect.gen(function* () {
    const legal = yield* LegalInternalApi.Client;
    const context = yield* Effect.context<Domain.Api.ClientKey<"legal-internal">>();
    const opened = yield* Ref.make<ReadonlySet<string>>(new Set());

    return {
      open: (day) =>
        Effect.gen(function* () {
          if ((yield* Ref.get(opened)).has(day)) return;
          yield* legal.OpenJournalDay({ day }, { commandId: `open:${day}` });
          yield* Ref.update(opened, (days) => new Set([...days, day]));
        }).pipe(
          Effect.provide(context),
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not open a day of the connection journal", cause),
          ),
        ),
    };
  }),
);
