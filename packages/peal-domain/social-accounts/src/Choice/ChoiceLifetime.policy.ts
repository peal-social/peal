import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Choice } from "./Choice.aggregate.ts";
import { DropChoice } from "./DropChoice.rewrite.ts";
import { ChoiceExpired, ExpireChoice } from "./ExpireChoice.command.ts";
import { ChoiceMade } from "./MakeChoice.command.ts";
import { ChoiceOffered } from "./OfferChoice.command.ts";

/**
 * Whenever a choice is offered, arm its expiry; whenever it ends, made or
 * run out, remove it, profiles and all. The token sets of the accounts not
 * picked are the `Tokens` store's to delete with the choice's own expiry.
 */
export class ChoiceLifetime extends Domain.Policy(
  "ChoiceLifetime",
  { from: Choice, on: [ChoiceOffered, ChoiceMade, ChoiceExpired] },
  { description: "Expires a choice nobody made in time, and removes every choice once it ended." },
) {}

export const ChoiceLifetimeLive = ChoiceLifetime.toLayer(
  Effect.gen(function* () {
    const choices = yield* Choice;

    return Effect.fn(function* ({ source, event }) {
      if (event._tag === "ChoiceOffered") {
        yield* choices.schedule(ExpireChoice.make({ choiceId: source.id }), {
          at: event.expiresAt,
          commandId: `expire:${source.id}`,
        });
        return;
      }
      yield* choices
        .rewrite(source, DropChoice.make(), { rewriteId: `drop:${source.id}` })
        .pipe(Effect.orDie);
    });
  }),
);
