import * as Effect from "effect/Effect";
import { InboxRetention } from "../../Inbox/Sweeps.ts";
import { jobs } from "../../Jobs.ts";
import { cronJob } from "../Peal.ts";

/**
 * The inbox's retention: what passed its 30 days, hourly. Once per scheduled time across
 * the cluster, on the pool's runners, with the services the runners' host
 * gives its jobs (`hostPeal`'s `jobs`). The App stack deploys it
 * (`Crons.ts`).
 */
export default InboxRetention.make(
  {
    main: import.meta.url,
    cron: jobs.inboxRetention.cron,
    skipIfOlderThan: jobs.inboxRetention.skipIfOlderThan,
  },
  cronJob("inboxRetention", jobs.inboxRetention).pipe(Effect.orDie),
);
