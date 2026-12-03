import * as Effect from "effect/Effect";
import { AdsSweep } from "../../Ads/AdsCrons.ts";
import { jobs } from "../../Jobs.ts";
import { cronJob } from "../Peal.ts";

/**
 * What the ad networks hold of each connected ad account, every ten minutes. Once per scheduled time across
 * the cluster, on the pool's runners, with the services the runners' host
 * gives its jobs (`hostPeal`'s `jobs`). The App stack deploys it
 * (`Crons.ts`).
 */
export default AdsSweep.make(
  {
    main: import.meta.url,
    cron: jobs.adsSweep.cron,
    skipIfOlderThan: jobs.adsSweep.skipIfOlderThan,
  },
  cronJob("adsSweep", jobs.adsSweep).pipe(Effect.orDie),
);
