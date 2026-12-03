import * as Cluster from "@alchemy.run/effect-cluster";
import * as Effect from "effect/Effect";
import { jobs } from "../../Jobs.ts";
import { cronJob } from "../Peal.ts";

/** The server's quota ledger past what it still counts, pruned hourly. */
export class QuotaPrune extends Cluster.Cron<QuotaPrune>()("QuotaPrune") {}

/** Once per scheduled time across the cluster. The App stack deploys it (`Crons.ts`). */
export default QuotaPrune.make(
  {
    main: import.meta.url,
    cron: jobs.quotaPrune.cron,
    skipIfOlderThan: jobs.quotaPrune.skipIfOlderThan,
  },
  cronJob("quotaPrune", jobs.quotaPrune).pipe(Effect.orDie),
);
