import * as Effect from "effect/Effect";
import { AnalyticsPurge } from "../../Analytics/Purge.ts";
import { jobs } from "../../Jobs.ts";
import { cronJob } from "../Peal.ts";

/**
 * Analytics' retention: the snapshots and days past each platform's period, daily. Once per scheduled time across
 * the cluster, on the pool's runners, with the services the runners' host
 * gives its jobs (`hostPeal`'s `jobs`). The App stack deploys it
 * (`Crons.ts`).
 */
export default AnalyticsPurge.make(
  {
    main: import.meta.url,
    cron: jobs.analyticsPurge.cron,
    skipIfOlderThan: jobs.analyticsPurge.skipIfOlderThan,
  },
  cronJob("analyticsPurge", jobs.analyticsPurge).pipe(Effect.orDie),
);
