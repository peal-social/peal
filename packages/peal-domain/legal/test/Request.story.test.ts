import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { member, person, staff } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { CurrentOfficer } from "../src/CurrentOfficer.context.ts";
import { Hold } from "../src/Hold/Hold.aggregate.ts";
import { InvalidCursor } from "../src/InvalidCursor.rejection.ts";
import { NotOfficer } from "../src/NotOfficer.rejection.ts";
import { Answer, AnswerClosed, RequestNotFound } from "../src/Request/Answer.query.ts";
import {
  AnswerRequest,
  InvalidPeriod,
  RequestAlreadyAnswered,
  RequestAnswered,
} from "../src/Request/AnswerRequest.command.ts";
import { AnswerCounted } from "../src/Request/CountAnswer.command.ts";
import { ExpireRequest, RequestExpired } from "../src/Request/ExpireRequest.command.ts";
import { Request } from "../src/Request/Request.aggregate.ts";
import { RequestId } from "../src/Request/Request.id.ts";
import { Requests } from "../src/Request/Requests.query.ts";
import type { Cover, Subject } from "../src/Request/Scope.ts";
import { Standing } from "../src/Standing.query.ts";
import {
  alex,
  at,
  connection,
  holdPlaced,
  journalOf,
  placeHold,
  sam,
  samIdentity,
  samPayments,
  samSignIns,
  storyWith,
  ws,
} from "./fixtures.ts";

const officer = "staff-legal";
const asOfficer = [
  Story.provide(CurrentActor, staff(officer)),
  Story.provide(CurrentOfficer, { officer: true }),
] as const;
const asStaff = [
  Story.provide(CurrentActor, staff("staff-7")),
  Story.provide(CurrentOfficer, { officer: false }),
] as const;

const particulars = {
  authority: "Synthetic court",
  reference: "REF-synthetic-1",
  legalBasis: "Synthetic article",
};

const ask = (
  id: string,
  subject: Subject,
  covers: readonly [Cover, ...Array<Cover>],
  period: { readonly since?: string; readonly until?: string } = {},
) =>
  AnswerRequest.make({
    requestId: RequestId.make(id),
    ...particulars,
    subject,
    covers,
    ...(period.since === undefined ? {} : { since: DateTime.makeUnsafe(period.since) }),
    ...(period.until === undefined ? {} : { until: DateTime.makeUnsafe(period.until) }),
  });

const answered = (
  subject: Subject,
  covers: readonly [Cover, ...Array<Cover>],
  period: { readonly since?: string; readonly until?: string } = {},
) =>
  RequestAnswered.make({
    staffId: officer,
    ...particulars,
    subject,
    covers,
    since: period.since === undefined ? null : DateTime.makeUnsafe(period.since),
    until: period.until === undefined ? null : DateTime.makeUnsafe(period.until),
  });

const req = (id: string) => Request.ref(RequestId.make(id));
const requestId = (id: string) => ({ requestId: RequestId.make(id) });
const everything = ["identity", "identifiers", "payments", "connections"] as const;

// Sam closed their account on 2026-11-30; their connections and a colleague's are journaled.
const lines = () =>
  journalOf(
    connection("c-1", "2026-06-01T08:00:00Z"),
    connection("c-2", "2026-09-01T08:00:00Z", {
      signedInWith: "ApiKey",
      keyId: "key-1",
      userId: null,
    }),
    connection("c-3", "2026-10-01T08:00:00Z", { userId: alex, workspaceId: null }),
    connection("c-4", "2026-11-29T08:00:00Z", { address: "203.0.113.7" }),
  );

const closed = [
  Story.clock("2026-11-30T10:00:00Z"),
  Story.when(placeHold("2026-11-30T10:00:00Z")),
  Story.then(Hold.ref(sam), holdPlaced("2026-11-30T10:00:00Z")),
  Story.clock("2026-12-01T09:00:00Z"),
] as const;

