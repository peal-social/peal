import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Readers } from "peal-domain-notifications/Systems/Readers.external";
import { People } from "./People.ts";

/**
 * The notifications model's `Readers`, over the account system: the
 * language a person reads and whether their address is confirmed, or gone
 * for an account closed or banned. Never the address nor the name.
 */
export const ReadersLive = Readers.toLayer(
  Effect.gen(function* () {
    const people = yield* People;

    return {
      find: ({ userId }) =>
        Effect.map(people.find(userId), (found) =>
          Option.match(
            Option.filter(found, (person) => !person.banned),
            {
              onNone: () => ({ _tag: "Gone" as const }),
              onSome: (person) => ({
                _tag: "Found" as const,
                locale: person.locale,
                confirmed: person.confirmed,
              }),
            },
          ),
        ),
    };
  }),
);
