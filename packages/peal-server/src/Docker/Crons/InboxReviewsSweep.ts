import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ReviewsSweep } from "../../Inbox/Sweeps.ts";
import { cronJobOf, jobs } from "../../Jobs.ts";
import { Pool, RunnerHost } from "../Peal.ts";

/**
 * The inbox's reviews read from each location, hourly. Once per scheduled time across
 * the cluster, on the pool's runners, with the services the runners' host
 * gives its jobs (`hostPeal`'s `jobs`). The App stack deploys it
 * (`Crons.ts`).
 */
export default ReviewsSweep.make(
  { main: import.meta.url, cron: jobs.inboxReviews.cron, skipIfOlderThan: jobs.inboxReviews.skipIfOlderThan },
  cronJobOf("inboxReviews", jobs.inboxReviews).pipe(Effect.provide(Layer.merge(RunnerHost.jobs, Pool)), Effect.orDie),
);
