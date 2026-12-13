import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { staffOnly } from "peal-domain-shared/Permission";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PostIndex, type PostRow } from "./PostIndex.ts";
import { PostLedger } from "./PostLedger.projection.ts";

/** How far ahead the staff's read looks for posts due. */
export const dueWindow = Duration.hours(1);

/** How late a post may start before it counts as overdue. */
export const overdueAfter = Duration.minutes(5);

/** How many of the posts due, and of those overdue, are listed. */
export const dueListed = 50;

/** A post waiting for its time, as the staff's read lists it: never its text. */
export const WaitingPost = Schema.Struct({
  postId: PostId,
  workspaceId: WorkspaceId,
  scheduledAt: Schema.DateTimeUtc,
});

/** How many posts wait in a window, and the first of them, soonest first. */
export const Waiting = Schema.Struct({
  total: Schema.Int,
  posts: Schema.Array(WaitingPost),
});

/** The posts due soon and those overdue, in every workspace, at `checkedAt`. */
export const DueAnswer = Schema.Struct({
  checkedAt: Schema.DateTimeUtc,
  /** Due within the hour (`dueWindow`). */
  soon: Waiting,
  /** Still waiting more than five minutes past their time (`overdueAfter`): publishing should have started them. */
  overdue: Waiting,
});

/** The posts due across every workspace: the publishing side of the server's health, for staff. */
export class Due extends Domain.Query(
  "Due",
  {
    input: {},
    success: DueAnswer,
    waitsFor: [PostLedger],
    middleware: [Session],
    rejects: [StaffOnly],
  },
  {
    description:
      "The server's publishing at a glance, across every workspace: the posts due within the hour, and those still waiting more than five minutes past their time, which publishing should have started (how many, and the first 50 of each, soonest first, by id, workspace and time, never their text). Staff only.",
  },
) {}

/** The server's staff only. */
export const DueLive = Due.toLayer(
  Effect.gen(function* () {
    const index = yield* PostIndex;

    return Effect.fn(function* () {
      yield* staffOnly();
      const now = yield* DateTime.now;
      const late = DateTime.subtractDuration(now, overdueAfter);
      const listed = ({
        total,
        entries,
      }: {
        readonly total: number;
        readonly entries: ReadonlyArray<PostRow>;
      }) => ({
        total,
        posts: entries.flatMap(({ postId, workspaceId, scheduledAt }) =>
          scheduledAt === null ? [] : [{ postId, workspaceId, scheduledAt }],
        ),
      });
      const soon = yield* index.waiting(
        { from: Option.some(now), to: DateTime.addDuration(now, dueWindow) },
        dueListed,
      );
      const overdue = yield* index.waiting({ from: Option.none(), to: late }, dueListed);

      return { checkedAt: now, soon: listed(soon), overdue: listed(overdue) };
    });
  }),
);
