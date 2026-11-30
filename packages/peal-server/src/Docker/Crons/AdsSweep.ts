import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AdsSweep } from "../../Ads/AdsCrons.ts";
import { cronJobOf, jobs } from "../../Jobs.ts";
import { Pool, RunnerHost } from "../Peal.ts";

/**
 * What the ad networks hold of each connected ad account, every ten minutes. Once per scheduled time across
 * the cluster, on the pool's runners, with the services the runners' host
 * gives its jobs (`hostPeal`'s `jobs`). The App stack deploys it
 * (`Crons.ts`).
 */
export default AdsSweep.make(
  { main: import.meta.url, cron: jobs.adsSweep.cron, skipIfOlderThan: jobs.adsSweep.skipIfOlderThan },
  cronJobOf("adsSweep", jobs.adsSweep).pipe(Effect.provide(Layer.merge(RunnerHost.jobs, Pool)), Effect.orDie),
);
