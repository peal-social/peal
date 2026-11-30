import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AdsPurge } from "../../Ads/AdsCrons.ts";
import { cronJobOf, jobs } from "../../Jobs.ts";
import { Pool, RunnerHost } from "../Peal.ts";

/**
 * The ads' retention of the days read, daily. Once per scheduled time across
 * the cluster, on the pool's runners, with the services the runners' host
 * gives its jobs (`hostPeal`'s `jobs`). The App stack deploys it
 * (`Crons.ts`).
 */
export default AdsPurge.make(
  { main: import.meta.url, cron: jobs.adsPurge.cron, skipIfOlderThan: jobs.adsPurge.skipIfOlderThan },
  cronJobOf("adsPurge", jobs.adsPurge).pipe(Effect.provide(Layer.merge(RunnerHost.jobs, Pool)), Effect.orDie),
);
