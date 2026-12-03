import { assert, describe, it } from "@effect/vitest";
import { caddyfile } from "../src/Caddyfile.ts";
import { alertingOf, monitorConfig, statusConfig } from "../src/Gatus.ts";
import { type AlertingSetting, uptimeSettings } from "../src/Settings.ts";

type Endpoint = {
  readonly name: string;
  readonly group: string;
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly conditions: ReadonlyArray<string>;
  readonly alerts?: ReadonlyArray<{ readonly type: string }>;
  readonly ui?: Readonly<Record<string, boolean>>;
};

const parse = (text: string) =>
  JSON.parse(text) as {
    readonly alerting?: Readonly<Record<string, unknown>>;
    readonly endpoints: ReadonlyArray<Endpoint>;
    readonly "external-endpoints"?: ReadonlyArray<{
      readonly group: string;
      readonly token: string;
    }>;
  };

const off = alertingOf(uptimeSettings, new Set());
const on = alertingOf(
  uptimeSettings,
  new Set<AlertingSetting>([
    "TELEGRAM_BOT_TOKEN",
    "TELEGRAM_CHAT_ID",
    "SANDBOX_TELEGRAM_BOT_TOKEN",
    "SANDBOX_TELEGRAM_CHAT_ID",
  ]),
);

describe("the monitor's configuration", () => {
  it("checks each environment's five endpoints, certificates and DNS", () => {
    const { endpoints } = parse(monitorConfig(uptimeSettings, off));
    const api = endpoints.find(
      (endpoint) => endpoint.group === "production" && endpoint.name === "api",
    );
    assert.strictEqual(api?.url, "https://app.peal.social/api/ready");
    assert.deepStrictEqual(api?.conditions, ["[STATUS] == 204", "[RESPONSE_TIME] < 1000"]);
    const links = endpoints.find(
      (endpoint) => endpoint.group === "production" && endpoint.name === "short links",
    );
    assert.include(links?.conditions ?? [], "[BODY].code == not_found");
    assert.isDefined(endpoints.find((endpoint) => endpoint.name === "certificate of peal.link"));
    assert.isDefined(endpoints.find((endpoint) => endpoint.name === "dns of sandbox.peal.social"));
    assert.isDefined(
      endpoints.find((endpoint) => endpoint.name === "certificate of status.peal.social"),
    );
  });

  it("gives the sandbox's checks its Access token, from the environment, and production's none", () => {
    const { endpoints } = parse(monitorConfig(uptimeSettings, off));
    const sandbox = endpoints.find(
      (endpoint) => endpoint.group === "sandbox" && endpoint.name === "site",
    );
    assert.deepStrictEqual(sandbox?.headers, {
      "CF-Access-Client-Id": "${SANDBOX_ACCESS_CLIENT_ID}",
      "CF-Access-Client-Secret": "${SANDBOX_ACCESS_CLIENT_SECRET}",
    });
    const production = endpoints.find(
      (endpoint) => endpoint.group === "production" && endpoint.name === "site",
    );
    assert.isUndefined(production?.headers);
  });

  it("takes no heartbeat: production's Grafana is gone, and Axiom's dead man's switch watches its records", () => {
    const external = parse(monitorConfig(uptimeSettings, off))["external-endpoints"];
    assert.deepStrictEqual(external ?? [], []);
    assert.isTrue(uptimeSettings.environments.every((environment) => !environment.heartbeat));
  });

  it("takes an environment's heartbeat with its token, where one sends it", () => {
    const environments = uptimeSettings.environments.map((environment) => ({
      ...environment,
      heartbeat: environment.name === "production",
    }));
    const external = parse(monitorConfig({ ...uptimeSettings, environments }, off))[
      "external-endpoints"
    ];
    assert.deepStrictEqual(
      external?.map(({ group, token }) => ({ group, token })),
      [{ group: "production", token: "${PRODUCTION_HEARTBEAT_TOKEN}" }],
    );
  });

  it("alerts no one while Telegram's pair is not set", () => {
    const config = parse(monitorConfig(uptimeSettings, off));
    assert.deepStrictEqual(config.alerting, {});
    assert.isTrue(config.endpoints.every((endpoint) => (endpoint.alerts ?? []).length === 0));
  });

  it("alerts on Telegram once set, the sandbox in its own chat", () => {
    const config = parse(monitorConfig(uptimeSettings, on));
    const telegram = config.alerting?.["telegram"] as {
      readonly overrides: ReadonlyArray<{ readonly group: string }>;
    };
    assert.deepStrictEqual(
      telegram.overrides.map((override) => override.group),
      ["sandbox"],
    );
    assert.isTrue(config.endpoints.every((endpoint) => endpoint.alerts?.[0]?.type === "telegram"));
  });

  it("sends Slack the alerts of the groups whose webhook is set", () => {
    const alerting = alertingOf(
      uptimeSettings,
      new Set<AlertingSetting>(["SLACK_ALERTS_WEBHOOK_URL"]),
    );
    assert.deepStrictEqual(alerting.slack, {
      production: "SLACK_ALERTS_WEBHOOK_URL",
      sandbox: "SLACK_ALERTS_WEBHOOK_URL",
      uptime: "SLACK_ALERTS_WEBHOOK_URL",
    });
    assert.isFalse(alerting.telegram);
  });
});

describe("the status page's configuration", () => {
  it("shows production's five checks alone, with no URL, error or secret", () => {
    const text = statusConfig(uptimeSettings, "body { color: black; }");
    const { endpoints, alerting } = parse(text);
    assert.deepStrictEqual(
      endpoints.map((endpoint) => endpoint.name),
      ["Website", "Docs", "Web app", "API", "Short links"],
    );
    assert.isTrue(
      endpoints.every(
        (endpoint) => endpoint.group === "Peal production" && endpoint.ui?.["hide-url"] === true,
      ),
    );
    assert.isUndefined(alerting);
    assert.notInclude(text, "${");
  });
});

describe("Caddy's configuration", () => {
  it("serves the heartbeats on the monitor's name and the page on its own, with certificates by TLS-ALPN", () => {
    const text = caddyfile(uptimeSettings);
    assert.include(text, "uptime.peal.social {");
    assert.include(text, "status.peal.social {");
    assert.include(text, "protocols tls1.3");
    assert.include(text, "disable_http_challenge");
    assert.include(text, "header_regexp origin Origin ^https://(peal\\.social)$");
    assert.notInclude(text, "sandbox");
  });
});
