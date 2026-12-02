import * as Axiom from "@alchemy.run/axiom";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";

import { telemetrySettings, telemetryStage } from "./src/Settings.ts";
import { Telemetry } from "./src/Stack.ts";
import { telemetry } from "./src/Telemetry.ts";

/**
 * The Telemetry stack, one stage (`peal`): Peal's datasets at Axiom, which
 * the sandbox and production share, each stage's ingest token, and
 * production's alerts. Axiom is reached with the token in `AXIOM_TOKEN`,
 * Slack's webhook is `SLACK_ALERTS_WEBHOOK_URL` and the Claude Code
 * routine's trigger `CLAUDE_ROUTINE_ID` and `CLAUDE_ROUTINE_TOKEN`, all from Proton Pass
 * through `pass-cli run --env-file telemetry.pass.env` and never stored
 * but in the state (AGENTS.md); the state is in Cloudflare's encrypted
 * store, where the App stack reads its outputs.
 */
export default Telemetry.make(
  {
    providers: Axiom.providers(),
    state: Cloudflare.state(),
    secrets: [Alchemy.Secrets.ProcessEnv()],
  },
  Effect.gen(function* () {
    const { stage } = yield* Alchemy.Stack;
    if (stage !== telemetryStage) {
      return yield* Effect.die(
        new Error(`The Telemetry stack has one stage, "${telemetryStage}", not "${stage}": pass --stage ${telemetryStage}.`),
      );
    }
    const slackWebhook = yield* Config.option(Config.Redacted("SLACK_ALERTS_WEBHOOK_URL")).pipe(Effect.orDie);
    const claudeRoutine = yield* Config.option(
      Config.all({ routineId: Config.String("CLAUDE_ROUTINE_ID"), token: Config.Redacted("CLAUDE_ROUTINE_TOKEN") }),
    ).pipe(Effect.orDie);
    return yield* telemetry(telemetrySettings, { slackWebhook, claudeRoutine });
  }),
);
