import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Inbox } from "../Inbox/Inbox.aggregate.ts";
import { ErasePerson } from "./ErasePerson.saga.ts";
import { PersonForgotten } from "./ForgetPerson.command.ts";

/** Whenever a person is forgotten, remove what the model kept of them. Keyed by the person: one run. */
export class Forgetting extends Domain.Policy(
  "Forgetting",
  { from: Inbox, on: [PersonForgotten] },
  { description: "Removes what the model kept of a forgotten person." },
) {}

export const ForgettingLive = Forgetting.toLayer(
  Effect.gen(function* () {
    const erasures = yield* ErasePerson;

    return Effect.fn(function* ({ source }) {
      yield* erasures.start(source.id, {});
    });
  }),
);
