import * as Cluster from "@alchemy.run/effect-cluster";

/**
 * The sweep that reads what the networks hold of each connected ad
 * account, every ten minutes, a batch at a time (`Sweep.ts`). Declared
 * bare: the wiring gives it its schedule and pool with
 * `AdsSweep.make({ main, cron: "*\/10 * * * *", skipIfOlderThan: "10 minutes" }, sweepJob.pipe(...))`.
 */
export class AdsSweep extends Cluster.Cron<AdsSweep>()("AdsSweep") {}

/** The retention sweep of the days read, once a day (`0 4 * * *`). */
export class AdsPurge extends Cluster.Cron<AdsPurge>()("AdsPurge") {}
