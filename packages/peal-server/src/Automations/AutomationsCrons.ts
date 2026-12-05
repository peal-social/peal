import * as Cluster from "@alchemy.run/effect-cluster";

/** Scheduled tick running due interval automations, sequence steps, and ad rules. */
export class AutomationsTick extends Cluster.Cron<AutomationsTick>()("AutomationsTick") {}
