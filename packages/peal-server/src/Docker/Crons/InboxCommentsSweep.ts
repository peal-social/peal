import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CommentsSweep } from "../../Inbox/Sweeps.ts";
import { cronJobOf, jobs } from "../../Jobs.ts";
import { Pool, RunnerHost } from "../Peal.ts";

/**
 * The inbox's comments read from each followed post, every ten minutes. Once per scheduled time across
 * the cluster, on the pool's runners, with the services the runners' host
 * gives its jobs (`hostPeal`'s `jobs`). The App stack deploys it
 * (`Crons.ts`).
 */
export default CommentsSweep.make(
  { main: import.meta.url, cron: jobs.inboxComments.cron, skipIfOlderThan: jobs.inboxComments.skipIfOlderThan },
  cronJobOf("inboxComments", jobs.inboxComments).pipe(Effect.provide(Layer.merge(RunnerHost.jobs, Pool)), Effect.orDie),
);
