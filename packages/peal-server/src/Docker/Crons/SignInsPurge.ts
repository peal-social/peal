import * as Cluster from "@alchemy.run/effect-cluster";
import * as Effect from "effect/Effect";
import { jobs } from "../../Jobs.ts";
import { cronJob } from "../Peal.ts";

/** The connect flow's sign-in state past its 15 minutes, deleted hourly. */
export class SignInsPurge extends Cluster.Cron<SignInsPurge>()("SignInsPurge") {}

/** Once per scheduled time across the cluster. The App stack deploys it (`Crons.ts`). */
export default SignInsPurge.make(
  {
    main: import.meta.url,
    cron: jobs.signInsPurge.cron,
    skipIfOlderThan: jobs.signInsPurge.skipIfOlderThan,
  },
  cronJob("signInsPurge", jobs.signInsPurge).pipe(Effect.orDie),
);