describe("answering an authority's request", () => {
  it.effect(
    "an officer records the answer first, then reads what it covers, by email, and nothing else",
    () =>
      storyWith(lines())(
        ...closed,
        ...asOfficer,
        Story.when(ask("req-1", { email: " SAM@example.com" }, ["identity", "connections"])),
        Story.replied({
          answeredAt: DateTime.makeUnsafe("2026-12-01T09:00:00Z"),
          readableUntil: DateTime.makeUnsafe("2026-12-02T09:00:00Z"),
        }),
        Story.then(
          req("req-1"),
          answered({ email: " SAM@example.com" }, ["identity", "connections"]),
          AnswerCounted.make({ accounts: 1, connections: 2 }),
        ),
        Story.query(Answer, requestId("req-1"), (answer) => {
          assert.deepStrictEqual(answer.accounts, [
            {
              userId: sam,
              closedAt: DateTime.makeUnsafe("2026-11-30T10:00:00Z"),
              identity: samIdentity,
              identifiers: null,
              payments: null,
            },
          ]);
          // Sam's own, oldest first: not the key's, not a colleague's.
          assert.deepStrictEqual(
            answer.connections?.map((c) => c.id),
            ["c-1", "c-4"],
          );
        }),
      ),
  );

  it.effect(
    "a workspace reaches its connections, whoever made them, and names no closed account",
    () =>
      storyWith(lines())(
        ...closed,
        ...asOfficer,
        Story.when(ask("req-1", { workspaceId: ws }, everything)),
        Story.then(
          req("req-1"),
          answered({ workspaceId: ws }, everything),
          AnswerCounted.make({ accounts: 0, connections: 3 }),
        ),
        Story.query(Answer, requestId("req-1"), (answer) => {
          assert.deepStrictEqual(answer.accounts, []);
          assert.deepStrictEqual(
            answer.connections?.map((c) => c.id),
            ["c-1", "c-2", "c-4"],
          );
        }),
      ),
  );

  it.effect(
    "an account by its id gives its hold and its connections in the period asked, and none after the answer",
    () =>
      storyWith(lines())(
        ...closed,
        ...asOfficer,
        Story.when(
          ask("req-1", { userId: sam }, everything, {
            since: "2026-08-01T00:00:00Z",
            until: "2027-01-01T00:00:00Z",
          }),
        ),
        Story.then(
          req("req-1"),
          answered({ userId: sam }, everything, {
            since: "2026-08-01T00:00:00Z",
            until: "2027-01-01T00:00:00Z",
          }),
          AnswerCounted.make({ accounts: 1, connections: 1 }),
        ),
        Story.query(Answer, requestId("req-1"), (answer) => {
          assert.deepStrictEqual(answer.accounts[0]?.identifiers, samSignIns);
          assert.deepStrictEqual(answer.accounts[0]?.payments, samPayments);
          assert.deepStrictEqual(
            answer.connections?.map((c) => c.id),
            ["c-4"],
          );
        }),
        // An account still open has no hold: only its connections.
        Story.when(ask("req-2", { userId: UserId.make("user-alex") }, ["identity", "connections"])),
        Story.then(
          req("req-2"),
          answered({ userId: alex }, ["identity", "connections"]),
          AnswerCounted.make({ accounts: 0, connections: 1 }),
        ),
      ),
  );

  it.effect("only staff holding the legal role answer, and anyone else finds nothing there", () =>
    storyWith()(
      ...asStaff,
      Story.when(ask("req-1", { userId: sam }, ["identity"])),
      Story.rejected(NotOfficer.make()),
      Story.query(Standing, {}),
      Story.rejected(NotOfficer.make()),
      Story.provide(CurrentActor, member(ws, ["post:read"], sam)),
      Story.provide(CurrentOfficer, { officer: true }),
      Story.when(ask("req-1", { userId: sam }, ["identity"])),
      Story.rejected(NotOfficer.make()),
      Story.provide(CurrentActor, person("user-sam")),
      Story.when(ask("req-1", { userId: sam }, ["identity"])),
      Story.rejected(NotOfficer.make()),
      Story.then(req("req-1")),
      ...asOfficer,
      Story.query(Standing, {}, { staffId: officer }),
    ),
  );

  it.effect("a request is answered once, and its period must not end before it starts", () =>
    storyWith()(
      ...asOfficer,
      Story.when(
        ask("req-1", { userId: sam }, ["identity"], {
          since: "2026-10-01T00:00:00Z",
          until: "2026-09-01T00:00:00Z",
        }),
      ),
      Story.rejected(InvalidPeriod.make()),
      Story.when(ask("req-1", { userId: sam }, ["identity"])),
      Story.then(
        req("req-1"),
        answered({ userId: sam }, ["identity"]),
        AnswerCounted.make({ accounts: 0, connections: null }),
      ),
      Story.when(ask("req-1", { userId: sam }, ["identity"])),
      Story.rejected(RequestAlreadyAnswered.make(requestId("req-1"))),
      Story.then(req("req-1")),
    ),
  );

  it.effect("only the officer who answered reads the answer, and only for a day", () =>
    storyWith()(
      Story.clock("2026-12-01T09:00:00Z"),
      ...asOfficer,
      Story.when(ask("req-1", { userId: sam }, ["identity"])),
      Story.then(
        req("req-1"),
        answered({ userId: sam }, ["identity"]),
        AnswerCounted.make({ accounts: 0, connections: null }),
      ),
      Story.query(Answer, requestId("req-2")),
      Story.rejected(RequestNotFound.make(requestId("req-2"))),
      Story.provide(CurrentActor, staff("staff-other-legal")),
      Story.query(Answer, requestId("req-1")),
      Story.rejected(RequestNotFound.make(requestId("req-1"))),
      ...asStaff,
      Story.query(Answer, requestId("req-1")),
      Story.rejected(NotOfficer.make()),
      ...asOfficer,
      ...at("2026-12-02T08:59:00Z"),
      Story.query(Answer, requestId("req-1"), { accounts: [], connections: null }),
      ...at("2026-12-02T09:00:00Z"),
      Story.query(Answer, requestId("req-1")),
      Story.rejected(AnswerClosed.make(requestId("req-1"))),
    ),
  );
});

