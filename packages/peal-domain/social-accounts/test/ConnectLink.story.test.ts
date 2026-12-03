import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { ConnectLink, ConnectLinkState } from "../src/ConnectLink/ConnectLink.aggregate.ts";
import { ConnectLinkId } from "../src/ConnectLink/ConnectLink.id.ts";
import { ContinueLink, LinkContinued } from "../src/ConnectLink/ContinueLink.command.ts";
import {
  CreateLink,
  LinkCreated,
  LinkSlotTaken,
  NotSupported,
  TooManyLinks,
} from "../src/ConnectLink/CreateLink.command.ts";
import { LinkExpired } from "../src/ConnectLink/ExpireLink.command.ts";
import { Hosted } from "../src/ConnectLink/Hosted.view.ts";
import { LinkNotFound } from "../src/ConnectLink/LinkNotFound.rejection.ts";
import { LinkSlots } from "../src/ConnectLink/LinkSlots.aggregate.ts";
import { LinkStatus } from "../src/ConnectLink/LinkStatus.view.ts";
import { LinkUnusable } from "../src/ConnectLink/LinkUnusable.rejection.ts";
import { PendingLinks } from "../src/ConnectLink/PendingLinks.view.ts";
import {
  LinkCompleted,
  LinkProgressed,
  RecordLinkConnection,
} from "../src/ConnectLink/RecordLinkConnection.command.ts";
import { LinkSlotReleased } from "../src/ConnectLink/ReleaseLinkSlot.command.ts";
import { CurrentReturnOrigins } from "../src/ConnectLink/ReturnOrigins.context.ts";
import { ReturnUrlRefused } from "../src/ConnectLink/ReturnUrlRefused.rejection.ts";
import { LinkRevoked, RevokeLink } from "../src/ConnectLink/RevokeLink.command.ts";
import { LinkStarted, StartLink } from "../src/ConnectLink/StartLink.command.ts";
import type { SocialPlatform } from "../src/Platform.ts";
import { a1, a2, as, at, connector, otherWs, story, time, ws } from "./fixtures.ts";

const linkId = ConnectLinkId.make("d".repeat(64));
const link = ConnectLink.ref(linkId);
const slots = LinkSlots.ref(ws);
const maker = UserId.make("user-of-ws-1");
const week = time("2026-11-27T10:00:00Z");

const create = (
  platforms: readonly [SocialPlatform, ...Array<SocialPlatform>] = [
    "facebook",
    "instagram",
    "facebook",
  ],
  returnUrl: string | null = "https://partner.example/done",
) =>
  CreateLink.make({
    linkId,
    workspaceId: ws,
    platforms,
    accountId: null,
    login: null,
    hours: 168,
    returnUrl,
    locale: "fr",
  });

// The workspace's partner registered this origin for its hosted pages.
const partnered = Story.provide(CurrentReturnOrigins, ["https://partner.example"]);

const createdFields = (
  platforms: readonly [SocialPlatform, ...Array<SocialPlatform>] = ["facebook", "instagram"],
) => ({
  workspaceId: ws,
  platforms,
  accountId: null,
  login: null,
  expiresAt: week,
  returnUrl: "https://partner.example/done",
  locale: "fr" as const,
  createdBy: maker,
});
const created = (
  platforms: readonly [SocialPlatform, ...Array<SocialPlatform>] = ["facebook", "instagram"],
) => LinkCreated.make(createdFields(platforms));

// A member makes the link at `at`.
const made = (platforms?: readonly [SocialPlatform, ...Array<SocialPlatform>]) =>
  [
    Story.clock(at),
    as(ws, connector),
    partnered,
    Story.when(create(platforms)),
    Story.then(link, created(platforms)),
    Story.then(slots, LinkSlotTaken.make({ linkId })),
    Story.replied({ expiresAt: week }),
  ] as const;

