import * as Cluster from "@alchemy.run/effect-cluster";
import * as Effect from "effect/Effect";
import { jobs } from "../../Jobs.ts";
import { cronJob } from "../Peal.ts";

/** Daily Stripe <-> PostHog <-> Billing domain reconciliation. */
export class BillingReconciliation extends Cluster.Cron<BillingReconciliation>()(
  "BillingReconciliation",
) {}

/** Once per scheduled time across the cluster. The App stack deploys it (`Crons.ts`). */
export default BillingReconciliation.make(
  {
    main: import.meta.url,
    cron: jobs.billingReconciliation.cron,
    skipIfOlderThan: jobs.billingReconciliation.skipIfOlderThan,
  },
  cronJob("billingReconciliation", jobs.billingReconciliation).pipe(Effect.orDie),
);