describe("the records of the answers", () => {
  it.effect("every staff member lists them, newest first, never with what was handed over", () =>
    storyWith(lines())(
      ...closed,
      ...asOfficer,
      Story.when(ask("req-1", { email: "sam@example.com" }, ["identity"])),
      Story.then(
        req("req-1"),
        answered({ email: "sam@example.com" }, ["identity"]),
        AnswerCounted.make({ accounts: 1, connections: null }),
      ),
      Story.clock("2026-12-02T09:00:00Z"),
      Story.when(ask("req-2", { workspaceId: ws }, ["connections"])),
      Story.then(
        req("req-2"),
        answered({ workspaceId: ws }, ["connections"]),
        AnswerCounted.make({ accounts: 0, connections: 3 }),
      ),
      ...asStaff,
      Story.query(Requests, {}, [
        { requestId: RequestId.make("req-2"), staffId: officer, accounts: 0, connections: 3 },
        {
          requestId: RequestId.make("req-1"),
          staffId: officer,
          authority: "Synthetic court",
          accounts: 1,
          connections: null,
        },
      ]),
      Story.query(Requests, {}, [{ requestId: RequestId.make("req-2") }], { take: 1 }),
      Story.query(Requests, {}, undefined, { after: "not-a-cursor" }),
      Story.rejected(InvalidCursor.make()),
      Story.provide(CurrentActor, member(ws, ["post:read"])),
      Story.query(Requests, {}),
      Story.rejected(StaffOnly.make()),
    ),
  );

  it.effect("each record is kept five years from its answer, then removed with its row", () =>
    storyWith()(
      Story.clock("2026-12-01T09:00:00Z"),
      ...asOfficer,
      Story.when(ask("req-1", { userId: sam }, ["identity"])),
      Story.then(
        req("req-1"),
        answered({ userId: sam }, ["identity"]),
        AnswerCounted.make({ accounts: 0, connections: null }),
      ),
      Story.clock("2031-12-01T08:59:00Z"),
      Story.then(req("req-1")),
      Story.query(Requests, {}, [{ requestId: RequestId.make("req-1") }]),
      Story.clock("2031-12-01T09:00:00Z"),
      Story.then(req("req-1")),
      Story.state(req("req-1"), { _tag: "Absent" }),
      Story.query(Requests, {}, []),
    ),
  );

  it.effect("the deadline records nothing on a record that is not there, or already ended", () =>
    storyWith()(
      Story.when(ExpireRequest.make(requestId("req-1"))),
      Story.then(req("req-1")),
      Story.given(req("req-1"), answered({ userId: sam }, ["identity"]), RequestExpired.make()),
      Story.when(ExpireRequest.make(requestId("req-1"))),
      Story.then(req("req-1")),
    ),
  );
});
