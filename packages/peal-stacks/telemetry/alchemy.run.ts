import * as Axiom from "@alchemy.run/axiom";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";

import { isTelemetryStage, telemetrySettings, telemetryStages } from "./src/Settings.ts";
import { Telemetry } from "./src/Stack.ts";
import { telemetry } from "./src/Telemetry.ts";

/**
 * The Telemetry stack: one stage per stage that sends to Axiom, `sandbox`
 * and `production`, each with its own datasets, ingest token, notifiers and
 * monitors (src/Settings.ts). Any other stage is refused, so a deploy
 * without `--stage` makes nothing. Axiom is reached with the stage's own
 * deploy token in `AXIOM_TOKEN`, Slack's webhook is the stage's
 * `SLACK_ALERTS_WEBHOOK_URL`, its Telegram bot and chat
 * `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`, and the Claude Code routine's trigger
 * `CLAUDE_ROUTINE_ID` and `CLAUDE_ROUTINE_TOKEN` (production only), all
 * from Proton Pass through `pass-cli run --env-file <stage>.pass.env` and
 * never stored but in the state (AGENTS.md); the state is in Cloudflare's
 * encrypted store, where the App stack reads its outputs.
 */
export default Telemetry.make(
  {
    providers: Axiom.providers(),
    state: Cloudflare.state(),
    secrets: [Alchemy.Secrets.ProcessEnv()],
  },
  Effect.gen(function* () {
    const { stage } = yield* Alchemy.Stack;
    if (!isTelemetryStage(stage)) {
      return yield* Effect.die(
        new Error(`The Telemetry stack has the stages ${telemetryStages.join(" and ")}, not "${stage}": pass --stage.`),
      );
    }
    const slackWebhook = yield* Config.option(Config.Redacted("SLACK_ALERTS_WEBHOOK_URL")).pipe(Effect.orDie);
    const telegram = yield* Config.option(
      Config.all({ botToken: Config.Redacted("TELEGRAM_BOT_TOKEN"), chatId: Config.Redacted("TELEGRAM_CHAT_ID") }),
    ).pipe(Effect.orDie);
    const claudeRoutine = yield* Config.option(
      Config.all({ routineId: Config.String("CLAUDE_ROUTINE_ID"), token: Config.Redacted("CLAUDE_ROUTINE_TOKEN") }),
    ).pipe(Effect.orDie);
    return yield* telemetry(telemetrySettings[stage], { slackWebhook, telegram, claudeRoutine });
  }),
);
