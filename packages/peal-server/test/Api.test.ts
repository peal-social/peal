import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { member, system } from "peal-domain-shared/Actor";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { InternalApi as ShortLinksInternalApi } from "peal-domain-short-links/InternalApi.api";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import { create } from "../src/ShortLinks/Create.ts";
import { follow } from "../src/ShortLinks/Follow.ts";
import {
  socialAccount,
  code1,
  code2,
  code3,
  destination,
  otherWs,
  post,
  target,
  ws,
} from "./fixtures.ts";
import {
  asMember,
  asStaff,
  atLeastOf,
  base,
  crawler,
  eventually,
  human,
  inWorld,
  workspaceClient,
} from "./support.ts";

const request = (destinations: ReadonlyArray<string>, part = 0) => ({
  socialAccountId: socialAccount,
  destinations,
  part,
  postId: post,
  targetId: target,
  workspaceId: ws,
});

describe("create", () => {
  it.live("answers a short address per destination, in order, and the same ones again", () =>
    inWorld([code1, code2])(
      Effect.gen(function* () {
        const other = "https://example.org/";
        const first = yield* create(
          request([destination, "ftp://example.com/file", other, `${base.href}x`]),
        );
        assert.deepStrictEqual(first, [
          `${base.href}${code1}`,
          "ftp://example.com/file",
          `${base.href}${code2}`,
          `${base.href}x`,
        ]);
        assert.deepStrictEqual(yield* create(request([other, destination])), [
          `${base.href}${code2}`,
          `${base.href}${code1}`,
        ]);
      }),
    ),
  );

  it.live("draws again when another link holds the code drawn", () =>
    inWorld([code1, code1, code3])(
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* create(request([destination])), [`${base.href}${code1}`]);
        // The next part draws code1 again, which the first link holds: code3 is drawn next.
        assert.deepStrictEqual(yield* create(request([destination], 1)), [`${base.href}${code3}`]);
      }),
    ),
  );

  it.live("gives up after five draws, as a defect", () =>
    inWorld([code1])(
      Effect.gen(function* () {
        yield* create(request([destination]));
        const exit = yield* create(request([destination], 1)).pipe(Effect.exit);
        assert.isTrue(Exit.hasDies(exit));
      }),
    ),
  );

  it.live("answers every address as written on a server without a base", () =>
    inWorld(
      [code1],
      {},
      false,
    )(
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* create(request([destination])), [destination]);
      }),
    ),
  );
});

describe("follow", () => {
  const today = () => DateTime.now.pipe(Effect.map(calendarDayOf));
  const clicksOf = Effect.gen(function* () {
    const reader = yield* asMember(ws, ["analytics:read"]);
    return yield* reader.Clicks.get(code1);
  });

  it.live("finds a live link and counts a person's visit, not a crawler's", () =>
    inWorld([code1])(
      Effect.gen(function* () {
        yield* create(request([destination]));
        assert.deepStrictEqual(yield* follow(code1, crawler), { _tag: "found", destination });
        assert.deepStrictEqual(yield* follow(code1, human), { _tag: "found", destination });
        assert.deepStrictEqual(yield* follow(code1, { ...human, method: "HEAD" }), {
          _tag: "found",
          destination,
        });
        const day = yield* today();
        const clicks = yield* eventually(
          clicksOf,
          (state) => state !== null && state.days[day] !== undefined,
        );
        assert.deepStrictEqual(clicks?.days, { [day]: 1 });
      }),
    ),
  );

  it.live("answers disabled once staff turn the link off, and counts nothing", () =>
    inWorld([code1])(
      Effect.gen(function* () {
        yield* create(request([destination]));
        const desk = yield* asStaff("staff-7");
        const off = yield* desk.DisableLink(
          { code: code1, reason: "Reported as phishing" },
          { consistency: "strong" },
        );
        assert.isTrue(off.reply.disabled);
        assert.isNotNull(off.reply.disabledAt);
        assert.deepStrictEqual(yield* follow(code1, human), { _tag: "disabled" });
        const on = yield* desk.EnableLink(
          { code: code1, reason: "Report withdrawn" },
          { consistency: "strong" },
        );
        assert.deepStrictEqual(on.reply, { disabled: false, disabledAt: null });
        assert.deepStrictEqual(yield* follow(code1, human), { _tag: "found", destination });
      }),
    ),
  );

  it.live("answers unknown for a code no link has, and for no code at all", () =>
    inWorld([code1])(
      Effect.gen(function* () {
        assert.deepStrictEqual(yield* follow(code2, human), { _tag: "unknown" });
        assert.deepStrictEqual(yield* follow("not a code", human), { _tag: "unknown" });
      }),
    ),
  );

  it.live("answers unknown while the part that holds it is not live", () =>
    inWorld([code1], { live: false })(
      Effect.gen(function* () {
        yield* create(request([destination]));
        assert.deepStrictEqual(yield* follow(code1, human), { _tag: "unknown" });
      }),
    ),
  );

  it.live("answers disabled once its workspace is no longer in good standing", () =>
    inWorld([code1], { active: false })(
      Effect.gen(function* () {
        yield* create(request([destination]));
        assert.deepStrictEqual(yield* follow(code1, human), { _tag: "disabled" });
      }),
    ),
  );
});

