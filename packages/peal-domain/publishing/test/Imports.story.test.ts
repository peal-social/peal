import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { Allowance } from "../src/Allowance/Allowance.external.ts";
import { digestOf } from "../src/Duplicates/Digest.ts";
import { FingerprintKept } from "../src/Duplicates/FingerprintKept.event.ts";
import { Fingerprints } from "../src/Duplicates/Fingerprints.aggregate.ts";
import { Reader } from "../src/Feeds/Reader.external.ts";
import { Likes } from "../src/FollowUps/Likes.external.ts";
import { Responder } from "../src/FollowUps/Responder.external.ts";
import { postIdOf, targetIdOf } from "../src/Import/Batch.ts";
import { CheckImport } from "../src/Import/CheckImport.query.ts";
import { Import } from "../src/Import/Import.aggregate.ts";
import { importIdOf } from "../src/Import/Import.id.ts";
import {
  ImportAccepted,
  ImportKeyReused,
  ImportPosts,
  ImportUnreadable,
  RowsRepeat,
  RowsUnreadable,
} from "../src/Import/ImportPosts.command.ts";
import { ImportProgress } from "../src/Import/ImportProgress.view.ts";
import { RecordRow, RowRefused, RowSent } from "../src/Import/RecordRow.command.ts";
import { Lookups } from "../src/Lookup/Lookups.external.ts";
import type { Content } from "../src/Post/Content.ts";
import { PostCreated } from "../src/Post/CreatePost.command.ts";
import { Files } from "../src/Post/Files.external.ts";
import { Members } from "../src/Post/Members.external.ts";
import { Post } from "../src/Post/Post.aggregate.ts";
import { MemoryPostIndex } from "../src/Post/PostIndex.ts";
import { PostScheduled } from "../src/Post/SchedulePost.command.ts";
import { sha256 } from "../src/Post/Sha256.ts";
import { Publishing, PublishingHandlers } from "../src/Publishing.model.ts";
import { Directory } from "../src/Rules/Directory.external.ts";
import { Reach } from "../src/Rules/Reach.external.ts";
import { UnknownSocialAccounts } from "../src/Rules/UnknownSocialAccounts.rejection.ts";
import { Month } from "../src/Schedule/Schedule.ts";
import { Platform } from "../src/Send/Platform.external.ts";
import {
  as,
  at,
  author,
  mastodon,
  scheduler,
  socialAccounts,
  story,
  told,
  utc,
  ws,
} from "./fixtures.ts";

// Synthetic ids and text only.

const nine = "2026-11-30T09:00:00Z";
const monday = "2026-12-07T09:00:00Z";
const key = "import-key-synthetic";
const importId = importIdOf(ws, key);
const imported = Import.ref(importId);
const december = Month.make("2026-12");

/** The story's clock, as a query reads it (`Story.clock` times commands only). */
const queriedAt = (iso: string) => {
  const millis = Date.parse(iso);
  const nanos = BigInt(millis) * 1_000_000n;
  return Story.provide(Clock.Clock, {
    currentTimeMillisUnsafe: () => millis,
    currentTimeMillis: Effect.succeed(millis),
    currentTimeNanosUnsafe: () => nanos,
    currentTimeNanos: Effect.succeed(nanos),
    monotonicTimeNanosUnsafe: () => nanos,
    monotonicTimeNanos: Effect.succeed(nanos),
    sleep: () => Effect.void,
  });
};

const header = "text,social_accounts,at";
const file = (...rows: ReadonlyArray<string>) => [header, ...rows].join("\n");
const hello = `Hello,${mastodon},${monday}`;
const unknownRow = `Bonjour,social-account-stranger,${monday}`;

const rowPost = (row: number) => postIdOf(ws, `${key}#${row}`);
const content = (text: string): Content => ({ parts: [{ text, media: [], delaySeconds: 0 }] });

const accepted = (csv: string, rows: number) =>
  ImportAccepted.make({
    workspaceId: ws,
    importKey: key,
    csv,
    digest: digestOfFile(csv),
    starter: { userId: author },
    rows,
  });

// The digest the aggregate keeps of a file, as `ImportPosts` computes it.
const digestOfFile = (csv: string) => sha256(csv);

const importing = (csv: string) =>
  Story.when(ImportPosts.make({ workspaceId: ws, importKey: key, csv }));

