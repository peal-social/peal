import * as Effect from "effect/Effect";
import { ReviewsSweep } from "../../Inbox/Sweeps.ts";
import { jobs } from "../../Jobs.ts";
import { cronJob } from "../Peal.ts";

/**
 * The inbox's reviews read from each location, hourly. Once per scheduled time across
 * the cluster, on the pool's runners, with the services the runners' host
 * gives its jobs (`hostPeal`'s `jobs`). The App stack deploys it
 * (`Crons.ts`).
 */
export default ReviewsSweep.make(
  {
    main: import.meta.url,
    cron: jobs.inboxReviews.cron,
    skipIfOlderThan: jobs.inboxReviews.skipIfOlderThan,
  },
  cronJob("inboxReviews", jobs.inboxReviews).pipe(Effect.orDie),
);
