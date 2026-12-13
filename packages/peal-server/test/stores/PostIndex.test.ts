import { assert, describe, layer } from "@effect/vitest";
import { eq } from "drizzle-orm";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { firstLineOf } from "peal-domain-publishing/Post/FirstLine";
import {
  MemoryPostIndex,
  parseCursor,
  PostIndex,
  type PostRow,
} from "peal-domain-publishing/Post/PostIndex";
import { QueueId } from "peal-domain-publishing/Queue/Slot.id";
import { TagId } from "peal-domain-publishing/Tag/Tag.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ClaimLedger, MemoryClaimLedger } from "../../src/Publishing/ClaimLedger.ts";
import {
  DrizzleClaimLedger,
  DrizzlePostIndex,
  PostIndexWriteFailed,
} from "../../src/Publishing/DrizzleStores.ts";
import { posts } from "../../src/Publishing/schema.ts";
import { sharedDrizzle } from "../../src/SharedDrizzle.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// One suite per port, each run against every implementation.
const implementations: ReadonlyArray<
  readonly [string, Layer.Layer<PostIndex | ClaimLedger>, boolean]
> = [
  ["memory", Layer.mergeAll(MemoryPostIndex, MemoryClaimLedger), true],
  [
    "drizzle",
    Layer.mergeAll(DrizzlePostIndex(url), DrizzleClaimLedger(url)).pipe(Layer.provide(Migrated)),
    databaseUrl !== "",
  ],
];

const rowOf = (workspaceId: WorkspaceId, at: string, over: Partial<PostRow> = {}): PostRow => ({
  postId: PostId.make(`post-${unique()}`),
  workspaceId,
  status: "draft",
  result: null,
  scheduledAt: null,
  createdAt: DateTime.makeUnsafe(at),
  socialAccountIds: [],
  tagIds: [],
  queueId: null,
  firstLine: null,
  ...over,
});
const targetOf = (row: PostRow, account: string) => ({
  targetId: PostTargetId.make(`${row.postId}/${account}`),
  socialAccountId: SocialAccountId.make(account),
});
const first = (take: number) => ({ after: Option.none(), take });

