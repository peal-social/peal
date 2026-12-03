import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { staff } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { UserId } from "peal-domain-shared/User.id";
import { CurrentOfficer } from "../src/CurrentOfficer.context.ts";
import { ExpireHold, HoldExpired } from "../src/Hold/ExpireHold.command.ts";
import { Held } from "../src/Hold/Held.query.ts";
import { Hold } from "../src/Hold/Hold.aggregate.ts";
import {
  Identifiers,
  Identity,
  Payments,
  accountSubject,
  identitySubject,
} from "../src/Hold/Identification.ts";
import { PlaceHold, SealedUnderAnotherKey } from "../src/Hold/PlaceHold.command.ts";
import { HoldTrimmed } from "../src/Hold/TrimHold.command.ts";
import { Answer } from "../src/Request/Answer.query.ts";
import { AnswerRequest, RequestAnswered } from "../src/Request/AnswerRequest.command.ts";
import { AnswerCounted } from "../src/Request/CountAnswer.command.ts";
import { Request } from "../src/Request/Request.aggregate.ts";
import { RequestId } from "../src/Request/Request.id.ts";
import {
  holdPlaced,
  placeHold,
  sam,
  samIdentity,
  samPayments,
  samSignIns,
  storyWith,
} from "./fixtures.ts";

const story = storyWith();
const hold = Hold.ref(sam);

// An officer asks for everything a hold may give, and reads it.
const officer = [
  Story.provide(CurrentActor, staff("staff-legal")),
  Story.provide(CurrentOfficer, { officer: true }),
] as const;
const ask = (id: string) =>
  AnswerRequest.make({
    requestId: RequestId.make(id),
    authority: "Synthetic court",
    reference: "REF-synthetic-1",
    legalBasis: "Synthetic article",
    subject: { email: "sam@example.com" },
    covers: ["identity", "identifiers", "payments"],
  });

// The record of that request, and how many accounts its answer named.
const answered = (id: string, accounts: number) =>
  Story.then(
    Request.ref(RequestId.make(id)),
    RequestAnswered.make({
      staffId: "staff-legal",
      authority: "Synthetic court",
      reference: "REF-synthetic-1",
      legalBasis: "Synthetic article",
      subject: { email: "sam@example.com" },
      covers: ["identity", "identifiers", "payments"],
      since: null,
      until: null,
    }),
    AnswerCounted.make({ accounts, connections: null }),
  );

