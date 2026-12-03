import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { member, person, staff } from "peal-domain-shared/Actor";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { NotSignedIn } from "peal-domain-shared/NotSignedIn.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { InvalidCursor } from "../src/InvalidCursor.rejection.ts";
import { Connections } from "../src/Journal/Connections.query.ts";
import { ExpireJournalDay } from "../src/Journal/ExpireJournalDay.command.ts";
import { JournalDay } from "../src/Journal/JournalDay.aggregate.ts";
import { JournalDayOpened, OpenJournalDay } from "../src/Journal/OpenJournalDay.command.ts";
import { alex, at, connection, journalOf, sam, storyWith, ws } from "./fixtures.ts";

const day = CalendarDay.make("2026-11-20");
const inSession = { _tag: "Session", secondFactor: false } as const;
const book = JournalDay.ref(day);

describe("a person's own connections", () => {
  it.effect("are listed to them, newest first, and to nobody else", () =>
    storyWith(
      journalOf(
        connection("c-1", "2026-11-20T08:00:00Z"),
        connection("c-2", "2026-11-20T09:00:00Z", { signedInWith: "OAuth" }),
        connection("c-3", "2026-11-20T10:00:00Z", { userId: alex }),
      ),
    )(
      ...at("2026-11-21T00:00:00Z"),
      Story.provide(CurrentActor, member(ws, ["post:read"], sam, inSession)),
      Story.query(Connections, {}, [
        { id: "c-2", signedInWith: "OAuth" },
        { id: "c-1", address: "2001:db8::1" },
      ]),
      Story.query(Connections, {}, [{ id: "c-2" }], { take: 1 }),
      Story.query(Connections, {}, undefined, { after: "not-a-cursor" }),
      Story.rejected(InvalidCursor.make()),
      // Signed in in no workspace, the same.
      Story.provide(CurrentActor, person("user-alex")),
      Story.query(Connections, {}, [{ id: "c-3" }]),
      Story.provide(CurrentActor, staff("staff-7")),
      Story.query(Connections, {}),
      Story.rejected(NotSignedIn.make()),
    ),
  );

  it.effect(
    "are read in person only: never by a key, an application, the agent or staff acting as them",
    () =>
      storyWith(journalOf(connection("c-1", "2026-11-20T08:00:00Z")))(
        ...at("2026-11-21T00:00:00Z"),
        Story.provide(
          CurrentActor,
          member(ws, ["post:read"], sam, { _tag: "ApiKey", keyId: "key-1" }),
        ),
        Story.query(Connections, {}),
        Story.rejected(PersonRequired.make()),
        Story.provide(CurrentActor, person(sam, { _tag: "OAuth", clientId: "client-1" })),
        Story.query(Connections, {}),
        Story.rejected(PersonRequired.make()),
        Story.provide(
          CurrentActor,
          member(ws, ["post:read"], sam, { _tag: "Agent", conversationId: "conversation-1" }),
        ),
        Story.query(Connections, {}),
        Story.rejected(PersonRequired.make()),
        Story.provide(
          CurrentActor,
          person(sam, {
            _tag: "Session",
            secondFactor: false,
            impersonatedBy: UserId.make("staff-7"),
          }),
        ),
        Story.query(Connections, {}),
        Story.rejected(PersonRequired.make()),
      ),
  );

  it.effect("stop being read a year after each was made, whatever is still stored", () =>
    storyWith(
      journalOf(
        connection("c-1", "2026-11-20T08:00:00Z"),
        connection("c-2", "2026-12-20T08:00:00Z"),
      ),
    )(
      Story.provide(CurrentActor, member(ws, ["post:read"], sam, inSession)),
      ...at("2027-11-20T07:59:00Z"),
      Story.query(Connections, {}, [{ id: "c-2" }, { id: "c-1" }]),
      ...at("2027-11-20T08:00:01Z"),
      Story.query(Connections, {}, [{ id: "c-2" }]),
    ),
  );
});

describe("the journal's days", () => {
  it.effect(
    "a day opens once; a year after it ends, it goes with its connections and any older",
    () => {
      const lines = journalOf(
        connection("c-0", "2026-10-01T08:00:00Z"),
        connection("c-1", "2026-11-20T23:59:00Z"),
        connection("c-2", "2026-11-21T00:00:00Z"),
      );
      return storyWith(lines)(
        Story.clock("2026-11-20T08:00:00Z"),
        Story.when(OpenJournalDay.make({ day }), { commandId: `open:${day}` }),
        Story.then(book, JournalDayOpened.make()),
        Story.when(OpenJournalDay.make({ day }), { commandId: "open-again" }),
        Story.then(book),
        Story.clock("2027-11-21T23:59:00Z"),
        Story.then(book),
        // At the term the day expires and is removed: its events and state, and the lines.
        Story.clock("2027-11-22T00:00:00Z"),
        Story.then(book),
        Story.state(book, { opened: false, expired: false }),
      ).pipe(Effect.andThen(Effect.sync(() => assert.deepStrictEqual([...lines.keys()], ["c-2"]))));
    },
  );

  it.effect("its deadline records nothing on a day never opened", () =>
    storyWith()(
      Story.when(ExpireJournalDay.make({ day })),
      Story.then(book),
      Story.state(book, { opened: false }),
    ),
  );
});
