import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { ThreadStarted } from "./AddComment.command.ts";
import { Thread } from "./Thread.aggregate.ts";
import { ThreadId } from "./Thread.id.ts";

/** Each post's review threads, by id: what a workspace's erasure removes with the post. Internal. */
export class PostThreads extends Domain.View(
  "PostThreads",
  {
    from: [Thread],
    key: PostId,
    keyOf: { ThreadStarted: ({ event }) => event.postId },
    state: Schema.Struct({ threads: Schema.Array(ThreadId) }),
    initial: { threads: [] },
    evolve: {
      ThreadStarted: (v, _: ThreadStarted, { source }) => ({ threads: [...v.threads, source.id] }),
    },
  },
  { description: "The review threads of each post." },
) {}
