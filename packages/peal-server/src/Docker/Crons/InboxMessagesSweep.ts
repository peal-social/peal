import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MessagesSweep } from "../../Inbox/Sweeps.ts";
import { cronJobOf, jobs } from "../../Jobs.ts";
import { Pool, RunnerHost } from "../Peal.ts";

/**
 * The inbox's direct messages read where they are due, every minute. Once per scheduled time across
 * the cluster, on the pool's runners, with the services the runners' host
 * gives its jobs (`hostPeal`'s `jobs`). The App stack deploys it
 * (`Crons.ts`).
 */
export default MessagesSweep.make(
  { main: import.meta.url, cron: jobs.inboxMessages.cron, skipIfOlderThan: jobs.inboxMessages.skipIfOlderThan },
  cronJobOf("inboxMessages", jobs.inboxMessages).pipe(Effect.provide(Layer.merge(RunnerHost.jobs, Pool)), Effect.orDie),
);
