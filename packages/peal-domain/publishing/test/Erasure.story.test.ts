import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { Erasure } from "../src/Erasure/Erasure.aggregate.ts";
import { ErasureStatus } from "../src/Erasure/ErasureStatus.view.ts";
import { EraseWorkspace, WorkspaceErased, WorkspaceErasing } from "../src/Erasure/EraseWorkspace.command.ts";
import { WorkspaceErasure } from "../src/Erasure/WorkspaceErasure.saga.ts";
import { CreatePost } from "../src/Post/CreatePost.command.ts";
import { AddComment, ThreadStarted } from "../src/Review/AddComment.command.ts";
import { Thread } from "../src/Review/Thread.aggregate.ts";
import { ThreadId } from "../src/Review/Thread.id.ts";
import { as, author, created, hello, known, oneTarget, post, postId, story, ws } from "./fixtures.ts";

// A deleted workspace's posts, erased: each post and its review threads
// removed, with what they said. Synthetic ids and text only.

const erasure = Erasure.ref(ws);
const threadId = ThreadId.make("thread-1");

describe("a deleted workspace's posts", () => {
  it.effect("are removed with their review threads, then the erasure is recorded done; asked again, nothing more", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      as(["post:create", "post:read"], author),
      known(),
      Story.when(new CreatePost({ postId, workspaceId: ws, content: hello, targets: oneTarget })),
      Story.then(post, created()),
      Story.when(new AddComment({ threadId, postId, anchor: null, text: "A synthetic remark" })),
      Story.then(
        Thread.ref(threadId),
        new ThreadStarted({ workspaceId: ws, postId, anchor: null, author: { _tag: "Member", userId: author }, text: "A synthetic remark" }),
      ),
      Story.when(new EraseWorkspace({ workspaceId: ws })),
      Story.then(erasure, new WorkspaceErasing()),
      Story.then(erasure, new WorkspaceErased()),
      Story.saga(WorkspaceErasure, ws, { _tag: "Completed", result: undefined }),
      Story.state(post, { _tag: "Absent" }),
      Story.state(Thread.ref(threadId), { _tag: "Absent" }),
      Story.view(ErasureStatus, erasure, { status: "erased" }),
      Story.when(new EraseWorkspace({ workspaceId: ws })),
      Story.then(erasure),
      Story.replied({ erased: true }),
    ),
  );
});
