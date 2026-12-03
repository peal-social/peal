import * as Effect from "effect/Effect";
import { CommentsSweep } from "../../Inbox/Sweeps.ts";
import { jobs } from "../../Jobs.ts";
import { cronJob } from "../Peal.ts";

/**
 * The inbox's comments read from each followed post, every ten minutes. Once per scheduled time across
 * the cluster, on the pool's runners, with the services the runners' host
 * gives its jobs (`hostPeal`'s `jobs`). The App stack deploys it
 * (`Crons.ts`).
 */
export default CommentsSweep.make(
  {
    main: import.meta.url,
    cron: jobs.inboxComments.cron,
    skipIfOlderThan: jobs.inboxComments.skipIfOlderThan,
  },
  cronJob("inboxComments", jobs.inboxComments).pipe(Effect.orDie),
);
