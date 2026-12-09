import * as Cluster from "@alchemy.run/effect-cluster";
import * as Effect from "effect/Effect";
import { jobs } from "../../Jobs.ts";
import { cronJob } from "../Peal.ts";

/** The public API's idempotency records past their time, deleted hourly. */
export class IdempotencyPurge extends Cluster.Cron<IdempotencyPurge>()("IdempotencyPurge") {}

/** Once per scheduled time across the cluster. The App stack deploys it (`Crons.ts`). */
export default IdempotencyPurge.make(
  {
    main: import.meta.url,
    cron: jobs.idempotencyPurge.cron,
    skipIfOlderThan: jobs.idempotencyPurge.skipIfOlderThan,
  },
  cronJob("idempotencyPurge", jobs.idempotencyPurge).pipe(Effect.orDie),
);
