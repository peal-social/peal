import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Post } from "../Post/Post.aggregate.ts";
import { AddVisitorComment } from "./AddVisitorComment.command.ts";
import { Link } from "./Link.aggregate.ts";
import { commentsIn, Thread } from "./Thread.aggregate.ts";
import { admitted } from "./Visiting.ts";
import { VisitorWindow, WriteCounted, windowsOf } from "./VisitorWindow.aggregate.ts";
import { writing } from "./Writing.ts";

/**
 * A visitor's comment, as one decision across the link, its post, the
 * thread and the visitor's two windows: the write is taken, and counted,
 * or nothing is recorded.
 */
export class VisitorCommenting extends Domain.Decision(AddVisitorComment, {
  reads: { link: Link, post: Post, thread: Thread, windows: VisitorWindow },
  keyOf: (cmd) => ({
    link: cmd.linkId,
    post: cmd.postId,
    thread: cmd.threadId,
    windows: windowsOf(cmd.addressDigest, cmd.linkId, cmd.window),
  }),
  decide: Effect.fn(function* ({ link, post, thread, windows }, cmd, { now }) {
    const { post: written, name } = yield* admitted(
      link.state,
      post.state,
      windows,
      cmd,
      now,
      "comment",
    );
    const event = yield* writing(
      thread.state,
      cmd.threadId,
      cmd.postId,
      written,
      cmd.anchor,
      cmd.text,
      {
        _tag: "Visitor",
        linkId: cmd.linkId,
        name,
      },
    );

    return [
      thread.record(event),
      ...windows.map((window: (typeof windows)[number]) => window.record(WriteCounted.make())),
    ];
  }),
  reply: ({ thread }) => ({ comments: commentsIn(thread) }),
}) {}
