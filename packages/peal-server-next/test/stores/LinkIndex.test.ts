import { assert, describe, layer } from "@effect/vitest";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { LinkIndex, type LinkRow, MemoryLinkIndex, parseCursor } from "peal-domain-shortlinks/Clicks/LinkIndex";
import { ShortCode } from "peal-domain-shortlinks/ShortLink/ShortLink.id";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { DrizzleLinkIndex } from "../../src/ShortLinks/DrizzleLinkIndex.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// One suite, run against every implementation of the port, so the memory
// index the stories use and the Postgres one cannot drift apart.
const implementations: ReadonlyArray<readonly [string, Layer.Layer<LinkIndex>, boolean]> = [
  ["memory", MemoryLinkIndex, true],
  ["drizzle", DrizzleLinkIndex(url).pipe(Layer.provide(Migrated)), databaseUrl !== ""],
];

const range = (from: string, to: string) => ({
  from: DateTime.makeUnsafe(`${from}T00:00:00Z`),
  to: DateTime.makeUnsafe(`${to}T00:00:00Z`),
});
const everything = { channelId: Option.none(), postId: Option.none() };
const first = (take: number) => ({ after: Option.none(), take });

/** A code of 7 letters and digits, fresh for each test. */
const codeOf = (prefix: string) => ShortCode.make(`${prefix}${unique()}`.slice(0, 7).padEnd(7, "0"));

const linkOf = (code: ShortCode, workspaceId: WorkspaceId, at: string, over: Partial<LinkRow> = {}): LinkRow => ({
  code,
  workspaceId,
  channelId: ChannelId.make("ch-1"),
  postId: PostId.make("post-1"),
  targetId: PostTargetId.make("target-1"),
  part: 0,
  destination: "https://example.com/a",
  issuedAt: DateTime.makeUnsafe(at),
  disabled: false,
  ...over,
});

for (const [name, store, available] of implementations) {
  describe.skipIf(!available)(`LinkIndex: ${name}${available ? "" : ` (${databaseMissing})`}`, () => {
    layer(store)((it) => {
      it.effect("keeps a link once, and its issue time to the millisecond", () =>
        Effect.gen(function* () {
          const index = yield* LinkIndex;
          const ws = WorkspaceId.make(`ws-${unique()}`);
          const code = codeOf("A");
          yield* index.putLink(linkOf(code, ws, "2026-11-20T10:00:00.123Z"));
          yield* index.putLink(linkOf(code, ws, "2026-11-21T10:00:00.000Z", { destination: "https://example.com/other" }));
          const page = yield* index.report(ws, everything, range("2026-11-01", "2026-11-30"), first(10));
          assert.strictEqual(page.entries.length, 1);
          assert.strictEqual(page.entries[0]?.destination, "https://example.com/a");
          assert.strictEqual(DateTime.formatIso(page.entries[0]!.issuedAt), "2026-11-20T10:00:00.123Z");
          assert.isNull(page.cursor);
        }),
      );

      it.effect("turns a link off and on; an unknown code changes nothing", () =>
        Effect.gen(function* () {
          const index = yield* LinkIndex;
          const ws = WorkspaceId.make(`ws-${unique()}`);
          const code = codeOf("B");
          yield* index.putLink(linkOf(code, ws, "2026-11-20T10:00:00Z"));
          yield* index.setDisabled(code, true);
          yield* index.setDisabled(codeOf("Z"), true);
          const off = yield* index.report(ws, everything, range("2026-11-01", "2026-11-30"), first(10));
          assert.isTrue(off.entries[0]?.disabled);
          yield* index.setDisabled(code, false);
          const on = yield* index.report(ws, everything, range("2026-11-01", "2026-11-30"), first(10));
          assert.isFalse(on.entries[0]?.disabled);
        }),
      );

      it.effect("keeps the higher count of a day, and sums the days in the range only", () =>
        Effect.gen(function* () {
          const index = yield* LinkIndex;
          const ws = WorkspaceId.make(`ws-${unique()}`);
          const code = codeOf("C");
          yield* index.putLink(linkOf(code, ws, "2026-11-20T10:00:00Z"));
          yield* index.putDay(code, CalendarDay.make("2026-11-20"), 3);
          // A replayed, older count is ignored.
          yield* index.putDay(code, CalendarDay.make("2026-11-20"), 2);
          yield* index.putDay(code, CalendarDay.make("2026-11-21"), 4);
          yield* index.putDay(code, CalendarDay.make("2026-08-01"), 100);
          const page = yield* index.report(ws, everything, range("2026-11-20", "2026-11-21"), first(10));
          assert.strictEqual(page.entries[0]?.clicks, 7);
          const one = yield* index.report(ws, everything, range("2026-11-21", "2026-11-21"), first(10));
          assert.strictEqual(one.entries[0]?.clicks, 4);
        }),
      );

      it.effect("lists a workspace's links only, newest first, by post and channel", () =>
        Effect.gen(function* () {
          const index = yield* LinkIndex;
          const ws = WorkspaceId.make(`ws-${unique()}`);
          const other = WorkspaceId.make(`ws-${unique()}`);
          const [a, b, c] = [codeOf("D"), codeOf("E"), codeOf("F")];
          yield* index.putLink(linkOf(a, ws, "2026-11-18T10:00:00Z"));
          yield* index.putLink(linkOf(b, ws, "2026-11-19T10:00:00Z", { postId: PostId.make("post-2"), channelId: ChannelId.make("ch-2") }));
          yield* index.putLink(linkOf(c, other, "2026-11-20T10:00:00Z"));
          const all = yield* index.report(ws, everything, range("2026-11-01", "2026-11-30"), first(10));
          assert.deepStrictEqual(all.entries.map((row) => row.code), [b, a]);
          const byPost = yield* index.report(ws, { ...everything, postId: Option.some(PostId.make("post-2")) }, range("2026-11-01", "2026-11-30"), first(10));
          assert.deepStrictEqual(byPost.entries.map((row) => row.code), [b]);
          const byChannel = yield* index.report(ws, { ...everything, channelId: Option.some(ChannelId.make("ch-1")) }, range("2026-11-01", "2026-11-30"), first(10));
          assert.deepStrictEqual(byChannel.entries.map((row) => row.code), [a]);
        }),
      );

      it.effect("pages by cursor, links of one instant ordered by code, the last page without one", () =>
        Effect.gen(function* () {
          const index = yield* LinkIndex;
          const ws = WorkspaceId.make(`ws-${unique()}`);
          const prefix = unique().slice(0, 4);
          const [a, b, c] = ["a", "b", "c"].map((letter) => ShortCode.make(`${prefix}${letter}00`.slice(0, 7)));
          for (const code of [a!, b!, c!]) yield* index.putLink(linkOf(code, ws, "2026-11-20T10:00:00.500Z"));
          const one = yield* index.report(ws, everything, range("2026-11-01", "2026-11-30"), first(2));
          assert.deepStrictEqual(one.entries.map((row) => row.code), [c, b]);
          assert.isString(one.cursor);
          const after = parseCursor(one.cursor);
          const two = yield* index.report(ws, everything, range("2026-11-01", "2026-11-30"), { after, take: 2 });
          assert.deepStrictEqual(two.entries.map((row) => row.code), [a]);
          assert.isNull(two.cursor);
        }),
      );
    });
  });
}
