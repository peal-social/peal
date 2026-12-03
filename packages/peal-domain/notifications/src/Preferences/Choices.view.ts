import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { NotSignedIn } from "peal-domain-shared/NotSignedIn.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { NotYours } from "../NotYours.rejection.ts";
import { owner } from "../Owner.ts";
import { Choice } from "./ChoosePreferences.command.ts";
import { defaultEmail } from "./Email.ts";
import { Preferences } from "./Preferences.aggregate.ts";

/**
 * A person's notification choices, as they now stand. A person who never
 * chose has none: a client shows `defaultEmail`, which the model applies.
 */
export class Choices extends Domain.View(
  "Choices",
  {
    from: [Preferences],
    key: Preferences,
    middleware: [Session],
    rejects: [NotSignedIn, PersonRequired, NotYours],
    state: Choice,
    initial: { email: defaultEmail, everyPost: false },
    evolve: {
      PreferencesChosen: (_, e) => ({ email: e.email, everyPost: e.everyPost }),
      DigestTurnedOff: (s) => ({ ...s, email: { ...s.email, weeklyDigest: false } }),
    },
  },
  {
    description:
      "Your notification choices: which notices you also get by email, the weekly digest, and whether you hear of every post. None until you first choose, which means the defaults: email for failed, unconfirmed and reviewed posts, social accounts to reconnect, stopped rules and feeds, and failing webhooks; not for published posts, comments or the digest. Yours alone.",
  },
) {}

/** The person themself, or staff acting as them, who read. */
export const ChoicesLive = Choices.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* owner(request.key.id, false);
    }),
  ),
);
