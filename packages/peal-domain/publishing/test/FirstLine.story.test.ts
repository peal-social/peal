import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import type { Content } from "../src/Post/Content.ts";
import { CopyPost, copiedTargetOf } from "../src/Post/CopyPost.command.ts";
import { PostCreated } from "../src/Post/CreatePost.command.ts";
import { DeletePost, PostDeleted } from "../src/Post/DeletePost.command.ts";
import { PostEdited } from "../src/Post/EditPost.command.ts";
import { firstLineOf, maxFirstLine } from "../src/Post/FirstLine.ts";
import { List } from "../src/Post/List.query.ts";
import { Post } from "../src/Post/Post.aggregate.ts";
import {
  as,
  author,
  created,
  mastodon,
  oneTarget,
  post,
  postId,
  scheduler,
  story,
  text,
  thread,
  ws,
} from "./fixtures.ts";

// What a post's row keeps of its text: the first line of its first part,
// bounded, written as the post is written and changed, and gone with the
// row. Synthetic ids and text only.

const firstLines = (page: { readonly entries: ReadonlyArray<{ readonly firstLine: unknown }> }) =>
  page.entries.map((row) => row.firstLine);

const parts = (...texts: ReadonlyArray<string>): Content => ({
  parts: texts.map((each) => ({ text: each, media: [], delaySeconds: 0 })),
});

describe("a post's first line", () => {
  it("is its first part's first line that says something, its spaces made one", () => {
    assert.strictEqual(
      firstLineOf(text("\n  \r\n  Spring   launch\tday  \nMore below")),
      "Spring launch day",
    );
    assert.strictEqual(firstLineOf(thread), "First part");
    // A later part, or a social account's own text, never stands for it.
    assert.isNull(firstLineOf(parts("", "Second part")));
  });

  it("ends a line at NEL and the line and paragraph separators, and skips one that shows nothing", () => {
    assert.strictEqual(firstLineOf(text("One\u0085Two")), "One");
    assert.strictEqual(firstLineOf(text("One\u2028Two\u2029Three")), "One");
    // A line of zero-width spaces, joiners, word joiners or BOMs shows nothing.
    assert.strictEqual(firstLineOf(text("\u200B\u200C\u200D\u2060\uFEFF\nShown")), "Shown");
    assert.isNull(firstLineOf(text("\u200B \u2060")));
  });

  it("makes its control characters spaces: Postgres keeps no NUL, and a control shows nothing", () => {
    assert.strictEqual(
      firstLineOf(text("Hi\u0000there\u007F and\u0080 more")),
      "Hi there and more",
    );
    assert.strictEqual(firstLineOf(text("\u0000\u0001\nAfter controls")), "After controls");
  });

  it("leaves out the invisible characters a line starts with, and skips a line of only those", () => {
    assert.strictEqual(firstLineOf(text("\u3164\u2800\u00AD\u200B Shown")), "Shown");
    assert.strictEqual(firstLineOf(text("\u3164 \u2800\nSecond")), "Second");
  });

  it("is null for a first part with only files", () => {
    const media = {
      parts: [{ text: " \n ", media: [MediaAssetId.make("asset-1")], delaySeconds: 0 }],
    };
    assert.isNull(firstLineOf(media));
  });

  it(`is cut to ${maxFirstLine} units between two characters, never inside one`, () => {
    const long = "a".repeat(maxFirstLine + 30);
    assert.strictEqual(firstLineOf(text(long)), "a".repeat(maxFirstLine));
    // A family emoji (eleven units) that would straddle the limit is left out whole.
    const family = "👩‍👩‍👧‍👦";
    const straddling = `${"b".repeat(maxFirstLine - 5)}${family} after`;
    assert.strictEqual(firstLineOf(text(straddling)), "b".repeat(maxFirstLine - 5));
    const flags = "🇫🇷".repeat(40);
    const cut = firstLineOf(text(flags)) ?? "";
    assert.isAtMost(cut.length, maxFirstLine);
    assert.strictEqual(cut, "🇫🇷".repeat(maxFirstLine / 4));
    // A first character longer than the bound alone is cut between code points.
    const stacked = `e${"\u0301".repeat(maxFirstLine + 10)} after`;
    assert.strictEqual(firstLineOf(text(stacked)), `e${"\u0301".repeat(maxFirstLine - 1)}`);
  });

  it("never holds more than its bound, nor a broken character, whatever the text", () => {
    const pieces = ["a", " ", "\n", "é", "🇫🇷", "👩‍👩‍👧‍👦", "é", "\t", "日本", "\u0085", "\u200B"];
    for (let seed = 1; seed <= 200; seed++) {
      let body = "";
      for (let n = 0; n < (seed * 7) % 160; n++)
        body += pieces[(seed * 31 + n * 17) % pieces.length];
      const line = firstLineOf(text(body));
      if (line === null) continue;
      assert.isAtMost(line.length, maxFirstLine);
      assert.notMatch(line, /\s{2}|^\s|\s$|\n/);
      assert.isFalse(
        /[\uD800-\uDBFF]$/.test(line),
        `a lone surrogate ends ${JSON.stringify(line)}`,
      );
    }
  });
});

describe("the list keeps each post's first line", () => {
  it.effect("as the post is written, edited and copied", () => {
    const copyId = PostId.make("post-first-line-copy");
    const edited = parts("Edited opening", "a thread's second part");
    return story(
      as(scheduler),
      Story.given(post, created(text("Draft opening\nsecond line"))),
      Story.query(List, {}, (page) => assert.deepStrictEqual(firstLines(page), ["Draft opening"])),
      Story.given(post, PostEdited.make({ content: edited, targets: oneTarget })),
      Story.query(List, {}, (page) => assert.deepStrictEqual(firstLines(page), ["Edited opening"])),
      Story.when(CopyPost.make({ postId: copyId, fromPostId: postId, workspaceId: ws })),
      Story.then(
        Post.ref(copyId),
        PostCreated.make({
          workspaceId: ws,
          authorId: author,
          content: edited,
          targets: [{ targetId: copiedTargetOf(copyId, mastodon), socialAccountId: mastodon }],
        }),
      ),
      Story.query(List, {}, (page) =>
        assert.deepStrictEqual(firstLines(page), ["Edited opening", "Edited opening"]),
      ),
    );
  });

  it.effect("as null for a post that shows only files", () =>
    story(
      as(scheduler),
      Story.given(
        Post.ref(PostId.make("post-only-files")),
        created({ parts: [{ text: "", media: [MediaAssetId.make("asset-1")], delaySeconds: 0 }] }),
      ),
      Story.query(List, {}, (page) => assert.deepStrictEqual(firstLines(page), [null])),
    ),
  );

  it.effect("without a NUL or other control character the post's text holds", () =>
    story(
      as(scheduler),
      Story.given(post, created(text("Hi\u0000there\u0007!"))),
      Story.query(List, {}, (page) => assert.deepStrictEqual(firstLines(page), ["Hi there !"])),
    ),
  );

  it.effect("until the post is deleted: its row, and its first line, go", () =>
    story(
      as(scheduler),
      Story.given(post, created(text("A line to forget"))),
      Story.query(List, {}, (page) =>
        assert.deepStrictEqual(firstLines(page), ["A line to forget"]),
      ),
      Story.when(DeletePost.make({ postId })),
      Story.then(post, PostDeleted.make()),
      Story.query(List, {}, []),
    ),
  );
});
