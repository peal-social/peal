import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { member } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { Attempt } from "../src/Attempt/Attempt.aggregate.ts";
import { AttemptId } from "../src/Attempt/Attempt.id.ts";
import { CompleteAttempt } from "../src/Attempt/CompleteAttempt.command.ts";
import { InvalidConnectState } from "../src/Attempt/InvalidConnectState.rejection.ts";
import { AttemptStarted, StartAttempt } from "../src/Attempt/StartAttempt.command.ts";
import { Choice } from "../src/Choice/Choice.aggregate.ts";
import { ChoiceId } from "../src/Choice/Choice.id.ts";
import { ExpireChoice } from "../src/Choice/ExpireChoice.command.ts";
import { MakeChoice, NotOffered } from "../src/Choice/MakeChoice.command.ts";
import { Offer } from "../src/Choice/Offer.view.ts";
import { ChoiceOffered, OfferChoice } from "../src/Choice/OfferChoice.command.ts";
import type { Option } from "../src/Choice/Option.ts";
import { a1, as, at, claim1, claim2, connector, otherWs, story, time, ws } from "./fixtures.ts";

const attemptId = AttemptId.make("a".repeat(64));
const attempt = Attempt.ref(attemptId);
const choiceId = ChoiceId.make("c".repeat(64));
const choice = Choice.ref(choiceId);

// The member of ws-1 the fixtures' `as` makes, and another of the same workspace.
const starter = UserId.make("user-of-ws-1");
const asColleague = Story.provide(CurrentActor, member("ws-1", [...connector], "user-colleague"));

const start = (accountId: typeof a1 | null = null) =>
  StartAttempt.make({
    attemptId,
    workspaceId: ws,
    platform: "mastodon",
    login: null,
    instance: "mastodon.example",
    accountId,
  });

const started = (accountId: typeof a1 | null = null) =>
  AttemptStarted.make({
    workspaceId: ws,
    platform: "mastodon",
    login: null,
    instance: "mastodon.example",
    accountId,
    startedBy: starter,
    expiresAt: time("2026-11-20T10:15:00Z"),
  });

const page = (id: string, claim: typeof claim1, handle: string): Option => ({
  platformAccountId: id,
  claim,
  handle,
  displayName: null,
  avatarUrl: null,
});
const pages = [
  page("page-1", claim1, "Peal Example"),
  page("page-2", claim2, "Peal Example Shop"),
] as const;

const offer = () =>
  OfferChoice.make({
    choiceId,
    workspaceId: ws,
    platform: "facebook",
    login: null,
    options: pages,
  });
const offered = () =>
  ChoiceOffered.make({
    workspaceId: ws,
    platform: "facebook",
    login: null,
    offeredTo: starter,
    expiresAt: time("2026-11-20T10:15:00Z"),
    options: pages,
  });

describe("a sign-in", () => {
  it.effect("its starter finishes it once, and it is removed with who started it", () =>
    story(
      Story.clock(at),
      as(ws, connector),
      Story.when(start(a1)),
      Story.then(attempt, started(a1)),
      Story.replied({ expiresAt: time("2026-11-20T10:15:00Z") }),
      Story.clock("2026-11-20T10:05:00Z"),
      Story.when(CompleteAttempt.make({ attemptId, platform: "mastodon" })),
      Story.replied({
        workspaceId: ws,
        platform: "mastodon" as const,
        login: null,
        instance: "mastodon.example",
        accountId: a1,
      }),
      Story.then(attempt),
      Story.state(attempt, { _tag: "Absent" }),
      Story.when(CompleteAttempt.make({ attemptId, platform: "mastodon" })),
      Story.rejected(InvalidConnectState.make()),
      // Its expiry fires, and finds nothing.
      Story.clock("2026-11-20T10:15:00Z"),
      Story.then(attempt),
    ),
  );

  it.effect("another member, another workspace or another platform cannot finish it", () =>
    story(
      Story.clock(at),
      as(ws, connector),
      Story.when(start()),
      Story.then(attempt, started()),
      asColleague,
      Story.when(CompleteAttempt.make({ attemptId, platform: "mastodon" })),
      Story.rejected(InvalidConnectState.make()),
      Story.provide(CurrentActor, member("ws-2", [...connector], "user-of-ws-1")),
      Story.when(CompleteAttempt.make({ attemptId, platform: "mastodon" })),
      Story.rejected(InvalidConnectState.make()),
      as(ws, connector),
      Story.when(CompleteAttempt.make({ attemptId, platform: "bluesky" })),
      Story.rejected(InvalidConnectState.make()),
      Story.then(attempt),
    ),
  );

  it.effect("one not finished in 15 minutes runs out and is removed", () =>
    story(
      Story.clock(at),
      as(ws, connector),
      Story.when(start()),
      Story.then(attempt, started()),
      Story.clock("2026-11-20T10:14:59Z"),
      Story.state(attempt, { _tag: "Started" }),
      Story.clock("2026-11-20T10:15:00Z"),
      Story.then(attempt),
      Story.state(attempt, { _tag: "Absent" }),
      Story.when(CompleteAttempt.make({ attemptId, platform: "mastodon" })),
      Story.rejected(InvalidConnectState.make()),
    ),
  );

  it.effect(
    "a member without social-accounts:connect cannot start one; a state used twice is refused",
    () =>
      story(
        Story.clock(at),
        as(ws, ["social-accounts:read"]),
        Story.when(start()),
        Story.rejected(MissingPermission.make({ permission: "social-accounts:connect" })),
        as(otherWs, connector),
        Story.when(start()),
        Story.rejected(MissingPermission.make({ permission: "social-accounts:connect" })),
        as(ws, connector),
        Story.when(start()),
        Story.then(attempt, started()),
        Story.when(start()),
        Story.rejected(InvalidConnectState.make()),
      ),
  );
});

