import * as ProtonPass from "@alchemy.run/proton-pass";
import { Stage } from "alchemy/Stage";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import type { TelemetryStage } from "./Settings.ts";

/** A stage's settings that are not secrets, by variable. */
const plain: Readonly<Record<TelemetryStage, Readonly<Record<string, string>>>> = {
  sandbox: {},
  production: {
    // PostHog EU's API host, which PostHog's Alchemy provider reads.
    POSTHOG_HOST: "https://eu.posthog.com",
  },
};

/**
 * A stage's references into the owner's Proton Pass vault "Peal", by
 * variable. No value here is a secret; a reference names where one is kept.
 */
const references: Readonly<Record<TelemetryStage, Readonly<Record<string, string>>>> = {
  sandbox: {
    // Axiom: the stage's deploy token, an advanced API token (datasets, API
    // tokens, monitors and notifiers, and ingest and query on every
    // dataset), which Axiom's provider reads.
    AXIOM_TOKEN: "pass://Peal/Axiom deploy · sandbox/AXIOM_TOKEN",
    SLACK_ALERTS_WEBHOOK_URL: "pass://Peal/Slack alerts · sandbox/SLACK_ALERTS_WEBHOOK_URL",
    TELEGRAM_BOT_TOKEN: "pass://Peal/Telegram bot · sandbox/TELEGRAM_BOT_TOKEN",
    TELEGRAM_CHAT_ID: "pass://Peal/Telegram bot · sandbox/TELEGRAM_CHAT_ID",
  },
  production: {
    AXIOM_TOKEN: "pass://Peal/Axiom · production/AXIOM_TOKEN",
    SLACK_ALERTS_WEBHOOK_URL: "pass://Peal/Slack alerts · production/SLACK_ALERTS_WEBHOOK_URL",
    TELEGRAM_BOT_TOKEN: "pass://Peal/Telegram bot · production/TELEGRAM_BOT_TOKEN",
    TELEGRAM_CHAT_ID: "pass://Peal/Telegram bot · production/TELEGRAM_CHAT_ID",
    // The Claude Code routine "Peal · Axiom alert", which production's
    // failures and errors wake through its API trigger: the trigger's id
    // (trig_…) and its bearer token.
    CLAUDE_ROUTINE_ID: "pass://Peal/Claude routine · Axiom alert/CLAUDE_ROUTINE_ID",
    CLAUDE_ROUTINE_TOKEN: "pass://Peal/Claude routine · Axiom alert/CLAUDE_ROUTINE_TOKEN",
    // PostHog EU: a personal API key scoped to the stage's PostHog project
    // (project:write, dashboard:write, insight:write, cohort:write,
    // warehouse_view:write), read by PostHog's Alchemy provider.
    POSTHOG_API_KEY: "pass://Peal/PostHog · production/POSTHOG_API_KEY",
  },
};

const of = (
  byStage: Readonly<Record<string, Readonly<Record<string, string>>>>,
  stage: string,
): Readonly<Record<string, string>> => byStage[stage] ?? {};

/** The stage's plain settings as a source of `Config`. */
export const PlainSettings = ConfigProvider.layerAdd(
  Effect.gen(function* () {
    const stage = yield* Stage;
    return ConfigProvider.fromEnv({ env: { ...of(plain, stage) } });
  }),
  { asPrimary: true },
);

/**
 * The stage's secrets, which Alchemy's Proton Pass provider resolves
 * through `pass-cli` (signed in with `pass-cli login`) into the stack's
 * config and nowhere else (AGENTS.md).
 */
export const ProtonPassSecrets = ProtonPass.SecretReferences(({ stage }) => ({
  references: of(references, stage),
}));

/**
 * What the stack's program reads of them. Each is optional: without Slack's
 * webhook the deploy makes no Slack notifier, without the Telegram bot and
 * its chat no Telegram notifier, and without the routine's id and token no
 * routine notifier.
 */
export const readTelemetrySecrets = Config.all({
  SLACK_ALERTS_WEBHOOK_URL: Config.option(Config.Redacted("SLACK_ALERTS_WEBHOOK_URL")),
  TELEGRAM_BOT_TOKEN: Config.option(Config.Redacted("TELEGRAM_BOT_TOKEN")),
  TELEGRAM_CHAT_ID: Config.option(Config.Redacted("TELEGRAM_CHAT_ID")),
  CLAUDE_ROUTINE_ID: Config.option(Config.String("CLAUDE_ROUTINE_ID")),
  CLAUDE_ROUTINE_TOKEN: Config.option(Config.Redacted("CLAUDE_ROUTINE_TOKEN")),
}).pipe(Effect.orDie);