describe("checking a file without importing it", () => {
  // The social accounts and files a query finds, as the server's directory answers.
  const directory = Directory.toLayer(
    Effect.succeed({
      lookUp: ({ socialAccountIds }) =>
        Effect.succeed({
          socialAccounts: socialAccounts.filter((each) =>
            socialAccountIds.includes(each.socialAccountId),
          ),
          files: [],
        }),
    }),
  );
  const checking = Story.make(Publishing, {
    layer: PublishingHandlers.pipe(
      Layer.provide(directory),
      Layer.provide(MemoryPostIndex),
      Layer.provide(told),
    ),
    stub: [Platform, Allowance, Files, Members, Reader, Likes, Responder, Lookups, Reach],
  });

  it.effect(
    "every row is answered at once: unreadable, refused by a save's rules, repeating an earlier row, or sendable",
    () =>
      checking(
        Story.clock(nine),
        queriedAt(nine),
        as(scheduler),
        Story.query(
          CheckImport,
          { workspaceId: ws, importKey: key, csv: file(hello, "Too,few", unknownRow, hello) },
          (checked) => {
            assert.strictEqual(checked.importId, importId);
            const [first, second, third, fourth] = checked.rows;
            assert.strictEqual(first?._tag, "Read");
            if (first?._tag === "Read") {
              assert.isTrue(first.verdict.sendable);
              assert.strictEqual(first.postId, rowPost(1));
              assert.isNull(first.repeats);
            }
            assert.deepStrictEqual(second, {
              _tag: "Unreadable",
              row: 2,
              problems: [],
              cellCount: { expected: 3, found: 2 },
            });
            assert.strictEqual(third?._tag, "Read");
            if (third?._tag === "Read")
              assert.deepStrictEqual(third.verdict.unknownSocialAccounts, [
                "social-account-stranger" as never,
              ]);
            assert.strictEqual(fourth?._tag, "Read");
            if (fourth?._tag === "Read")
              assert.deepStrictEqual(fourth.repeats, { earlier: 1, socialAccountIds: [mastodon] });
          },
        ),
        // One look-up for the whole file.
        Story.call(Directory.lookUp, {
          workspaceId: ws,
          socialAccountIds: [mastodon, "social-account-stranger" as never],
        }),
        Story.returned(Directory.lookUp, { socialAccounts: [socialAccounts[0]!], files: [] }),
      ),
  );

  it.effect("a file that cannot be read as posts is refused with why", () =>
    checking(
      as(scheduler),
      Story.query(CheckImport, { workspaceId: ws, importKey: key, csv: "text,colour\nHello,blue" }),
      Story.rejected(
        ImportUnreadable.make({ fault: { column: "colour", problem: "unknownColumn" } }),
      ),
    ),
  );

  it.effect("one who may not write posts is refused", () =>
    checking(
      as(["post:read"]),
      Story.query(CheckImport, { workspaceId: ws, importKey: key, csv: file(hello) }),
      Story.rejected(MissingPermission.make({ permission: "post:create" })),
    ),
  );
});

