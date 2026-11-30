import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { memberActing } from "../Acting.ts";
import { Marking } from "../Comment/Marking.projection.ts";
import { defaultPageSize, InvalidCursor, maxPageSize, parseCursor } from "../Page.ts";
import { readInbox } from "../Permissions.ts";
import { Schedule } from "./Schedule.projection.ts";
import { ThreadIndex, ThreadRow, ThreadStatus } from "./ThreadIndex.ts";

/** The caller's workspace's threads, newest post first, each with how many comments wait. */
export class Threads extends Domain.Query(
  "Threads",
  {
    input: { status: Schema.optionalKey(ThreadStatus) },
    success: ThreadRow,
    paged: true,
    waitsFor: [Schedule, Marking],
    middleware: [Session],
    rejects: [MissingPermission, InvalidCursor],
  },
  {
    description:
      "Lists the workspace's threads (the comments under one post on one social account), newest post first: whether each is still read, how many comments it holds and how many wait for an answer. Needs inbox:read.",
  },
) {}

export const ThreadsLive = Threads.toLayer(
  Effect.gen(function* () {
    const index = yield* ThreadIndex;
    return Effect.fn(function* (input, page) {
      const actor = yield* memberActing(readInbox);
      if (actor._tag !== "Member") return yield* new MissingPermission({ permission: readInbox });
      const after = page.after === undefined ? Option.none() : parseCursor(page.after);
      if (page.after !== undefined && Option.isNone(after)) return yield* new InvalidCursor();
      return yield* index.page(actor.workspaceId, Option.fromUndefinedOr(input.status), { after, take: page.take });
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