describe("a connect link", () => {
  it.effect(
    "its holder connects each platform once, each sign-in finished by the browser that started it",
    () =>
      story(
        ...made(),
        Story.view(LinkStatus, link, {
          _tag: "Known",
          status: "pending",
          platforms: ["facebook", "instagram"],
        }),
        Story.view(Hosted, link, {
          _tag: "Open",
          waiting: ["facebook", "instagram"],
          locale: "fr",
        }),
        // The workspace's links waiting, as the public API lists them.
        Story.view(PendingLinks, slots, { pending: [linkId] }),
        Story.when(StartLink.make({ linkId, platform: "facebook", browser: "browser-1" })),
        Story.then(
          link,
          LinkStarted.make({ platform: "facebook", browser: "browser-1", starts: 1 }),
        ),
        Story.replied({ starts: 1 }),
        // The server checks the browser before the platform sees the code: the view says which started it.
        Story.view(Hosted, link, {
          _tag: "Open",
          browser: "browser-1",
          startedPlatform: "facebook",
        }),
        Story.when(
          RecordLinkConnection.make({
            linkId,
            platform: "facebook",
            browser: "browser-1",
            accountIds: [a1],
          }),
        ),
        Story.then(link, LinkProgressed.make({ platform: "facebook", accountIds: [a1] })),
        Story.view(Hosted, link, { _tag: "Open", waiting: ["instagram"] }),
        // Facebook is done: it is not offered again.
        Story.when(StartLink.make({ linkId, platform: "facebook", browser: "browser-1" })),
        Story.rejected(LinkUnusable.make({ reason: "notOffered" })),
        Story.when(StartLink.make({ linkId, platform: "instagram", browser: "browser-2" })),
        Story.then(
          link,
          LinkStarted.make({ platform: "instagram", browser: "browser-2", starts: 2 }),
        ),
        Story.replied({ starts: 2 }),
        // Another browser cannot finish it.
        Story.when(
          RecordLinkConnection.make({
            linkId,
            platform: "instagram",
            browser: "browser-1",
            accountIds: [a2],
          }),
        ),
        Story.rejected(LinkUnusable.make({ reason: "browser" })),
        Story.when(
          RecordLinkConnection.make({
            linkId,
            platform: "instagram",
            browser: "browser-2",
            accountIds: [a2],
          }),
        ),
        Story.then(
          link,
          LinkProgressed.make({ platform: "instagram", accountIds: [a2] }),
          LinkCompleted.make({ workspaceId: ws, accountIds: [a1, a2] }),
        ),
        Story.then(slots, LinkSlotReleased.make({ linkId })),
        Story.view(LinkStatus, link, { status: "completed", accountIds: [a1, a2] }),
        Story.view(Hosted, link, {
          _tag: "Closed",
          status: "completed",
          returnUrl: "https://partner.example/done",
        }),
        Story.when(StartLink.make({ linkId, platform: "instagram", browser: "browser-2" })),
        Story.rejected(LinkUnusable.make({ reason: "completed" })),
        // Kept 30 days for its maker to read, then removed.
        Story.clock("2026-12-20T09:59:00Z"),
        Story.state(link, { _tag: "Over", how: "completed" }),
        Story.clock("2026-12-20T10:00:00Z"),
        Story.then(link),
        Story.state(link, { _tag: "Absent" }),
      ),
  );

  it.effect(
    "a sign-in goes on once the platform answered only while the link is open, for the browser that started it",
    () =>
      story(
        ...made(["facebook"]),
        Story.when(StartLink.make({ linkId, platform: "facebook", browser: "browser-1" })),
        Story.then(
          link,
          LinkStarted.make({ platform: "facebook", browser: "browser-1", starts: 1 }),
        ),
        // Another browser holding the address cannot go on with it.
        Story.when(ContinueLink.make({ linkId, platform: "facebook", browser: "browser-2" })),
        Story.rejected(LinkUnusable.make({ reason: "browser" })),
        // Taken back while its holder is at the platform: the sign-in that comes back connects nothing.
        Story.when(RevokeLink.make({ linkId })),
        Story.then(link, LinkRevoked.make({ workspaceId: ws })),
        Story.then(slots, LinkSlotReleased.make({ linkId })),
        Story.when(ContinueLink.make({ linkId, platform: "facebook", browser: "browser-1" })),
        Story.rejected(LinkUnusable.make({ reason: "revoked" })),
      ),
  );

  it.effect(
    "what a sign-in connected once it went on is recorded, even when the link is taken back meanwhile",
    () =>
      story(
        ...made(["facebook"]),
        Story.when(StartLink.make({ linkId, platform: "facebook", browser: "browser-1" })),
        Story.then(
          link,
          LinkStarted.make({ platform: "facebook", browser: "browser-1", starts: 1 }),
        ),
        Story.when(ContinueLink.make({ linkId, platform: "facebook", browser: "browser-1" })),
        Story.then(link, LinkContinued.make({ platform: "facebook", browser: "browser-1" })),
        // Asked again (the platform's account picker, a retried request), it records nothing more.
        Story.when(ContinueLink.make({ linkId, platform: "facebook", browser: "browser-1" })),
        Story.then(link),
        // The member takes it back while the account is being connected.
        Story.when(RevokeLink.make({ linkId })),
        Story.then(link, LinkRevoked.make({ workspaceId: ws })),
        Story.then(slots, LinkSlotReleased.make({ linkId })),
        Story.when(
          RecordLinkConnection.make({
            linkId,
            platform: "facebook",
            browser: "browser-1",
            accountIds: [a1],
          }),
        ),
        Story.then(link, LinkProgressed.make({ platform: "facebook", accountIds: [a1] })),
        Story.view(LinkStatus, link, { status: "revoked", accountIds: [a1] }),
        // Recorded once.
        Story.when(
          RecordLinkConnection.make({
            linkId,
            platform: "facebook",
            browser: "browser-1",
            accountIds: [a1],
          }),
        ),
        Story.then(link),
      ),
  );

  it.effect(
    "a second browser that starts the link again leaves what the first one connected recorded",
    () =>
      story(
        ...made(["facebook", "instagram"]),
        Story.when(StartLink.make({ linkId, platform: "facebook", browser: "browser-1" })),
        Story.then(
          link,
          LinkStarted.make({ platform: "facebook", browser: "browser-1", starts: 1 }),
        ),
        Story.when(ContinueLink.make({ linkId, platform: "facebook", browser: "browser-1" })),
        Story.then(link, LinkContinued.make({ platform: "facebook", browser: "browser-1" })),
        // Another browser starts it while the first one's account is being connected.
        Story.when(StartLink.make({ linkId, platform: "facebook", browser: "browser-2" })),
        Story.then(
          link,
          LinkStarted.make({ platform: "facebook", browser: "browser-2", starts: 2 }),
        ),
        Story.when(
          RecordLinkConnection.make({
            linkId,
            platform: "facebook",
            browser: "browser-1",
            accountIds: [a1],
          }),
        ),
        Story.then(link, LinkProgressed.make({ platform: "facebook", accountIds: [a1] })),
        Story.view(LinkStatus, link, {
          status: "pending",
          connectedPlatforms: ["facebook"],
          accountIds: [a1],
        }),
        // Facebook is done: the second browser goes no further with it.
        Story.when(ContinueLink.make({ linkId, platform: "facebook", browser: "browser-2" })),
        Story.rejected(LinkUnusable.make({ reason: "browser" })),
      ),
  );

  it.effect(
    "what one browser connected at a platform leaves another's sign-in at the next platform going",
    () =>
      story(
        ...made(["facebook", "instagram"]),
        Story.when(StartLink.make({ linkId, platform: "facebook", browser: "browser-1" })),
        Story.then(
          link,
          LinkStarted.make({ platform: "facebook", browser: "browser-1", starts: 1 }),
        ),
        Story.when(ContinueLink.make({ linkId, platform: "facebook", browser: "browser-1" })),
        Story.then(link, LinkContinued.make({ platform: "facebook", browser: "browser-1" })),
        Story.when(StartLink.make({ linkId, platform: "instagram", browser: "browser-2" })),
        Story.then(
          link,
          LinkStarted.make({ platform: "instagram", browser: "browser-2", starts: 2 }),
        ),
        Story.when(
          RecordLinkConnection.make({
            linkId,
            platform: "facebook",
            browser: "browser-1",
            accountIds: [a1],
          }),
        ),
        Story.then(link, LinkProgressed.make({ platform: "facebook", accountIds: [a1] })),
        // The second browser's Instagram sign-in comes back and goes on.
        Story.when(ContinueLink.make({ linkId, platform: "instagram", browser: "browser-2" })),
        Story.then(link, LinkContinued.make({ platform: "instagram", browser: "browser-2" })),
        Story.when(
          RecordLinkConnection.make({
            linkId,
            platform: "instagram",
            browser: "browser-2",
            accountIds: [a2],
          }),
        ),
        Story.then(
          link,
          LinkProgressed.make({ platform: "instagram", accountIds: [a2] }),
          LinkCompleted.make({ workspaceId: ws, accountIds: [a1, a2] }),
        ),
        Story.then(slots, LinkSlotReleased.make({ linkId })),
      ),
  );

  it.effect("a link kept before sign-ins went on decodes with none going on", () =>
    Effect.gen(function* () {
      const kept = {
        _tag: "Pending",
        workspaceId: ws,
        platforms: ["facebook"],
        accountId: null,
        login: null,
        expiresAt: "2026-11-27T10:00:00.000Z",
        returnUrl: null,
        locale: null,
        createdBy: maker,
        starts: 1,
        browser: "browser-1",
        startedPlatform: "facebook",
        connectedPlatforms: [],
        connectedAccounts: [],
      };
      const state = yield* Schema.decodeEffect(Schema.toCodecJson(ConnectLinkState))(kept);
      assert.strictEqual(state._tag, "Pending");
      if (state._tag === "Pending") assert.deepStrictEqual(state.continuing, []);
    }),
  );

  it.effect("it starts 20 sign-ins at most", () =>
    story(
      ...made(["facebook"]),
      ...Array.from({ length: 20 }, (_, i) => [
        Story.when(StartLink.make({ linkId, platform: "facebook", browser: `browser-${i}` })),
        Story.then(
          link,
          LinkStarted.make({ platform: "facebook", browser: `browser-${i}`, starts: i + 1 }),
        ),
      ]).flat(),
      Story.when(StartLink.make({ linkId, platform: "facebook", browser: "browser-21" })),
      Story.rejected(LinkUnusable.make({ reason: "exhausted" })),
    ),
  );

  it.effect("it runs out after its hours, frees its place, and goes 30 days later", () =>
    story(
      ...made(),
      Story.clock("2026-11-27T09:59:00Z"),
      Story.then(link),
      Story.clock("2026-11-27T10:00:00Z"),
      Story.then(link, LinkExpired.make({ workspaceId: ws })),
      Story.then(slots, LinkSlotReleased.make({ linkId })),
      Story.when(StartLink.make({ linkId, platform: "facebook", browser: "browser-1" })),
      Story.rejected(LinkUnusable.make({ reason: "expired" })),
      Story.advance("30 days"),
      Story.then(link),
      Story.state(link, { _tag: "Absent" }),
    ),
  );

  it.effect("a member takes it back once; another workspace's member does not find it", () =>
    story(
      ...made(),
      as(otherWs, connector),
      Story.when(RevokeLink.make({ linkId })),
      Story.rejected(LinkNotFound.make({ linkId })),
      as(ws, ["social-accounts:read"]),
      Story.when(RevokeLink.make({ linkId })),
      Story.rejected(MissingPermission.make({ permission: "social-accounts:connect" })),
      as(ws, connector),
      Story.when(RevokeLink.make({ linkId })),
      Story.then(link, LinkRevoked.make({ workspaceId: ws })),
      Story.then(slots, LinkSlotReleased.make({ linkId })),
      Story.when(RevokeLink.make({ linkId })),
      Story.then(link),
      Story.when(StartLink.make({ linkId, platform: "facebook", browser: "browser-1" })),
      Story.rejected(LinkUnusable.make({ reason: "revoked" })),
    ),
  );

  it.effect(
    "a workspace with 100 links waiting makes no more; chats and members without social-accounts:connect make none",
    () =>
      story(
        Story.given(
          slots,
          ...Array.from({ length: 100 }, (_, i) =>
            LinkSlotTaken.make({ linkId: ConnectLinkId.make(i.toString(16).padStart(64, "0")) }),
          ),
        ),
        as(ws, connector),
        partnered,
        Story.when(create()),
        Story.rejected(TooManyLinks.make({ max: 100 })),
        Story.when(create(["facebook", "telegram"])),
        Story.rejected(NotSupported.make({ platform: "telegram" })),
        as(ws, ["social-accounts:read"]),
        Story.when(create()),
        Story.rejected(MissingPermission.make({ permission: "social-accounts:connect" })),
        Story.then(link),
      ),
  );

  it.effect(
    "a link sends its holder back only to an origin the workspace's partner registered",
    () =>
      story(
        Story.clock(at),
        as(ws, connector),
        partnered,
        // Another origin, a script, an address of no origin: refused, nothing made.
        Story.when(create(["bluesky"], "https://elsewhere.example/done")),
        Story.rejected(ReturnUrlRefused.make({ returnUrl: "https://elsewhere.example/done" })),
        Story.when(create(["bluesky"], "javascript:alert(1)")),
        Story.rejected(ReturnUrlRefused.make({ returnUrl: "javascript:alert(1)" })),
        Story.when(create(["bluesky"], "http://partner.example/done")),
        Story.rejected(ReturnUrlRefused.make({ returnUrl: "http://partner.example/done" })),
        Story.when(create(["bluesky"], "not an address")),
        Story.rejected(ReturnUrlRefused.make({ returnUrl: "not an address" })),
        Story.then(link),
      ),
  );

  it.effect(
    "a workspace with no partner makes links that send no one back, and none that would",
    () =>
      story(
        Story.clock(at),
        as(ws, connector),
        Story.provide(CurrentReturnOrigins, []),
        Story.when(create(["bluesky"], "https://partner.example/done")),
        Story.rejected(ReturnUrlRefused.make({ returnUrl: "https://partner.example/done" })),
        Story.when(create(["bluesky"], null)),
        Story.then(link, LinkCreated.make({ ...createdFields(["bluesky"]), returnUrl: null })),
        Story.then(slots, LinkSlotTaken.make({ linkId })),
        Story.replied({ expiresAt: week }),
      ),
  );
});