describe("importing a file", () => {
  const twoRows = file(hello, unknownRow);

  it.effect("each row is sent in order as the importer, and what each came to is recorded", () =>
    story(
      Story.clock(nine),
      as(scheduler),
      importing(twoRows),
      Story.then(imported, accepted(twoRows, 2)),
      Story.replied({ importId, rows: 2 }),
      // Row 1: made and scheduled.
      Story.call(Members.now, { workspaceId: ws, userId: author }),
      Story.succeed(Members.now, { _tag: "Member", permissions: scheduler }),
      Story.call(Allowance.claim, { claimId: `${rowPost(1)}@2026-12`, month: december }),
      Story.succeed(Allowance.claim, { _tag: "Granted", month: december, fresh: true }),
      Story.call(Directory.lookUp, { workspaceId: ws, socialAccountIds: [mastodon] }),
      Story.succeed(Directory.lookUp, { socialAccounts, files: [] }),
      Story.then(
        Post.ref(rowPost(1)),
        PostCreated.make({
          workspaceId: ws,
          authorId: author,
          content: content("Hello"),
          targets: [{ targetId: targetIdOf(rowPost(1), mastodon), socialAccountId: mastodon }],
        }),
        PostScheduled.make({
          schedule: { at: at(monday), timeZone: utc },
          revision: 1,
          slot: null,
          month: december,
          freed: { slot: null, month: null },
          scheduledBy: UserId.make(author),
        }),
      ),
      Story.then(
        Fingerprints.ref(mastodon),
        FingerprintKept.make({
          postId: rowPost(1),
          digest: digestOf(content("Hello")),
          at: at(monday),
        }),
      ),
      Story.then(imported, RowSent.make({ row: 1, postId: rowPost(1) })),
      // Row 2: its social account is not the workspace's; its claim goes back.
      Story.call(Members.now, { workspaceId: ws, userId: author }),
      Story.succeed(Members.now, { _tag: "Member", permissions: scheduler }),
      Story.call(Allowance.claim, { claimId: `${rowPost(2)}@2026-12` }),
      Story.succeed(Allowance.claim, { _tag: "Granted", month: december, fresh: true }),
      Story.call(Directory.lookUp, {}),
      Story.succeed(Directory.lookUp, { socialAccounts, files: [] }),
      Story.call(Allowance.release, { claimId: `${rowPost(2)}@2026-12` }),
      Story.succeed(Allowance.release, undefined),
      Story.then(
        imported,
        RowRefused.make({
          row: 2,
          postId: rowPost(2),
          rejection: UnknownSocialAccounts.make({
            socialAccountIds: ["social-account-stranger" as never],
          }),
        }),
      ),
      Story.view(ImportProgress, imported, (progress) => {
        assert.strictEqual(progress._tag, "Accepted");
        if (progress._tag === "Accepted") {
          assert.isTrue(progress.done);
          assert.deepStrictEqual(
            progress.outcomes.map((outcome) => [outcome._tag, outcome.row]),
            [
              ["Sent", 1],
              ["Refused", 2],
            ],
          );
        }
      }),
    ),
  );

  it.effect("the importer gone, the rows left are refused and none is sent", () =>
    story(
      Story.clock(nine),
      as(scheduler),
      importing(twoRows),
      Story.then(imported, accepted(twoRows, 2)),
      Story.call(Members.now, {}),
      Story.succeed(Members.now, { _tag: "Gone" }),
      Story.then(
        imported,
        RowRefused.make({ row: 1, postId: rowPost(1), rejection: { _tag: "StarterGone" } }),
        RowRefused.make({ row: 2, postId: rowPost(2), rejection: { _tag: "StarterGone" } }),
      ),
    ),
  );

  it.effect(
    "sent again under its key, the same file is answered as the first time and nothing more happens",
    () =>
      story(
        Story.clock(nine),
        Story.given(imported, accepted(twoRows, 2), RowSent.make({ row: 1, postId: rowPost(1) })),
        as(scheduler),
        importing(twoRows),
        Story.then(imported),
        Story.replied({ importId, rows: 2 }),
      ),
  );

  it.effect("another file under a key already used is refused", () =>
    story(
      Story.clock(nine),
      Story.given(imported, accepted(twoRows, 2)),
      as(scheduler),
      importing(file(hello)),
      Story.rejected(ImportKeyReused.make({ importId })),
    ),
  );

  it.effect("a file that cannot be read is refused whole", () =>
    story(
      Story.clock(nine),
      as(scheduler),
      importing("text,social_accounts\nHello,x"),
      Story.rejected(ImportUnreadable.make({ fault: { column: "at", problem: "missingColumn" } })),
    ),
  );

  it.effect("rows that cannot be read are all listed, and nothing is imported", () =>
    story(
      Story.clock(nine),
      as(scheduler),
      importing(file(hello, "Too,few", `Hi,${mastodon},soon`)),
      Story.rejected(
        RowsUnreadable.make({
          rows: [
            { row: 2, problems: [], cellCount: { expected: 3, found: 2 } },
            { row: 3, problems: [{ column: "at", problem: "invalid" }], cellCount: null },
          ],
        }),
      ),
    ),
  );

  it.effect("rows repeating an earlier row near its time are listed, and nothing is imported", () =>
    story(
      Story.clock(nine),
      as(scheduler),
      importing(file(hello, hello)),
      Story.rejected(
        RowsRepeat.make({ rows: [{ row: 2, earlier: 1, socialAccountIds: [mastodon] }] }),
      ),
    ),
  );

  it.effect("one who may not write posts is refused", () =>
    story(
      as(["post:read"]),
      importing(file(hello)),
      Story.rejected(MissingPermission.make({ permission: "post:create" })),
    ),
  );

  it.effect("a row recorded already stays as it was", () =>
    story(
      Story.given(imported, accepted(twoRows, 2), RowSent.make({ row: 1, postId: rowPost(1) })),
      Story.when(
        RecordRow.make({
          importId,
          row: 1,
          postId: rowPost(1),
          rejection: { _tag: "StarterGone" },
        }),
      ),
      Story.then(imported),
    ),
  );
});
