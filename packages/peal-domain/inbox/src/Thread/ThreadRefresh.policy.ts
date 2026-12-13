import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Gate } from "../Gate.external.ts";
import { ThreadNudged } from "./NudgeThread.command.ts";
import { Thread } from "./Thread.aggregate.ts";

/**
 * Whenever a thread is nudged (by a real-time comment webhook or an on-demand
 * external attach), read its comments immediately on a runner through the
 * social account's gate, instead of waiting for the next sweep or calling a
 * platform from the API container (whose gate is unhosted). Best effort:
 * `Schedule` also moves `nextReadAt` to now, so the sweep catches any read
 * that did not complete here.
 */
export class ThreadRefresh extends Domain.Policy(
  "ThreadRefresh",
  { from: Thread, on: [ThreadNudged] },
  { description: "Reads a nudged thread's comments immediately through the runner's gate." },
) {}

export const ThreadRefreshLive = ThreadRefresh.toLayer(
  Effect.gen(function* () {
    const gate = yield* Gate;

    return Effect.fn(function* ({ source, event }) {
      yield* gate
        .readThread({
          threadId: source.id,
          workspaceId: event.workspaceId,
          socialAccountId: event.socialAccountId,
          platform: event.platform,
          platformPostId: event.platformPostId ?? "",
        })
        .pipe(Effect.ignore);
    });
  }),
);