describe("a closed account's hold", () => {
  it.effect("is told to a copy of the person's data by its existence and closing alone", () =>
    story(
      Story.query(Held, { userId: sam }, { held: false, closedAt: null }),
      Story.clock("2026-11-30T10:00:00Z"),
      Story.when(placeHold("2026-11-30T10:00:00Z")),
      Story.then(hold, holdPlaced("2026-11-30T10:00:00Z")),
      Story.query(Held, { userId: sam }, (answer) => {
        assert.isTrue(answer.held);
        assert.deepStrictEqual(Object.keys(answer).toSorted(), ["closedAt", "held"]);
      }),
      Story.query(Held, { userId: UserId.make("user-another") }, { held: false, closedAt: null }),
    ),
  );

  it.effect("is placed sealed under its own keys, once: a closure run again keeps the first", () =>
    story(
      Story.clock("2026-11-30T10:00:00Z"),
      Story.when(placeHold("2026-11-30T10:00:00Z")),
      Story.then(hold, holdPlaced("2026-11-30T10:00:00Z")),
      Story.clock("2026-12-01T10:00:00Z"),
      Story.when(placeHold("2026-12-01T10:00:00Z")),
      Story.then(hold),
      Story.state(hold, (s) => {
        assert.strictEqual(s._tag, "Held");
        if (s._tag === "Held")
          assert.isTrue(
            DateTime.Equivalence(s.closedAt, DateTime.makeUnsafe("2026-11-30T10:00:00Z")),
          );
      }),
    ),
  );

  it.effect("refuses a value sealed under any key but the hold's own, such as the person's", () =>
    story(
      Story.when(
        PlaceHold.make({
          ...placeHold("2026-11-30T10:00:00Z"),
          identity: Identity.plain(sam, samIdentity),
        }),
      ),
      Story.rejected(SealedUnderAnotherKey.make({ field: "identity" })),
      Story.when(
        PlaceHold.make({
          ...placeHold("2026-11-30T10:00:00Z"),
          identifiers: Identifiers.plain(identitySubject(sam), samSignIns),
        }),
      ),
      Story.rejected(SealedUnderAnotherKey.make({ field: "identifiers" })),
      Story.when(
        PlaceHold.make({
          ...placeHold("2026-11-30T10:00:00Z"),
          payments: Payments.plain(sam, samPayments),
        }),
      ),
      Story.rejected(SealedUnderAnotherKey.make({ field: "payments" })),
      Story.then(hold),
    ),
  );

  it.effect(
    "outlives the person's erasure: shredding the person's own key leaves it readable",
    () =>
      story(
        Story.clock("2026-11-30T10:00:00Z"),
        Story.when(placeHold("2026-11-30T10:00:00Z")),
        Story.then(hold, holdPlaced("2026-11-30T10:00:00Z")),
        // The access model's erasure shreds the person's key.
        Story.shred(sam),
        ...officer,
        Story.when(ask("req-1")),
        answered("req-1", 1),
        Story.query(Answer, { requestId: RequestId.make("req-1") }, (answer) => {
          assert.deepStrictEqual(answer.accounts[0]?.identity, samIdentity);
          assert.deepStrictEqual(answer.accounts[0]?.identifiers, samSignIns);
          assert.deepStrictEqual(answer.accounts[0]?.payments, samPayments);
        }),
      ),
  );

  it.effect(
    "loses its sign-in identifiers and payment references after a year, and goes whole after five",
    () =>
      story(
        Story.clock("2026-11-30T10:00:00Z"),
        Story.when(placeHold("2026-11-30T10:00:00Z")),
        Story.then(hold, holdPlaced("2026-11-30T10:00:00Z")),
        // A minute before the first term, nothing has happened.
        Story.clock("2027-11-30T09:59:00Z"),
        Story.then(hold),
        Story.clock("2027-11-30T10:00:00Z"),
        Story.then(hold, HoldTrimmed.make()),
        Story.state(hold, (s) =>
          assert.isTrue(s._tag === "Held" && s.identifiers === null && s.payments === null),
        ),
        // Their key is shredded: the copies in the events no longer open, the identity still does.
        ...officer,
        Story.when(ask("req-1")),
        answered("req-1", 1),
        Story.query(Answer, { requestId: RequestId.make("req-1") }, (answer) => {
          assert.deepStrictEqual(answer.accounts[0]?.identity, samIdentity);
          assert.deepStrictEqual(answer.accounts[0]?.identifiers, []);
          assert.deepStrictEqual(answer.accounts[0]?.payments, []);
        }),
        Story.clock("2031-11-30T09:59:00Z"),
        Story.then(hold),
        // At five years the hold expires and is removed, events and all.
        Story.clock("2031-11-30T10:00:00Z"),
        Story.then(hold),
        Story.state(hold, { _tag: "Absent" }),
        Story.when(ask("req-2")),
        answered("req-2", 0),
        Story.query(Answer, { requestId: RequestId.make("req-2") }, (answer) =>
          assert.deepStrictEqual(answer.accounts, []),
        ),
      ),
  );

  it.effect("placed again after a restore, with its terms past, ends at once", () =>
    story(
      Story.clock("2033-01-01T00:00:00Z"),
      Story.when(placeHold("2026-11-30T10:00:00Z")),
      Story.then(hold),
      Story.state(hold, { _tag: "Absent" }),
    ),
  );

  it.effect("its deadlines record nothing on a hold that is not there, or already ended", () =>
    story(
      Story.when(ExpireHold.make({ userId: sam })),
      Story.then(hold),
      Story.given(hold, holdPlaced("2026-11-30T10:00:00Z"), HoldTrimmed.make(), HoldExpired.make()),
      Story.when(ExpireHold.make({ userId: sam })),
      Story.then(hold),
      Story.state(hold, (s) => assert.isTrue(s._tag === "Held" && s.expired)),
    ),
  );
});

describe("the keys a hold is sealed under", () => {
  it("are the hold's own, apart from the person's", () => {
    assert.notStrictEqual(identitySubject(sam), sam);
    assert.notStrictEqual(accountSubject(sam), sam);
    assert.notStrictEqual(identitySubject(sam), accountSubject(sam));
  });
});
