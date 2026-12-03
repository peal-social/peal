import * as Effect from "effect/Effect";
import { AdsPurge } from "../../Ads/AdsCrons.ts";
import { jobs } from "../../Jobs.ts";
import { cronJob } from "../Peal.ts";

/**
 * The ads' retention of the days read, daily. Once per scheduled time across
 * the cluster, on the pool's runners, with the services the runners' host
 * gives its jobs (`hostPeal`'s `jobs`). The App stack deploys it
 * (`Crons.ts`).
 */
export default AdsPurge.make(
  {
    main: import.meta.url,
    cron: jobs.adsPurge.cron,
    skipIfOlderThan: jobs.adsPurge.skipIfOlderThan,
  },
  cronJob("adsPurge", jobs.adsPurge).pipe(Effect.orDie),
);