describe("who reads what", () => {
  const flip = <A, E, R>(read: Effect.Effect<A, E, R>) =>
    read.pipe(
      Effect.flip,
      Effect.map((error) => (error as { readonly _tag: string })._tag),
    );

  it.live("the default: post:read in that workspace, and a session", () =>
    inWorld([code1])(
      Effect.gen(function* () {
        const admin = yield* asMember(ws, ["post:read", "organization:update"]);
        assert.isNull(yield* admin.Default.get(ws));
        const chose = yield* admin.ChooseDefault(
          { workspaceId: ws, byDefault: true },
          { consistency: "strong" },
        );
        assert.deepStrictEqual(chose.reply, { byDefault: true });
        assert.deepStrictEqual(yield* admin.Default.get(ws), { byDefault: true });

        const noRead = yield* asMember(ws, ["analytics:read"]);
        assert.strictEqual(yield* flip(noRead.Default.get(ws)), "MissingPermission");
        const stranger = yield* asMember(otherWs, ["post:read"]);
        assert.strictEqual(yield* flip(stranger.Default.get(ws)), "MissingPermission");
        const nobody = yield* ShortLinksApi.clientInProcess;
        assert.strictEqual(yield* flip(nobody.Default.get(ws)), "Unauthorized");
      }),
    ),
  );

  it.live(
    "a link's clicks: analytics:read in the link's workspace; another's reads as not found",
    () =>
      inWorld([code1])(
        Effect.gen(function* () {
          yield* create(request([destination]));
          const reader = yield* asMember(ws, ["analytics:read"]);
          const clicks = yield* eventually(reader.Clicks.get(code1), (state) => state !== null);
          assert.strictEqual(clicks?.destination, destination);

          const noAnalytics = yield* asMember(ws, ["post:read"]);
          assert.strictEqual(yield* flip(noAnalytics.Clicks.get(code1)), "MissingPermission");
          const stranger = yield* asMember(otherWs, ["analytics:read"]);
          assert.strictEqual(yield* flip(stranger.Clicks.get(code1)), "LinkNotFound");
          assert.strictEqual(yield* flip(reader.Clicks.get(code2)), "LinkNotFound");
          const publishing = yield* workspaceClient(system("publishing"));
          assert.strictEqual(yield* flip(publishing.Clicks.get(code1)), "MissingPermission");
        }),
      ),
  );

  it.live("the report waits for the caller's own write, and shows only their workspace", () =>
    inWorld([code1])(
      Effect.gen(function* () {
        const internal = yield* ShortLinksInternalApi.Client;
        const receipt = yield* internal.CreateLink({
          code: code1,
          workspaceId: ws,
          socialAccountId: socialAccount,
          postId: post,
          targetId: target,
          part: 0,
          destination,
        });
        const reader = yield* asMember(ws, ["analytics:read"]);
        const page = yield* reader.List({}, { atLeast: atLeastOf(receipt.commits) });
        assert.deepStrictEqual(
          page.entries.map((row) => [row.code, row.clicks]),
          [[code1, 0]],
        );
        const stranger = yield* workspaceClient(member(otherWs, ["analytics:read"]));
        assert.deepStrictEqual(
          (yield* stranger.List({}, { atLeast: atLeastOf(receipt.commits) })).entries,
          [],
        );
      }),
    ),
  );
});
