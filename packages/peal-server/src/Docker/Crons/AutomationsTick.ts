import * as Effect from "effect/Effect";
import { AutomationsTick } from "../../Automations/AutomationsCrons.ts";
import { jobs } from "../../Jobs.ts";
import { cronJob } from "../Peal.ts";

/** Runs scheduled automations every 5 minutes across the cluster. */
export default AutomationsTick.make(
  {
    main: import.meta.url,
    cron: jobs.automationsTick.cron,
    skipIfOlderThan: jobs.automationsTick.skipIfOlderThan,
  },
  cronJob("automationsTick", jobs.automationsTick).pipe(Effect.orDie),
);
