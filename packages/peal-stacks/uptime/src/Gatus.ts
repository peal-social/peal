import type { AlertingSetting, Check, UptimeSettings, WatchedEnvironment } from "./Settings.ts";

/**
 * Gatus's two configurations, the monitor's and the status page's, as
 * JSON, which Gatus reads
 * as the YAML it is. They hold no secret: Gatus replaces each `${NAME}`
 * with its container's environment, which the stack fills at deploy.
 */

type Json =
  | string
  | number
  | boolean
  | null
  | ReadonlyArray<Json>
  | { readonly [key: string]: Json };

/** A secret Gatus reads from its environment. */
const fromEnvironment = (name: string) => `\${${name}}`;

const secretOf = (environment: WatchedEnvironment, name: string) =>
  `${environment.name.toUpperCase()}_${name}`;

/** The secret settings an environment's checks read, by name. */
export const accessSecretsOf = (environment: WatchedEnvironment) =>
  environment.access
    ? {
        id: secretOf(environment, "ACCESS_CLIENT_ID"),
        secret: secretOf(environment, "ACCESS_CLIENT_SECRET"),
      }
    : undefined;

export const heartbeatSecretOf = (environment: WatchedEnvironment) =>
  secretOf(environment, "HEARTBEAT_TOKEN");

/**
 * Where alerts go, from the alerting settings that hold a value: Telegram
 * when its pair is set, with an environment's own chat when its pair is;
 * Slack beside it for each group whose webhook is set. With nothing set,
 * no check alerts.
 */
export interface Alerting {
  readonly telegram: boolean;
  /** The environments with a Telegram chat of their own. */
  readonly ownChats: ReadonlyArray<string>;
  /** Each group's Slack webhook setting, for the groups that have one. */
  readonly slack: Readonly<Record<string, AlertingSetting>>;
}

export const alertingOf = (
  settings: UptimeSettings,
  set: ReadonlySet<AlertingSetting>,
): Alerting => {
  const telegram = set.has("TELEGRAM_BOT_TOKEN") && set.has("TELEGRAM_CHAT_ID");
  const ownChats = telegram
    ? settings.environments
        .map((environment) => environment.name)
        .filter(
          (name) =>
            set.has(`${name.toUpperCase()}_TELEGRAM_BOT_TOKEN` as AlertingSetting) &&
            set.has(`${name.toUpperCase()}_TELEGRAM_CHAT_ID` as AlertingSetting),
        )
    : [];
  const slack: Record<string, AlertingSetting> = {};
  for (const group of [...settings.environments.map((environment) => environment.name), "uptime"]) {
    const own = `SLACK_${group.toUpperCase()}_ALERTS_WEBHOOK_URL` as AlertingSetting;
    if (set.has(own)) slack[group] = own;
    else if (set.has("SLACK_ALERTS_WEBHOOK_URL")) slack[group] = "SLACK_ALERTS_WEBHOOK_URL";
  }
  return { telegram, ownChats, slack };
};

const alertTypesOf = (alerting: Alerting, group: string): ReadonlyArray<string> => [
  ...(alerting.telegram ? ["telegram"] : []),
  ...(alerting.slack[group] === undefined ? [] : ["slack"]),
];

const alertsOf = (
  alerting: Alerting,
  group: string,
  extra: Readonly<Record<string, Json>>,
): ReadonlyArray<Json> => alertTypesOf(alerting, group).map((type) => ({ type, ...extra }));

const conditionsOf = (check: Check): ReadonlyArray<string> => [
  `[STATUS] == ${check.status}`,
  ...(check.bodyCode === undefined ? [] : [`[BODY].code == ${check.bodyCode}`]),
  `[RESPONSE_TIME] < ${check.maxMs}`,
];

const alertingSection = (settings: UptimeSettings, alerting: Alerting): Json => {
  const defaultAlert = {
    "failure-threshold": settings.failureThreshold,
    "success-threshold": settings.successThreshold,
    "send-on-resolved": true,
  };
  const section: Record<string, Json> = {};
  if (alerting.telegram) {
    section["telegram"] = {
      token: fromEnvironment("TELEGRAM_BOT_TOKEN"),
      id: fromEnvironment("TELEGRAM_CHAT_ID"),
      "default-alert": defaultAlert,
      ...(alerting.ownChats.length === 0
        ? {}
        : {
            overrides: alerting.ownChats.map((group) => ({
              group,
              token: fromEnvironment(`${group.toUpperCase()}_TELEGRAM_BOT_TOKEN`),
              id: fromEnvironment(`${group.toUpperCase()}_TELEGRAM_CHAT_ID`),
            })),
          }),
    };
  }
  const webhooks = Object.entries(alerting.slack);
  const first = webhooks[0];
  if (first !== undefined) {
    const fallback = webhooks.some(([, name]) => name === "SLACK_ALERTS_WEBHOOK_URL")
      ? "SLACK_ALERTS_WEBHOOK_URL"
      : first[1];
    const overrides = webhooks.filter(([, name]) => name !== fallback);
    section["slack"] = {
      "webhook-url": fromEnvironment(fallback),
      "default-alert": defaultAlert,
      ...(overrides.length === 0
        ? {}
        : {
            overrides: overrides.map(([group, name]) => ({
              group,
              "webhook-url": fromEnvironment(name),
            })),
          }),
    };
  }
  return section;
};

const certificateCheck = (
  settings: UptimeSettings,
  alerting: Alerting,
  group: string,
  host: string,
  why: string,
): Json => ({
  name: `certificate of ${host}`,
  group,
  url: `https://${host}/`,
  interval: "1h",
  client: { "ignore-redirect": true },
  conditions: ["[CONNECTED] == true", `[CERTIFICATE_EXPIRATION] > ${settings.certificateHours}h`],
  alerts: alertsOf(alerting, group, {
    "failure-threshold": settings.certificateFailureThreshold,
    "success-threshold": 1,
    description: why,
  }),
});

