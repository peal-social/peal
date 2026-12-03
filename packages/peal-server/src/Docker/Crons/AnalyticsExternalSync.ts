import * as Effect from "effect/Effect";
import { AnalyticsExternalSync } from "../../Analytics/ExternalSync.ts";
import { jobs } from "../../Jobs.ts";
import { cronJob } from "../Peal.ts";

/**
 * Syncs posts published outside Peal for active social accounts every 6 hours,
 * on the pool's runners, with the services `hostPeal`'s `jobs` provides.
 */
export default AnalyticsExternalSync.make(
  {
    main: import.meta.url,
    cron: jobs.analyticsExternalSync.cron,
    skipIfOlderThan: jobs.analyticsExternalSync.skipIfOlderThan,
  },
  cronJob("analyticsExternalSync", jobs.analyticsExternalSync).pipe(Effect.orDie),
);
