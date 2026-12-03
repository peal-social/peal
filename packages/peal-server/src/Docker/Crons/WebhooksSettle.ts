import * as Cluster from "@alchemy.run/effect-cluster";
import * as Effect from "effect/Effect";
import { jobs } from "../../Jobs.ts";
import { cronJob } from "../Peal.ts";

/** The webhooks' vault, settled with the model once a day: the rows a command left pending. */
export class WebhooksSettle extends Cluster.Cron<WebhooksSettle>()("WebhooksSettle") {}

/** Once per scheduled time across the cluster. The App stack deploys it (`Crons.ts`). */
export default WebhooksSettle.make(
  {
    main: import.meta.url,
    cron: jobs.webhooksSettle.cron,
    skipIfOlderThan: jobs.webhooksSettle.skipIfOlderThan,
  },
  cronJob("webhooksSettle", jobs.webhooksSettle).pipe(Effect.orDie),
);