/** The private monitor's configuration: every environment's checks, certificates, DNS and heartbeats, with alerts. */
export const monitorConfig = (settings: UptimeSettings, alerting: Alerting): string => {
  const endpoints: Array<Json> = [];
  for (const environment of settings.environments) {
    const access = accessSecretsOf(environment);
    for (const check of settings.checks) {
      const url = `https://${environment.hostnames[check.host]}${check.path}`;
      endpoints.push({
        name: check.name,
        group: environment.name,
        url,
        interval: settings.checkInterval,
        client: { "ignore-redirect": true },
        ...(access === undefined
          ? {}
          : {
              headers: {
                "CF-Access-Client-Id": fromEnvironment(access.id),
                "CF-Access-Client-Secret": fromEnvironment(access.secret),
              },
            }),
        conditions: conditionsOf(check),
        alerts: alertsOf(alerting, environment.name, { description: url }),
      });
    }
    for (const host of new Set(Object.values(environment.hostnames))) {
      endpoints.push(
        certificateCheck(
          settings,
          alerting,
          environment.name,
          host,
          `The certificate of ${host} expires within ${settings.certificateHours} hours, or cannot be read.`,
        ),
      );
      endpoints.push({
        name: `dns of ${host}`,
        group: environment.name,
        url: settings.dnsResolver,
        interval: settings.dnsInterval,
        dns: { "query-name": host, "query-type": "A" },
        conditions: ["[DNS_RCODE] == NOERROR", "[BODY] == pat(*.*.*.*)"],
        alerts: alertsOf(alerting, environment.name, {
          "failure-threshold": settings.dnsFailureThreshold,
          description: `${host} does not resolve through ${settings.dnsResolver}.`,
        }),
      });
    }
  }
  for (const host of [settings.hostname, settings.statusHostname]) {
    endpoints.push(
      certificateCheck(
        settings,
        alerting,
        "uptime",
        host,
        `The certificate of ${host}, which Caddy renews on this server, expires within ${settings.certificateHours} hours, or cannot be read.`,
      ),
    );
  }
  const externalEndpoints = settings.environments
    .filter((environment) => environment.heartbeat)
    .map((environment): Json => ({
      name: "alerting heartbeat",
      group: environment.name,
      token: fromEnvironment(heartbeatSecretOf(environment)),
      heartbeat: { interval: settings.heartbeatInterval },
      alerts: alertsOf(alerting, environment.name, {
        "failure-threshold": 1,
        "success-threshold": 1,
        description: `${environment.name}'s alerting has sent no heartbeat for ${settings.heartbeatInterval}: its own alerts may not reach anyone. Check that it runs and reaches ${settings.hostname}.`,
      }),
    }));
  const config: Json = {
    storage: { type: "sqlite", path: "/data/data.db" },
    web: { port: 8080 },
    ui: {
      title: "Peal status",
      description: "Whether Peal's public endpoints answer, checked from outside every minute",
      header: "Peal status",
      link: "https://peal.social",
      "dashboard-heading": "Peal status",
      "dashboard-subheading": "Peal's public endpoints, checked from outside",
      "default-sort-by": "group",
    },
    alerting: alertingSection(settings, alerting),
    endpoints,
    "external-endpoints": externalEndpoints,
  };
  return `${JSON.stringify(config, null, 2)}\n`;
};

/**
 * The public status page's configuration: the public environments'
 * customer-facing checks alone, no alert, no secret, and no URL, condition
 * or error shown.
 */
export const statusConfig = (settings: UptimeSettings, css: string): string => {
  const shown = settings.environments.filter((environment) => environment.public);
  const first = shown[0];
  const config: Json = {
    storage: { type: "sqlite", path: "/data/data.db" },
    web: { port: 8080 },
    ui: {
      title: "Peal status",
      description: "Whether Peal answers, checked from outside every minute",
      header: "Peal status",
      logo: "/peal/mark.svg",
      link: first === undefined ? "https://peal.social/" : `https://${first.hostnames.site}/`,
      favicon: {
        default: "/peal/mark.svg",
        size16x16: "/peal/apple-touch-icon.png",
        size32x32: "/peal/apple-touch-icon.png",
      },
      ...(first === undefined
        ? {}
        : {
            buttons: [
              { name: "Docs", link: `https://${first.hostnames.docs}/` },
              { name: "Open Peal", link: `https://${first.hostnames.app}/` },
            ],
          }),
      "dashboard-heading": "Is Peal up?",
      "dashboard-subheading":
        "The website, the docs, the web app, the API and short links, checked from outside every minute",
      "default-sort-by": "name",
      "dark-mode": false,
      "custom-css": css,
    },
    endpoints: shown.flatMap((environment) =>
      settings.checks.map((check): Json => ({
        name: check.title,
        group: `Peal ${environment.name}`,
        url: `https://${environment.hostnames[check.host]}${check.path}`,
        interval: settings.checkInterval,
        client: { "ignore-redirect": true },
        conditions: conditionsOf(check),
        ui: {
          "hide-conditions": true,
          "hide-errors": true,
          "hide-hostname": true,
          "hide-port": true,
          "hide-url": true,
        },
      })),
    ),
  };
  // Gatus reads `$` as the start of a variable: the page's text has none to
  // keep, and `$$` is a single `$` to it.
  return `${JSON.stringify(config, null, 2).replaceAll("$", "$$$$")}\n`;
};
