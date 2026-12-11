import * as Cluster from "@alchemy.run/effect-cluster";
import * as Effect from "effect/Effect";
import { jobs } from "../../Jobs.ts";
import { cronJob } from "../Peal.ts";

/** The posts index's first lines kept before it kept them, filled every ten minutes until none is left. */
export class PostFirstLines extends Cluster.Cron<PostFirstLines>()("PostFirstLines") {}

/** Once per scheduled time across the cluster. The App stack deploys it (`Crons.ts`). */
export default PostFirstLines.make(
  {
    main: import.meta.url,
    cron: jobs.postFirstLines.cron,
    skipIfOlderThan: jobs.postFirstLines.skipIfOlderThan,
  },
  cronJob("postFirstLines", jobs.postFirstLines).pipe(Effect.orDie),
);
