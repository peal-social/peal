import * as Domain from "@alchemy.run/domain";
import { UserId } from "peal-domain-shared/User.id";
import * as Effect from "effect/Effect";
import { Activity } from "effect/workflow";
import { digestCommandId } from "../Digest/DigestTiming.policy.ts";
import { Outbox } from "../Email/Outbox.aggregate.ts";
import { Inbox } from "../Inbox/Inbox.aggregate.ts";
import { Preferences } from "../Preferences/Preferences.aggregate.ts";
import { Welcome } from "../Welcome/Welcome.aggregate.ts";
import { welcomeCommandId } from "../Welcome/WelcomeTiming.policy.ts";
import { ClearInbox } from "./ClearInbox.rewrite.ts";
import { DropOutbox } from "./DropOutbox.rewrite.ts";
import { DropPreferences } from "./DropPreferences.rewrite.ts";
import { DropWelcome } from "./DropWelcome.rewrite.ts";

/**
 * Forgets a person, one step each: their digest's and their welcome's
 * deadlines are called off, then their choices, their emails' outbox and
 * their welcome are removed, and what they read is cleared. Their notices'
 * rows went when `PersonForgotten` was recorded. The notices themselves
 * keep the person's bare id among their readers, which names nobody once
 * the account is gone. An email or a digest already on its way finds the
 * person gone and goes no further.
 */
export class ErasePerson extends Domain.Saga(
  "ErasePerson",
  { key: UserId, input: {} },
  { description: "Forgets a closed account's choices, emails, welcome and reading, and calls off its deadlines." },
) {}

export const ErasePersonLive = ErasePerson.toLayer(
  Effect.gen(function* () {
    const preferences = yield* Preferences;
    const outboxes = yield* Outbox;
    const welcomes = yield* Welcome;
    const inboxes = yield* Inbox;
    return Effect.fn(function* ({ key }) {
      yield* Activity.make({
        name: "deadlines",
        // A deadline that already ran, or was never armed, leaves nothing to call off.
        execute: Effect.andThen(
          preferences
            .unschedule(key, digestCommandId(key))
            .pipe(Effect.catchTag(["AlreadyExecuted", "AlreadyCancelled", "NotScheduled"], () => Effect.void)),
          welcomes
            .unschedule(key, welcomeCommandId(key))
            .pipe(Effect.catchTag(["AlreadyExecuted", "AlreadyCancelled", "NotScheduled"], () => Effect.void)),
        ),
      });
      yield* Activity.make({
        name: "preferences",
        execute: preferences.rewrite(key, new DropPreferences()).pipe(Effect.flatMap(preferences.rewritten), Effect.orDie),
      });
      yield* Activity.make({
        name: "outbox",
        execute: outboxes.rewrite(key, new DropOutbox()).pipe(Effect.flatMap(outboxes.rewritten), Effect.orDie),
      });
      yield* Activity.make({
        name: "welcome",
        execute: welcomes.rewrite(key, new DropWelcome()).pipe(Effect.flatMap(welcomes.rewritten), Effect.orDie),
      });
      yield* Activity.make({
        name: "inbox",
        execute: inboxes.rewrite(key, new ClearInbox()).pipe(Effect.flatMap(inboxes.rewritten), Effect.orDie),
      });
    });
  }),
);
