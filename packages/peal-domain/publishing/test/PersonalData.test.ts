import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { memoryPersonalData, PersonalData, type PostCopy } from "../src/PersonalData.ts";
import { PostState } from "../src/Post/PostState.ts";

// Publishing's part of a person's copy of their data: the posts they
// wrote, and every post of a workspace they alone belong to. Synthetic ids.

const person = UserId.make("user-copy");
const teammate = UserId.make("user-teammate");
const alone = WorkspaceId.make("ws-alone");
const shared = WorkspaceId.make("ws-shared");
const elsewhere = WorkspaceId.make("ws-elsewhere");

const post = (id: string, workspaceId: string, authorId: string | null): PostCopy => ({
  postId: PostId.make(id),
  post: Schema.decodeUnknownSync(PostState)({
    _tag: "Created",
    workspaceId,
    authorId,
    content: { parts: [{ text: `Synthetic ${id}`, media: [], delaySeconds: 0 }] },
    targets: [],
    revision: 0,
    requests: 0,
    approvedSubject: null,
    status: { _tag: "Draft" },
  }),
});

const posts = [
  post("by-me-alone", alone, person),
  post("by-a-key-alone", alone, null),
  post("by-me-shared", shared, person),
  post("by-teammate-shared", shared, teammate),
  post("by-key-shared", shared, null),
  post("not-my-workspace", elsewhere, person),
  { postId: PostId.make("absent"), post: Schema.decodeUnknownSync(PostState)({ _tag: "Absent" }) },
];

const subject = {
  userId: person,
  workspaces: [
    { workspaceId: alone, alone: true },
    { workspaceId: shared, alone: false },
  ],
};

describe("publishing's part of a person's copy", () => {
  it.effect("every post of their own workspace, and of a shared one only those they wrote", () =>
    Effect.gen(function* () {
      const port = yield* PersonalData;
      const { posts: kept } = yield* port.of(subject);
      assert.deepStrictEqual(
        kept.map(({ postId }) => postId),
        ["by-me-alone", "by-a-key-alone", "by-me-shared"],
      );
    }).pipe(Effect.provide(memoryPersonalData(posts))),
  );

  it.effect("a person in no workspace has no post", () =>
    Effect.gen(function* () {
      const port = yield* PersonalData;
      assert.deepStrictEqual((yield* port.of({ userId: person, workspaces: [] })).posts, []);
    }).pipe(Effect.provide(memoryPersonalData(posts))),
  );
});
