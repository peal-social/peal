import * as Axiom from "@alchemy.run/axiom";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PostHog from "peal-stacks-providers/PostHog/Providers";
import { PlainSettings, ProtonPassSecrets, readTelemetrySecrets } from "./src/Secrets.ts";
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
 * named in `src/Secrets.ts`, resolved from Proton Pass by Alchemy's Proton
 * Pass provider, never stored but in the state (AGENTS.md); the state is in
 * Cloudflare's encrypted store, where the App stack reads its outputs.
 */
export default Telemetry.make(
  {
    providers: Layer.mergeAll(Axiom.providers(), PostHog.providers()),
    state: Cloudflare.state(),
    secrets: [PlainSettings, ProtonPassSecrets, Alchemy.Secrets.ProcessEnv()],
  },
  Effect.gen(function* () {
    const { stage } = yield* Alchemy.Stack;
    if (!isTelemetryStage(stage)) {
      return yield* Effect.die(
        new Error(
          `The Telemetry stack has the stages ${telemetryStages.join(" and ")}, not "${stage}": pass --stage.`,
        ),
      );
    }
    const env = yield* readTelemetrySecrets;
    const slackWebhook = env.SLACK_ALERTS_WEBHOOK_URL;
    const telegram = Option.all({ botToken: env.TELEGRAM_BOT_TOKEN, chatId: env.TELEGRAM_CHAT_ID });
    const claudeRoutine = Option.all({
      routineId: env.CLAUDE_ROUTINE_ID,
      token: env.CLAUDE_ROUTINE_TOKEN,
    });
    return yield* telemetry(telemetrySettings[stage], { slackWebhook, telegram, claudeRoutine });
  }),
);