describe("a choice of accounts", () => {
  it.effect("the member who signed in sees the accounts, picks once, and it is removed", () =>
    story(
      Story.clock(at),
      as(ws, connector),
      Story.when(offer()),
      Story.then(choice, offered()),
      Story.replied({ expiresAt: time("2026-11-20T10:15:00Z") }),
      Story.view(Offer, choice, { _tag: "Open", platform: "facebook" }),
      Story.when(MakeChoice.make({ choiceId, platform: "facebook", picked: ["page-2"] })),
      Story.replied({ picked: [pages[1]] }),
      Story.then(choice),
      Story.view(Offer, choice, Story.none),
      Story.when(MakeChoice.make({ choiceId, platform: "facebook", picked: ["page-1"] })),
      Story.rejected(InvalidConnectState.make()),
    ),
  );

  it.effect("a pick the sign-in did not reach is refused, and the choice stays open", () =>
    story(
      Story.clock(at),
      as(ws, connector),
      Story.when(offer()),
      Story.then(choice, offered()),
      Story.when(MakeChoice.make({ choiceId, platform: "facebook", picked: ["page-1", "page-9"] })),
      Story.rejected(NotOffered.make({ platformAccountId: "page-9" })),
      Story.then(choice),
      Story.state(choice, { _tag: "Offered" }),
    ),
  );

  it.effect("only the member it was offered to, before it runs out, may pick", () =>
    story(
      Story.clock(at),
      as(ws, connector),
      Story.when(offer()),
      Story.then(choice, offered()),
      asColleague,
      Story.when(MakeChoice.make({ choiceId, platform: "facebook", picked: ["page-1"] })),
      Story.rejected(InvalidConnectState.make()),
      as(ws, connector),
      Story.when(MakeChoice.make({ choiceId, platform: "instagram", picked: ["page-1"] })),
      Story.rejected(InvalidConnectState.make()),
      Story.clock("2026-11-20T10:15:00Z"),
      Story.then(choice),
      Story.state(choice, { _tag: "Absent" }),
      Story.when(MakeChoice.make({ choiceId, platform: "facebook", picked: ["page-1"] })),
      Story.rejected(InvalidConnectState.make()),
    ),
  );

  it.effect("a platform's data deletion ends it at once", () =>
    story(
      Story.clock(at),
      as(ws, connector),
      Story.when(offer()),
      Story.then(choice, offered()),
      Story.when(ExpireChoice.make({ choiceId })),
      Story.then(choice),
      Story.state(choice, { _tag: "Absent" }),
    ),
  );

  it.effect("a member without social-accounts:connect is offered nothing", () =>
    story(
      as(ws, ["social-accounts:read"]),
      Story.when(offer()),
      Story.rejected(MissingPermission.make({ permission: "social-accounts:connect" })),
      Story.then(choice),
    ),
  );
});