for (const [name, store, available] of implementations) {
  describe.skipIf(!available)(
    `PostIndex and ClaimLedger: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(store)((it) => {
        it.effect("keeps a post once, moves only the fields a change names, and forgets it", () =>
          Effect.gen(function* () {
            const index = yield* PostIndex;
            const ws = WorkspaceId.make(`ws-${unique()}`);
            const row = rowOf(ws, "2026-11-20T10:00:00.250Z");
            yield* index.insert(row, []);
            yield* index.insert({ ...row, status: "cancelled" }, []);
            const at = DateTime.makeUnsafe("2026-11-21T08:30:00Z");
            yield* index.update(row.postId, { status: "scheduled", scheduledAt: at });
            yield* index.update(row.postId, { status: "finished", result: "published" });
            yield* index.update(PostId.make(`post-${unique()}`), { status: "finished" });
            const page = yield* index.page(ws, {}, first(10));
            assert.deepStrictEqual(page.entries, [
              { ...row, status: "finished", result: "published", scheduledAt: at },
            ]);
            yield* index.remove(row.postId);
            assert.deepStrictEqual((yield* index.page(ws, {}, first(10))).entries, []);
          }),
        );

        it.effect(
          "keeps a post's first line, takes a new one on an edit, and forgets it with the post",
          () =>
            Effect.gen(function* () {
              const index = yield* PostIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const row = rowOf(ws, "2026-11-20T10:00:00Z", { firstLine: "Synthetic opening" });
              const lines = index
                .page(ws, {}, first(10))
                .pipe(Effect.map((page) => page.entries.map((each) => each.firstLine)));
              yield* index.insert(row, []);
              const initial = yield* lines;
              assert.deepStrictEqual(initial, ["Synthetic opening"]);
              yield* index.update(row.postId, { status: "scheduled" });
              // A post written again (an event delivered twice) leaves its row as it is.
              yield* index.insert({ ...row, firstLine: "Written twice" }, []);
              assert.deepStrictEqual((yield* index.page(ws, {}, first(10))).entries, [
                { ...row, status: "scheduled" },
              ]);
              // A row known from its writing is never one the job fills.
              const learned = yield* index.learnFirstLine(row.postId, "From the job");
              assert.isFalse(learned);
              yield* index.update(row.postId, { firstLine: null });
              const cleared = yield* lines;
              assert.deepStrictEqual(cleared, [null]);
              yield* index.update(row.postId, { firstLine: "Edited opening" });
              const edited = yield* lines;
              assert.deepStrictEqual(edited, ["Edited opening"]);
              yield* index.remove(row.postId);
              const afterRemove = yield* lines;
              assert.deepStrictEqual(afterRemove, []);
            }),
        );

        it.effect(
          "keeps the first line of a text holding NUL and other controls, written and edited",
          () =>
            Effect.gen(function* () {
              const index = yield* PostIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const said = (body: string) =>
                firstLineOf({ parts: [{ text: body, media: [], delaySeconds: 0 }] });
              const row = rowOf(ws, "2026-11-20T10:00:00Z", { firstLine: said("Hi\u0000there") });
              yield* index.insert(row, []);
              yield* index.update(row.postId, {
                firstLine: said("Edited\u0000\u0007 text\u0080!"),
              });
              assert.deepStrictEqual(
                (yield* index.page(ws, {}, first(10))).entries.map((each) => each.firstLine),
                ["Edited text !"],
              );
            }),
        );

        it.effect(
          "lists a workspace's posts only, newest first, by status, and pages by cursor",
          () =>
            Effect.gen(function* () {
              const index = yield* PostIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const old = rowOf(ws, "2026-11-18T10:00:00Z", { status: "scheduled" });
              const mid = rowOf(ws, "2026-11-19T10:00:00Z");
              const recent = rowOf(ws, "2026-11-20T10:00:00Z", { status: "scheduled" });
              for (const row of [
                old,
                mid,
                recent,
                rowOf(WorkspaceId.make(`ws-${unique()}`), "2026-11-21T10:00:00Z"),
              ]) {
                yield* index.insert(row, []);
              }
              const one = yield* index.page(ws, {}, first(2));
              assert.deepStrictEqual(
                one.entries.map((row) => row.postId),
                [recent.postId, mid.postId],
              );
              const two = yield* index.page(ws, {}, { after: parseCursor(one.cursor), take: 2 });
              assert.deepStrictEqual(
                two.entries.map((row) => row.postId),
                [old.postId],
              );
              assert.isNull(two.cursor);
              const scheduled = yield* index.page(ws, { status: "scheduled" }, first(10));
              assert.deepStrictEqual(
                scheduled.entries.map((row) => row.postId),
                [recent.postId, old.postId],
              );
              const publishing = rowOf(ws, "2026-11-22T10:00:00Z", { status: "publishing" });
              yield* index.insert(publishing, []);
              const scheduledOnly = yield* index.page(ws, { status: "scheduled" }, first(10));
              assert.deepStrictEqual(
                scheduledOnly.entries.map((row) => row.postId),
                [recent.postId, old.postId],
              );
              const scheduledAndPublishing = yield* index.page(
                ws,
                { statuses: ["scheduled", "publishing"] },
                first(10),
              );
              assert.deepStrictEqual(
                scheduledAndPublishing.entries.map((row) => row.postId),
                [publishing.postId, recent.postId, old.postId],
              );
              const noStatuses = yield* index.page(ws, { statuses: [] }, first(10));
              assert.deepStrictEqual(noStatuses.entries, []);
            }),
        );

        it.effect(
          "filters by social account, tag, queue and result, any of a list matching, and takes a target off",
          () =>
            Effect.gen(function* () {
              const index = yield* PostIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const queue = QueueId.make(`queue-${unique()}`);
              const launch = TagId.make(`tag-${unique()}`);
              const a = rowOf(ws, "2026-11-18T10:00:00Z");
              const b = rowOf(ws, "2026-11-19T10:00:00Z");
              const c = rowOf(ws, "2026-11-20T10:00:00Z");
              yield* index.insert(a, [targetOf(a, "mastodon"), targetOf(a, "bluesky")]);
              yield* index.insert(b, [targetOf(b, "bluesky")]);
              yield* index.insert(c, []);
              yield* index.update(c.postId, {
                targets: [targetOf(c, "mastodon")],
                tagIds: [launch],
              });
              yield* index.update(b.postId, {
                status: "finished",
                result: "failed",
                queueId: queue,
                scheduledAt: DateTime.makeUnsafe("2026-12-01T09:00:00Z"),
              });
              const ids = (filter: Parameters<typeof index.page>[1]) =>
                index
                  .page(ws, filter, first(10))
                  .pipe(Effect.map((page) => page.entries.map((row) => row.postId)));
              const mastodon = SocialAccountId.make("mastodon");
              const bluesky = SocialAccountId.make("bluesky");
              const byMastodon = yield* ids({ socialAccountIds: [mastodon] });
              assert.deepStrictEqual(byMastodon, [c.postId, a.postId]);
              const byBlueskyOrX = yield* ids({
                socialAccountIds: [bluesky, SocialAccountId.make("x")],
              });
              assert.deepStrictEqual(byBlueskyOrX, [b.postId, a.postId]);
              const byEmptyAccounts = yield* ids({ socialAccountIds: [] });
              assert.deepStrictEqual(byEmptyAccounts, []);
              const byTag = yield* ids({ tagIds: [launch] });
              assert.deepStrictEqual(byTag, [c.postId]);
              const byQueue = yield* ids({ queueIds: [queue] });
              assert.deepStrictEqual(byQueue, [b.postId]);
              const byResult = yield* ids({ result: "failed" });
              assert.deepStrictEqual(byResult, [b.postId]);
              yield* index.dropTarget(a.postId, targetOf(a, "mastodon").targetId);
              const afterDropTarget = yield* ids({ socialAccountIds: [mastodon] });
              assert.deepStrictEqual(afterDropTarget, [c.postId]);
              const kept = (yield* index.page(
                ws,
                { socialAccountIds: [bluesky] },
                first(10),
              )).entries.at(-1);
              assert.deepStrictEqual(kept?.socialAccountIds, [bluesky]);
              assert.deepStrictEqual(kept?.postId, a.postId);
            }),
        );

        it.effect(
          "orders by the post's time, leaving out those with none, within a range, page by page",
          () =>
            Effect.gen(function* () {
              const index = yield* PostIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const at = (iso: string) => DateTime.makeUnsafe(iso);
              const draft = rowOf(ws, "2026-11-18T10:00:00Z");
              const late = rowOf(ws, "2026-11-19T10:00:00Z", {
                status: "scheduled",
                scheduledAt: at("2026-12-05T10:00:00Z"),
              });
              const soon = rowOf(ws, "2026-11-20T10:00:00Z", {
                status: "scheduled",
                scheduledAt: at("2026-12-02T10:00:00Z"),
              });
              const mid = rowOf(ws, "2026-11-21T10:00:00Z", {
                status: "finished",
                scheduledAt: at("2026-12-03T10:00:00Z"),
              });
              for (const row of [draft, late, soon, mid]) yield* index.insert(row, []);
              const one = yield* index.page(ws, { sort: "scheduledAsc" }, first(2));
              assert.deepStrictEqual(
                one.entries.map((row) => row.postId),
                [soon.postId, mid.postId],
              );
              const two = yield* index.page(
                ws,
                { sort: "scheduledAsc" },
                { after: parseCursor(one.cursor), take: 2 },
              );
              assert.deepStrictEqual(
                two.entries.map((row) => row.postId),
                [late.postId],
              );
              assert.isNull(two.cursor);
              const back = yield* index.page(ws, { sort: "scheduledDesc" }, first(10));
              assert.deepStrictEqual(
                back.entries.map((row) => row.postId),
                [late.postId, mid.postId, soon.postId],
              );
              const oldest = yield* index.page(ws, { sort: "createdAsc" }, first(1));
              const next = yield* index.page(
                ws,
                { sort: "createdAsc" },
                { after: parseCursor(oldest.cursor), take: 1 },
              );
              assert.deepStrictEqual(
                [...oldest.entries, ...next.entries].map((row) => row.postId),
                [draft.postId, late.postId],
              );
              const ranged = yield* index.page(
                ws,
                {
                  from: at("2026-12-02T10:00:00Z"),
                  before: at("2026-12-05T10:00:00Z"),
                  sort: "scheduledAsc",
                },
                first(10),
              );
              assert.deepStrictEqual(
                ranged.entries.map((row) => row.postId),
                [soon.postId, mid.postId],
              );
            }),
        );

        it.effect(
          "counts and lists the posts waiting for their time in a window, every workspace's, soonest first",
          () =>
            Effect.gen(function* () {
              const index = yield* PostIndex;
              // A year of its own, so rows another run left do not count.
              const year = 2100 + Math.floor(Math.random() * 7000);
              const when = (rest: string) => DateTime.makeUnsafe(`${year}-${rest}`);
              const a = rowOf(WorkspaceId.make(`ws-${unique()}`), "2026-11-20T10:00:00Z", {
                status: "scheduled",
                scheduledAt: when("03-01T10:30:00Z"),
              });
              const b = rowOf(WorkspaceId.make(`ws-${unique()}`), "2026-11-20T10:00:00Z", {
                status: "scheduled",
                scheduledAt: when("03-01T10:10:00Z"),
              });
              const later = rowOf(a.workspaceId, "2026-11-20T10:00:00Z", {
                status: "scheduled",
                scheduledAt: when("03-01T11:00:00Z"),
              });
              const started = rowOf(a.workspaceId, "2026-11-20T10:00:00Z", {
                status: "publishing",
                scheduledAt: when("03-01T10:20:00Z"),
              });
              for (const row of [a, b, later, started]) yield* index.insert(row, []);
              const range = {
                from: Option.some(when("03-01T10:00:00Z")),
                to: when("03-01T11:00:00Z"),
              };
              const found = yield* index.waiting(range, 1);
              assert.strictEqual(found.total, 2);
              assert.deepStrictEqual(found.entries, [b]);
              const before = yield* index.waiting(
                { from: Option.some(when("01-01T00:00:00Z")), to: when("03-01T10:20:00Z") },
                10,
              );
              assert.deepStrictEqual(
                before.entries.map((row) => row.postId),
                [b.postId],
              );
            }),
        );

        it.effect("a claim is unknown, then held in its round, then given back", () =>
          Effect.gen(function* () {
            const ledger = yield* ClaimLedger;
            const claimId = `post-${unique()}@2026-11`;
            const initial = yield* ledger.get(claimId);
            assert.isTrue(Option.isNone(initial));
            const firstHold = yield* ledger.markHeld(claimId, 1);
            assert.isTrue(firstHold);
            // A concurrent or duplicate markHeld while held cannot overwrite ownership.
            const duplicateHold = yield* ledger.markHeld(claimId, 1);
            assert.isFalse(duplicateHold);
            const preemptHold = yield* ledger.markHeld(claimId, 2);
            assert.isFalse(preemptHold);
            const heldRound1 = yield* ledger.get(claimId);
            assert.deepStrictEqual(heldRound1, Option.some({ claimId, round: 1, held: true }));
            // Releasing the wrong round is a no-op; releasing the matching round succeeds once.
            const wrongRoundRelease = yield* ledger.markReleased(claimId, 2);
            assert.isFalse(wrongRoundRelease);
            const matchingRelease = yield* ledger.markReleased(claimId, 1);
            assert.isTrue(matchingRelease);
            const duplicateRelease = yield* ledger.markReleased(claimId, 1);
            assert.isFalse(duplicateRelease);
            const releasedRound1 = yield* ledger.get(claimId);
            assert.deepStrictEqual(releasedRound1, Option.some({ claimId, round: 1, held: false }));
            // Re-acquiring requires a strictly newer round.
            const staleReacquire = yield* ledger.markHeld(claimId, 1);
            assert.isFalse(staleReacquire);
            const round2Hold = yield* ledger.markHeld(claimId, 2);
            assert.isTrue(round2Hold);
            const heldRound2 = yield* ledger.get(claimId);
            assert.deepStrictEqual(heldRound2, Option.some({ claimId, round: 2, held: true }));
          }),
        );
      });
    },
  );
}

describe.skipIf(databaseUrl === "")(
  "PostIndex: drizzle, rows written before it kept first lines",
  () => {
    layer(Layer.merge(DrizzlePostIndex(url).pipe(Layer.provide(Migrated)), Migrated))((it) => {
      it.effect("a write that fails says which and Postgres' code, never the post's text", () =>
        Effect.gen(function* () {
          const index = yield* PostIndex;
          const row = rowOf(WorkspaceId.make(`ws-${unique()}`), "2026-11-20T10:00:00Z", {
            firstLine: "Synthetic secret\u0000line",
          });
          const exit = yield* Effect.exit(index.insert(row, []));
          assert.isTrue(Exit.isFailure(exit));
          const cause = Exit.isFailure(exit) ? exit.cause : Cause.empty;
          const defect = Cause.squash(cause);
          assert.instanceOf(defect, PostIndexWriteFailed);
          assert.deepStrictEqual(
            Schema.is(PostIndexWriteFailed)(defect) ? [defect.write, defect.code] : [],
            ["insert", "22021"],
          );
          assert.notInclude(Cause.pretty(cause), "Synthetic secret");
        }),
      );

      it.effect(
        "lists them by id, fills each once, never over a live edit nor into a deleted row",
        () =>
          Effect.scoped(
            Effect.gen(function* () {
              const index = yield* PostIndex;
              const { db, scope } = yield* sharedDrizzle(url);
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const [a, b, c] = ["a", "b", "c"].map((name) =>
                rowOf(ws, "2026-11-20T10:00:00Z", {
                  postId: PostId.make(`post-${unique()}-${name}`),
                  firstLine: "Set by the test",
                }),
              );
              if (a === undefined || b === undefined || c === undefined) return;
              for (const row of [a, b, c]) {
                yield* index.insert(row, []);
                // As the migration left a row written before: its first line not known.
                yield* db
                  .update(posts)
                  .set({ firstLine: null, firstLineKnown: false })
                  .where(eq(posts.postId, row.postId))
                  .pipe(Scope.provide(scope), Effect.orDie);
              }
              const ours = (ids: ReadonlyArray<PostId>) =>
                ids.filter((id) => [a.postId, b.postId, c.postId].includes(id));
              const sorted = [a.postId, b.postId, c.postId].sort();
              const unknownBefore = yield* index.unknownFirstLines(Option.none(), 10_000);
              assert.deepStrictEqual(ours(unknownBefore), sorted);
              // A row not known shows no first line.
              assert.deepStrictEqual(
                (yield* index.page(ws, {}, first(10))).entries.map((row) => row.firstLine),
                [null, null, null],
              );
              yield* index.update(b.postId, { firstLine: "Live edit" });
              yield* index.remove(c.postId);
              const learnedFirst = yield* index.learnFirstLine(a.postId, "From the job");
              assert.isTrue(learnedFirst);
              const learnedAgain = yield* index.learnFirstLine(a.postId, "Again");
              assert.isFalse(learnedAgain);
              const learnedOverEdit = yield* index.learnFirstLine(b.postId, "Stale from the job");
              assert.isFalse(learnedOverEdit);
              const learnedDeleted = yield* index.learnFirstLine(c.postId, "Gone");
              assert.isFalse(learnedDeleted);
              const lines = new Map(
                (yield* index.page(ws, {}, first(10))).entries.map((row) => [
                  row.postId,
                  row.firstLine,
                ]),
              );
              assert.deepStrictEqual(
                lines,
                new Map([
                  [a.postId, "From the job"],
                  [b.postId, "Live edit"],
                ]),
              );
              const unknownAfter = yield* index.unknownFirstLines(Option.none(), 10_000);
              assert.deepStrictEqual(ours(unknownAfter), []);
            }),
          ),
      );
    });
  },
);
