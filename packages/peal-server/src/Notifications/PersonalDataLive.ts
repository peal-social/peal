import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { MemberApi as NotificationsApi } from "peal-domain-notifications/MemberApi.api";
import { PersonalData } from "peal-domain-notifications/PersonalData";
import { defaultEmail } from "peal-domain-notifications/Preferences/Email";
import { AsPerson } from "../Auth/AsPerson.ts";

/**
 * The notifications' part of a person's copy of their data, read as them
 * in their own session: every notice of theirs (`List`), read or not, and
 * their choices (`Choices`). A read that fails fails the copy: these are
 * the person's own, which nothing withholds from them.
 */
export const NotificationsPersonalDataLive = Layer.effect(
  PersonalData,
  Effect.gen(function* () {
    const client = yield* NotificationsApi.Client;
    const person = yield* AsPerson;

    return PersonalData.of({
      of: (subject) =>
        Effect.all(
          {
            notices: client.List.entries(
              { userId: subject.userId },
              { headers: person.headers() },
            ).pipe(Stream.runCollect),
            // A person who never chose has the view's first state: the defaults.
            preferences: client.Choices.get(subject.userId, { headers: person.headers() }).pipe(
              Effect.map((choice) => choice ?? { email: defaultEmail, everyPost: false }),
            ),
          },
          { concurrency: 1 },
        ).pipe(Effect.orDie),
    });
  }),
);
