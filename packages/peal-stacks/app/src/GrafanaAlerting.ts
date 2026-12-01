import { rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import { copyShared, sharedFolder } from "peal-server/Docker/SharedFiles";
import { configFolder } from "./ConfigImage.ts";

/** The App stack's alert rules (`peal-server/grafana/alerting/rules.yaml`). */
const rules = fileURLToPath(new URL("../../../peal-server/grafana/alerting/rules.yaml", import.meta.url));

/** The contact points and the heartbeat, shared with the compose stack (`peal-docker/config/production/grafana/alerting`). */
const shared = join(configFolder, "production", "grafana", "alerting");

/** The settings alerting reads at deploy, each a secret from the operator's environment, each optional. */
export const alertingSettings = [
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_CHAT_ID",
  "SLACK_ALERTS_WEBHOOK_URL",
  "PEAL_HEARTBEAT_URL",
  "PEAL_HEARTBEAT_TOKEN",
] as const;

type AlertingSetting = (typeof alertingSettings)[number];

/** Which contact points file a stage's settings turn on: Telegram's pair, with Slack beside it, or none. */
export const contactPointsOf = (set: ReadonlySet<AlertingSetting>): "telegram-slack" | "telegram" | "none" => {
  const telegram = set.has("TELEGRAM_BOT_TOKEN") && set.has("TELEGRAM_CHAT_ID");
  if (!telegram) return "none";
  return set.has("SLACK_ALERTS_WEBHOOK_URL") ? "telegram-slack" : "telegram";
};

/**
 * Grafana's alerting for a stage: the rules on every stage, and where
 * alerts go as the operator's environment says, read at deploy:
 *
 * - `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`: every alert to that chat,
 *   and to Slack too with `SLACK_ALERTS_WEBHOOK_URL`; without the pair,
 *   alerts show in Grafana and reach no one;
 * - `PEAL_HEARTBEAT_URL` and `PEAL_HEARTBEAT_TOKEN`: the heartbeat to the
 *   uptime monitor (the Uptime stack's `heartbeatUrl`, its group the
 *   stage's, with `?success=true`, and its token for the stage), which
 *   alerts when Grafana's own alerting stops.
 *
 * Only where Grafana provisions its data sources from a file (a server's
 * stage): elsewhere the folder stays empty. It writes the stage's
 * provisioning folder, the Grafana image's
 * `alerting` build context, and gives the environment Grafana reads those
 * files' `$NAME`s from. The values never leave the service's environment.
 */
export const GrafanaAlerting = (stage: string, environmentName: string, provisioned: boolean) =>
  Effect.gen(function* () {
    const folder = fileURLToPath(new URL(`../.alchemy/grafana/${stage}/alerting`, import.meta.url));
    rmSync(folder, { recursive: true, force: true });
    sharedFolder(folder);
    if (!provisioned) {
      return { folder, environment: {}, contactPoints: "none" as const, heartbeat: false };
    }
    const given: Partial<Record<AlertingSetting, Redacted.Redacted<string>>> = {};
    for (const name of alertingSettings) {
      const value = yield* Config.option(Config.Redacted(name)).pipe(Effect.orDie);
      if (Option.isSome(value)) given[name] = value.value;
    }
    const set = new Set(Object.keys(given) as Array<AlertingSetting>);
    const contactPoints = contactPointsOf(set);
    const heartbeat = set.has("PEAL_HEARTBEAT_URL") && set.has("PEAL_HEARTBEAT_TOKEN");
    copyShared(rules, join(folder, "rules.yaml"));
    copyShared(join(shared, `${contactPoints}.yaml`), join(folder, "contact-points.yaml"));
    if (heartbeat) copyShared(join(shared, "heartbeat.yaml"), join(folder, "heartbeat.yaml"));
    const environment: Record<string, string | Redacted.Redacted<string>> = { PEAL_GRAFANA_ENVIRONMENT: environmentName };
    for (const name of contactPoints === "none" ? [] : (["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"] as const)) {
      const value = given[name];
      if (value !== undefined) environment[name] = value;
    }
    if (contactPoints === "telegram-slack" && given.SLACK_ALERTS_WEBHOOK_URL !== undefined) {
      environment["SLACK_ALERTS_WEBHOOK_URL"] = given.SLACK_ALERTS_WEBHOOK_URL;
    }
    if (heartbeat && given.PEAL_HEARTBEAT_URL !== undefined && given.PEAL_HEARTBEAT_TOKEN !== undefined) {
      environment["PEAL_HEARTBEAT_URL"] = given.PEAL_HEARTBEAT_URL;
      environment["PEAL_HEARTBEAT_TOKEN"] = given.PEAL_HEARTBEAT_TOKEN;
    }
    return { folder, environment, contactPoints, heartbeat };
  });
