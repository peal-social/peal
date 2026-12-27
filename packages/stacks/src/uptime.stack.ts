import { tmpdir } from "node:os";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Docker from "@alchemy.run/docker";
import { DockerEnvironment } from "@alchemy.run/docker/Docker";
import * as Alchemy from "alchemy";
import { adopt } from "alchemy/AdoptPolicy";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import { Stage } from "alchemy/Stage";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import type * as Redacted from "effect/Redacted";
import {
  pealCloudState,
  resolveDockerSshEndpointFor,
  resolveTelegramAlertPair,
} from "./eu-config.ts";

/** Alchemy stack name of {@link UptimeStack}. */
export const UPTIME_STACK_NAME = "PealUptime";

// Verified multi-arch pinned base image digests (matching V1 uptime stack).
export const GATUS_BASE_IMAGE =
  "twinproduction/gatus:v5.38.0@sha256:085ed63da963728965d00a3c78aa6167e3bf135218485b893201758e079e8415";
export const CADDY_BASE_IMAGE =
  "caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0";

const UPTIME_MONITOR_HOST = "uptime.peal.social";
const UPTIME_STATUS_HOST = "status.peal.social";
const UPTIME_DNS_RESOLVER = "1.1.1.1";
const UPTIME_CHECK_INTERVAL = "1m";
const UPTIME_DNS_INTERVAL = "5m";
const UPTIME_CERT_HOURS = 336;
const UPTIME_DASHBOARD_PORT = 18080;
const BRAND_ROOT = "/srv/peal-brand";

export const SITE_FAVICON_PATH = decodeURIComponent(
  new URL("../../site/public/favicon.svg", import.meta.url).pathname,
);

/** Encodes Peal's SVG brand mark as a self-contained `data:image/svg+xml;base64,...` URI. */
export const encodeLogoDataUri = (svg: string): string =>
  `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;

const CONTAINER_HARDENING = {
  capDrop: ["ALL"],
  logDriver: "local",
  logOptions: { "max-file": "3", "max-size": "10m" },
  memory: "128m",
  noNewPrivileges: true,
  readOnlyRootFilesystem: true,
  restart: "unless-stopped" as const,
  start: true,
  tmpfs: [{ path: "/tmp", size: "16m" }],
};

const STEADY_BUILD_ENV = { BUILDX_NO_DEFAULT_ATTESTATIONS: "1" } as const;

type Json =
  | string
  | number
  | boolean
  | null
  | ReadonlyArray<Json>
  | { readonly [key: string]: Json };

export interface UptimeHttpCheck {
  readonly conditions: ReadonlyArray<string>;
  readonly group: "production" | "staging";
  readonly name: string;
  readonly url: string;
}

export const PRODUCTION_HTTP_CHECKS: ReadonlyArray<UptimeHttpCheck> = [
  {
    conditions: ["[STATUS] == 200", "[RESPONSE_TIME] < 2000"],
    group: "production",
    name: "Website",
    url: "https://peal.social/",
  },
  {
    conditions: ["[STATUS] == 200", "[RESPONSE_TIME] < 2000"],
    group: "production",
    name: "Web App",
    url: "https://app.peal.social/login",
  },
  {
    conditions: ["[STATUS] == 200", "[BODY].ok == true", "[RESPONSE_TIME] < 1000"],
    group: "production",
    name: "API",
    url: "https://api.peal.social/readyz",
  },
];

export const PRODUCTION_DNS_HOSTS: ReadonlyArray<string> = [
  "peal.social",
  "app.peal.social",
  "api.peal.social",
];

export const STAGING_HTTP_CHECKS: ReadonlyArray<UptimeHttpCheck> = [
  {
    conditions: ["[STATUS] == 200", "[RESPONSE_TIME] < 2000"],
    group: "staging",
    name: "Staging Website",
    url: "https://staging.peal.social/",
  },
  {
    conditions: ["[STATUS] == 200", "[RESPONSE_TIME] < 2000"],
    group: "staging",
    name: "Staging Web App",
    url: "https://staging-app.peal.social/login",
  },
  {
    conditions: ["[STATUS] == 200", "[BODY].ok == true", "[RESPONSE_TIME] < 1000"],
    group: "staging",
    name: "Staging API",
    url: "https://staging-api.peal.social/readyz",
  },
];

export const UPTIME_STATUS_BUTTONS = [
  { link: "https://peal.social/", name: "Peal" },
  { link: "https://peal.social/docs/", name: "Docs" },
  { link: "https://app.peal.social/", name: "App" },
] as const;

/**
 * Obsidian architectural theme layered over Gatus v5.38.0 (`app.css`), mirroring
 * `packages/site/src/styles/site.css` tokens, 1180px rail, hairline `#1c1c1c` borders,
 * zero-radius grid cells, pill controls, Geist/Inter + JetBrains Mono typography,
 * WCAG AA+ contrast, and clean 390px mobile layout. Zero external asset URLs.
 */
export const UPTIME_STATUS_CSS = `/* Peal Status — Obsidian Architectural System (mirrors packages/site/src/styles/site.css) */

html:root,
html:root.dark {
  color-scheme: dark;
  --background: 0 0% 0%; /* #000000 */
  --foreground: 0 0% 100%; /* #ffffff */
  --card: 240 11% 3.5%; /* #08080a */
  --card-foreground: 0 0% 100%;
  --popover: 240 11% 3.5%; /* #08080a */
  --popover-foreground: 0 0% 100%;
  --primary: 0 0% 100%;
  --primary-foreground: 0 0% 0%;
  --secondary: 240 4.8% 8.2%; /* #141416 */
  --secondary-foreground: 0 0% 94.1%; /* #f0f0f0 */
  --muted: 0 0% 5.1%; /* #0d0d0d */
  --muted-foreground: 240 5% 64.9%; /* #a1a1aa */
  --accent: 0 0% 11%; /* #1c1c1c */
  --accent-foreground: 0 0% 100%;
  --destructive: 0 74% 42%; /* #b91c1c */
  --destructive-foreground: 0 0% 100%;
  --border: 0 0% 11%; /* #1c1c1c */
  --input: 0 0% 12.2%; /* #1f1f1f */
  --ring: 229.9 86.2% 68.4%; /* #6c83f3 */
  --radius: 0px;

  --peal-canvas: #000000;
  --peal-sidebar: #060608;
  --peal-card: #08080a;
  --peal-subtle: #0d0d0d;
  --peal-pill: #1f1f1f;
  --peal-border: #1c1c1c;
  --peal-border-hover: #2e2e2e;
  --peal-foreground: #ffffff;
  --peal-foreground-soft: #f0f0f0;
  --peal-muted: #a1a1aa;
  --peal-blue: #6c83f3;
  --peal-blue-bg: rgb(65 94 238 / 0.2);
  --peal-blue-border: rgb(108 131 243 / 0.32);
  --peal-blue-text: #c3cffc;
  --peal-up-bar: #10b981;
  --peal-up-bg: rgb(16 185 129 / 0.15);
  --peal-up-border: rgb(16 185 129 / 0.3);
  --peal-up-text: #6ee7b7;
  --peal-up-solid: #047857;
  --peal-down-bar: #ef4444;
  --peal-down-bg: rgb(239 68 68 / 0.15);
  --peal-down-border: rgb(239 68 68 / 0.3);
  --peal-down-text: #fca5a5;
  --peal-down-solid: #b91c1c;
  --peal-warn-bar: #ffca00;
  --peal-warn-bg: rgb(255 202 0 / 0.14);
  --peal-warn-border: rgb(255 202 0 / 0.3);
  --peal-warn-text: #ffe066;
  --peal-grid-svg: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='71' height='71' viewBox='0 0 71 71'%3E%3Cpath d='M0.5 0V71M0 0.5H71' stroke='%231c1c1c' stroke-width='1' stroke-dasharray='4 4' fill='none'/%3E%3C/svg%3E");
}

html:root,
html:root body {
  overflow-x: clip;
  background-color: var(--peal-canvas);
  color: var(--peal-foreground);
}

html:root body {
  font-family: "Geist", "Inter", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  font-size: 14px;
  letter-spacing: -0.02em;
  line-height: 1.5;
  min-height: 100vh;
  background-image:
    radial-gradient(60% 240px at 50% 0%, rgb(65 94 238 / 0.12), rgb(146 120 245 / 0.05) 55%, transparent 100%),
    var(--peal-grid-svg);
  background-size: 100% 320px, 71px 71px;
  background-repeat: no-repeat, repeat-x;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

html:root * {
  border-color: var(--peal-border);
}

html:root .font-mono,
html:root .endpoint-content p,
html:root .endpoint-content span,
html:root code {
  font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0;
}

html:root :focus-visible {
  outline: 2px solid var(--peal-blue);
  outline-offset: 2px;
}

html:root ::selection {
  background-color: rgb(65 94 238 / 0.32);
  color: #ffffff;
}

/* Continuous 1180px architectural rail */
html:root #global > div > header > div,
html:root main .container,
html:root footer > div {
  max-width: 1180px;
}

html:root #global > div > header {
  background: rgb(0 0 0 / 0.92);
  border-bottom: 1px solid var(--peal-border);
  backdrop-filter: blur(8px);
}

html:root #global > div > header > div {
  min-height: 64px;
  padding-top: 12px;
  padding-bottom: 12px;
}

html:root #global > div > header .w-12.h-12 {
  width: 28px;
  height: 28px;
  flex-shrink: 0;
}

html:root #global > div > header h1 {
  font-size: 18px;
  font-weight: 500;
  letter-spacing: -0.025em;
  color: var(--peal-foreground);
}

html:root #global > div > header h1 + p {
  display: none;
}

html:root #global > div > header nav a,
html:root #global > div > header .md\\:hidden a {
  border-radius: 9999px;
  font-size: 13px;
  font-weight: 500;
  color: var(--peal-muted);
  padding: 6px 14px;
  border: 1px solid transparent;
  transition: color 180ms cubic-bezier(0.22, 1, 0.36, 1), background-color 180ms cubic-bezier(0.22, 1, 0.36, 1), border-color 180ms cubic-bezier(0.22, 1, 0.36, 1);
}

html:root #global > div > header nav a:hover,
html:root #global > div > header .md\\:hidden a:hover {
  color: var(--peal-foreground);
  background: var(--peal-subtle);
  border-color: var(--peal-border-hover);
}

html:root main {
  overflow-x: clip;
  background: transparent;
}

html:root .dashboard-container {
  background: transparent;
}

@media (min-width: 1180px) {
  html:root .dashboard-container > .container,
  html:root #global > div > header > div,
  html:root footer > div {
    border-left: 1px solid var(--peal-border);
    border-right: 1px solid var(--peal-border);
  }
}

html:root main h1 {
  font-size: 32px;
  line-height: 1.15;
  font-weight: 500;
  letter-spacing: -0.03em;
  color: var(--peal-foreground);
}

html:root .dashboard-container h1 + p,
html:root main .text-muted-foreground {
  color: var(--peal-muted);
}

html:root main .font-bold {
  font-weight: 500;
}

/* Search & filter bar: architectural flat container with hairline borders */
html:root input,
html:root select {
  background-color: var(--peal-card);
  color: var(--peal-foreground);
  border-color: var(--peal-border);
  border-radius: 9999px;
}

html:root input::placeholder {
  color: var(--peal-muted);
}

/* Zero-radius architectural group containers & endpoint cards */
html:root .endpoint-group {
  background: var(--peal-card);
  border: 1px solid var(--peal-border);
  border-radius: 0px;
}

html:root .endpoint-group-header {
  background: var(--peal-sidebar);
  border-bottom: 1px solid var(--peal-border);
  padding: 14px 18px;
}

html:root .endpoint-group-header h2 {
  font-size: 15px;
  font-weight: 500;
  letter-spacing: -0.015em;
  color: var(--peal-foreground);
}

html:root .endpoint-group-header h2::first-letter {
  text-transform: uppercase;
}

html:root .endpoint-group-content {
  background: var(--peal-canvas);
  padding: 16px;
}

html:root .endpoint {
  background: var(--peal-card);
  border: 1px solid var(--peal-border);
  border-radius: 0px;
  box-shadow: none;
  transition: border-color 180ms cubic-bezier(0.22, 1, 0.36, 1), background-color 180ms cubic-bezier(0.22, 1, 0.36, 1);
}

html:root .endpoint:hover {
  box-shadow: none;
  transform: none;
  border-color: var(--peal-border-hover);
  background: var(--peal-subtle);
}

html:root .endpoint .endpoint-header span[role="link"] {
  font-size: 14px;
  font-weight: 500;
  color: var(--peal-foreground);
}

html:root .endpoint .endpoint-header span[role="link"]:hover {
  color: var(--peal-blue);
}

html:root .endpoint .endpoint-header .min-h-\\[1\\.25rem\\] {
  display: none;
}

/* Crisp status history ticks */
html:root .rounded-sm {
  border-radius: 2px;
}

html:root .bg-green-500,
html:root .bg-green-600 {
  background-color: var(--peal-up-bar);
}

html:root .bg-green-500.text-white,
html:root .bg-green-600.text-white,
html:root .bg-green-700,
html:root .hover\\:bg-green-700:hover {
  background-color: var(--peal-up-solid);
  color: #ffffff;
}

html:root .bg-red-500,
html:root .bg-red-600 {
  background-color: var(--peal-down-bar);
}

html:root .bg-red-500.text-white,
html:root .bg-red-600.text-white,
html:root .bg-red-700,
html:root .hover\\:bg-red-700:hover {
  background-color: var(--peal-down-solid);
  color: #ffffff;
}

html:root .bg-yellow-400,
html:root .bg-yellow-500 {
  background-color: var(--peal-warn-bar);
}

html:root .bg-gray-200,
html:root .bg-gray-300,
html:root.dark .bg-gray-700 {
  background-color: var(--peal-border);
}

html:root .bg-green-50,
html:root.dark .bg-green-900\\/20,
html:root.dark .bg-green-900\\/30 {
  background-color: var(--peal-up-bg);
  border-color: var(--peal-up-border);
}

html:root .bg-red-50,
html:root .bg-red-100,
html:root.dark .bg-red-900\\/20,
html:root.dark .bg-red-900\\/30,
html:root.dark .bg-red-950 {
  background-color: var(--peal-down-bg);
  border-color: var(--peal-down-border);
}

html:root .bg-yellow-50,
html:root.dark .bg-yellow-900\\/20 {
  background-color: var(--peal-warn-bg);
  border-color: var(--peal-warn-border);
}

html:root .text-green-500,
html:root .text-green-600,
html:root .text-green-700,
html:root .text-green-800,
html:root.dark .text-green-200,
html:root.dark .text-green-300,
html:root.dark .text-green-400 {
  color: var(--peal-up-text);
}

html:root .text-red-500,
html:root .text-red-600,
html:root .text-red-700,
html:root .text-red-800,
html:root.dark .text-red-200,
html:root.dark .text-red-300,
html:root.dark .text-red-400 {
  color: var(--peal-down-text);
}

html:root .text-yellow-500,
html:root .text-yellow-600,
html:root .text-yellow-700,
html:root.dark .text-yellow-300,
html:root.dark .text-yellow-400 {
  color: var(--peal-warn-text);
}

html:root .text-blue-600,
html:root .text-blue-700,
html:root.dark .text-blue-200,
html:root.dark .text-blue-400 {
  color: var(--peal-blue-text);
}

/* Status pills: rounded-full with peal.social AA+ tint/border/text */
html:root main .border-transparent.rounded-full {
  border-radius: 9999px;
  font-size: 12px;
  font-weight: 500;
  padding: 2px 10px;
  border-width: 1px;
  border-style: solid;
}

html:root main .border-transparent.bg-green-500 {
  background-color: var(--peal-up-bg);
  border-color: var(--peal-up-border);
  color: var(--peal-up-text);
}

html:root main .border-transparent.bg-destructive {
  background-color: var(--peal-down-bg);
  border-color: var(--peal-down-border);
  color: var(--peal-down-text);
}

html:root main .border-transparent.bg-yellow-500 {
  background-color: var(--peal-warn-bg);
  border-color: var(--peal-warn-border);
  color: var(--peal-warn-text);
}

html:root main .border-transparent.bg-secondary {
  background-color: var(--peal-pill);
  border-color: var(--peal-border-hover);
  color: var(--peal-foreground-soft);
}

html:root main .border-transparent > .bg-green-400 {
  background-color: var(--peal-up-bar);
}

html:root main .border-transparent > .bg-red-400 {
  background-color: var(--peal-down-bar);
}

html:root main .border-transparent > .bg-gray-400 {
  background-color: var(--peal-muted);
}

html:root .endpoint-group-header .bg-red-600 {
  background-color: var(--peal-down-bg);
  border: 1px solid var(--peal-down-border);
  color: var(--peal-down-text);
  border-radius: 9999px;
  font-size: 12px;
  font-weight: 500;
}

/* Tooltips & modals */
html:root #tooltip,
html:root .bg-popover {
  background-color: var(--peal-card);
  border: 1px solid var(--peal-border-hover);
  color: var(--peal-foreground);
  border-radius: 0px;
}

/* Lock Obsidian dark mode: hide theme toggle, keep refresh selector */
html:root #settings button[aria-label*="mode"],
html:root #settings .w-px {
  display: none;
}

html:root #settings > div {
  background: rgb(8 8 10 / 0.94);
  border: 1px solid var(--peal-border);
  box-shadow: 0 4px 16px rgb(0 0 0 / 0.6);
  color: var(--peal-muted);
}

html:root #social {
  display: none;
}

html:root footer {
  background: var(--peal-canvas);
  border-top: 1px solid var(--peal-border);
  color: var(--peal-muted);
}

html:root footer .text-sm {
  font-size: 12px;
}

html:root footer a {
  color: var(--peal-muted);
  text-underline-offset: 2px;
}

html:root footer a:hover {
  color: var(--peal-foreground);
}

/* Clean 390px mobile layout */
@media (max-width: 640px) {
  html:root main h1 {
    font-size: 26px;
  }

  html:root #global > div > header > div,
  html:root main .container {
    padding-left: 12px;
    padding-right: 12px;
  }

  html:root .endpoint-group-header {
    padding: 12px 14px;
  }

  html:root .endpoint-group-content {
    padding: 12px;
  }

  html:root #settings {
    left: 12px;
    bottom: 12px;
  }
}

@media (prefers-reduced-motion: reduce) {
  html:root *,
  html:root *::before,
  html:root *::after {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
  }
}
`;

export interface MonitorAlertConfig {
  readonly hasProdTelegram: boolean;
  readonly hasStagingTelegram: boolean;
}

const defaultAlertThresholds = {
  "failure-threshold": 5,
  "send-on-resolved": true,
  "success-threshold": 2,
};

const envPlaceholder = (name: string): string => `\${${name}}`;

const buildAlertingSection = (alerts: MonitorAlertConfig): Json => {
  if (!alerts.hasProdTelegram && !alerts.hasStagingTelegram) {
    return {};
  }

  if (alerts.hasProdTelegram) {
    return {
      telegram: {
        "default-alert": defaultAlertThresholds,
        id: envPlaceholder("AXIOM_TELEGRAM_CHAT_ID"),
        token: envPlaceholder("AXIOM_TELEGRAM_BOT_TOKEN"),
        ...(alerts.hasStagingTelegram
          ? {
              overrides: [
                {
                  group: "staging",
                  id: envPlaceholder("STAGING_AXIOM_TELEGRAM_CHAT_ID"),
                  token: envPlaceholder("STAGING_AXIOM_TELEGRAM_BOT_TOKEN"),
                },
              ],
            }
          : {}),
      },
    };
  }

  return {
    telegram: {
      "default-alert": defaultAlertThresholds,
      id: envPlaceholder("STAGING_AXIOM_TELEGRAM_CHAT_ID"),
      token: envPlaceholder("STAGING_AXIOM_TELEGRAM_BOT_TOKEN"),
    },
  };
};

const alertsForGroup = (
  alerts: MonitorAlertConfig,
  group: "production" | "staging" | "uptime",
  extra: Readonly<Record<string, Json>>,
): ReadonlyArray<Json> => {
  const enabled = group === "staging" ? alerts.hasStagingTelegram : alerts.hasProdTelegram;

  return enabled ? [{ type: "telegram", ...extra }] : [];
};

const buildCertificateCheck = (
  alerts: MonitorAlertConfig,
  {
    description,
    group,
    host,
  }: {
    readonly description: string;
    readonly group: "production" | "uptime";
    readonly host: string;
  },
): Json => ({
  alerts: alertsForGroup(alerts, group, {
    description,
    "failure-threshold": 3,
    "success-threshold": 1,
  }),
  client: { "ignore-redirect": true },
  conditions: ["[CONNECTED] == true", `[CERTIFICATE_EXPIRATION] > ${String(UPTIME_CERT_HOURS)}h`],
  group,
  interval: "1h",
  name: `Certificate ${host}`,
  url: `https://${host}/`,
});

/**
 * Builds Gatus JSON config for the internal monitor (`peal-uptime-monitor`):
 * production HTTP + DNS (`1.1.1.1`) + TLS checks, staging HTTP checks (isolated group),
 * and Telegram alert routing referencing container env vars (zero embedded secrets).
 */
export const buildMonitorConfig = (alerts: MonitorAlertConfig): string => {
  const endpoints: Array<Json> = [];

  for (const check of PRODUCTION_HTTP_CHECKS) {
    endpoints.push({
      alerts: alertsForGroup(alerts, "production", { description: check.url }),
      client: { "ignore-redirect": true },
      conditions: [...check.conditions],
      group: check.group,
      interval: UPTIME_CHECK_INTERVAL,
      name: check.name,
      url: check.url,
    });
  }

  for (const host of PRODUCTION_DNS_HOSTS) {
    endpoints.push({
      alerts: alertsForGroup(alerts, "production", {
        description: `${host} did not resolve through ${UPTIME_DNS_RESOLVER}.`,
        "failure-threshold": 3,
      }),
      conditions: ["[DNS_RCODE] == NOERROR", "[BODY] == pat(*.*.*.*)"],
      dns: { "query-name": host, "query-type": "A" },
      group: "production",
      interval: UPTIME_DNS_INTERVAL,
      name: `DNS ${host}`,
      url: UPTIME_DNS_RESOLVER,
    });
    endpoints.push(
      buildCertificateCheck(alerts, {
        description: `TLS certificate for ${host} expires within ${String(UPTIME_CERT_HOURS)} hours or cannot be read.`,
        group: "production",
        host,
      }),
    );
  }

  for (const host of [UPTIME_MONITOR_HOST, UPTIME_STATUS_HOST]) {
    endpoints.push(
      buildCertificateCheck(alerts, {
        description: `TLS certificate for ${host} (managed by Caddy on peal-sandbox) expires within ${String(UPTIME_CERT_HOURS)} hours or cannot be read.`,
        group: "uptime",
        host,
      }),
    );
  }

  for (const check of STAGING_HTTP_CHECKS) {
    endpoints.push({
      alerts: alertsForGroup(alerts, "staging", { description: check.url }),
      client: { "ignore-redirect": true },
      conditions: [...check.conditions],
      group: check.group,
      interval: UPTIME_CHECK_INTERVAL,
      name: check.name,
      url: check.url,
    });
  }

  const alerting = buildAlertingSection(alerts);
  const config: Json = {
    ...(Predicate.isObject(alerting) && Object.keys(alerting).length > 0 ? { alerting } : {}),
    endpoints,
    storage: { path: "/data/data.db", type: "sqlite" },
    ui: {
      "dark-mode": true,
      "dashboard-heading": "Peal Uptime Monitor",
      "dashboard-subheading": "Internal production and staging checks",
      "default-sort-by": "group",
      description: "Internal Peal monitor covering production, staging, DNS, and TLS certificates",
      header: "Peal Monitor",
      link: "https://peal.social",
      title: "Peal Monitor",
    },
    web: { port: 8080 },
  };

  return `${JSON.stringify(config, null, 2)}\n`;
};

/**
 * Builds Gatus JSON config for the public status page (`status.peal.social`):
 * customer-facing production checks only, zero staging endpoints, zero secrets, zero alerts,
 * Obsidian dark-mode styling matching `peal.social`, and inline SVG logo data URI.
 */
export const buildStatusConfig = (
  customCss: string = UPTIME_STATUS_CSS,
  logoDataUri: string = "/peal/mark.svg",
): string => {
  const config: Json = {
    endpoints: PRODUCTION_HTTP_CHECKS.map((check): Json => ({
      client: { "ignore-redirect": true },
      conditions: [...check.conditions],
      group: "Production",
      interval: UPTIME_CHECK_INTERVAL,
      name: check.name,
      ui: {
        "hide-conditions": true,
        "hide-errors": true,
        "hide-hostname": true,
        "hide-port": true,
        "hide-url": true,
      },
      url: check.url,
    })),
    storage: { path: "/data/data.db", type: "sqlite" },
    ui: {
      buttons: UPTIME_STATUS_BUTTONS.map((button) => ({ link: button.link, name: button.name })),
      "custom-css": customCss,
      "dark-mode": true,
      "dashboard-heading": "System Status",
      "dashboard-subheading": "Website, web app, and API checked externally every minute",
      "default-sort-by": "name",
      description: "Live operational status for peal.social, app.peal.social, and api.peal.social",
      favicon: {
        default: "/peal/mark.svg",
      },
      header: "Peal Status",
      link: "https://peal.social",
      logo: logoDataUri,
      title: "Peal Status",
    },
    web: { port: 8080 },
  };

  // Gatus interprets `$` as environment variable substitution; escape literal `$` as `$$`.
  return `${JSON.stringify(config, null, 2).replaceAll("$", "$$$$")}\n`;
};

/**
 * Builds the Caddyfile fronting `peal-uptime-status` on TCP port 443 via TLS-ALPN
 * (keeping port 80 closed, serving Peal's SVG mark, and allowing read-only status API
 * CORS from `peal.social` and `staging.peal.social`).
 */
export const buildUptimeCaddyfile =
  (): string => `# Peal V2 Uptime Caddy (packages/stacks/src/uptime.stack.ts)
{
	auto_https disable_redirects
	servers {
		protocols h1 h2
	}
}

(certificate) {
	tls {
		protocols tls1.3
		issuer acme {
			disable_http_challenge
		}
	}
}

${UPTIME_MONITOR_HOST} {
	import certificate
	header -Server

	handle {
		respond 404
	}
}

${UPTIME_STATUS_HOST} {
	import certificate
	header {
		-Server
		Strict-Transport-Security "max-age=63072000; includeSubDomains"
		X-Content-Type-Options "nosniff"
		Referrer-Policy "strict-origin-when-cross-origin"
	}

	@status_read {
		path /api/v1/endpoints/statuses
		header_regexp origin Origin ^https://(peal\\.social|staging\\.peal\\.social)$
	}
	header @status_read {
		Access-Control-Allow-Origin {re.origin.0}
		Vary Origin
	}

	@brand {
		method GET HEAD
		path /peal/* /favicon.ico
	}
	handle @brand {
		rewrite /favicon.ico /peal/mark.svg
		uri strip_prefix /peal
		root * ${BRAND_ROOT}
		header Cache-Control "public, max-age=86400"
		file_server
	}

	@read method GET HEAD
	handle @read {
		reverse_proxy status:8080
	}

	handle {
		header Allow "GET, HEAD"
		respond 405
	}
}
`;

const encoder = new TextEncoder();

const concatBytes = (parts: ReadonlyArray<string | Uint8Array>): Uint8Array => {
  const chunks = parts.map((part) => (Predicate.isString(part) ? encoder.encode(part) : part));
  const merged = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;

  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }

  return merged;
};

const writeBuildContext = Effect.fn("writeUptimeBuildContext")(function* (
  folder: string,
  files: ReadonlyArray<{ readonly content: string | Uint8Array; readonly path: string }>,
  dockerfile: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  for (const file of files) {
    yield* fs.makeDirectory(path.join(folder, file.path, ".."), { recursive: true });
    yield* Predicate.isString(file.content)
      ? fs.writeFileString(path.join(folder, file.path), file.content)
      : fs.writeFile(path.join(folder, file.path), file.content);
  }

  yield* fs.writeFileString(path.join(folder, "Dockerfile"), dockerfile);
}, Effect.orDie);

const buildContentAddressedImage = (
  logicalId: string,
  context: Docker.Context,
  dockerfile: string,
  files: ReadonlyArray<{ readonly content: string | Uint8Array; readonly path: string }>,
) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const payload = concatBytes([
      dockerfile,
      ...files.flatMap((file) => [file.path, "\0", file.content, "\0"]),
    ]);
    const tag = (yield* Effect.flatMap(Digest.Digest, (digest) =>
      digest.digestHex(Digest.sha256, payload),
    ).pipe(Effect.provide(Digest.layerWebCrypto))).slice(0, 16);
    const folder = path.join(tmpdir(), `peal-uptime-${logicalId.toLowerCase()}-${tag}`);

    yield* writeBuildContext(folder, files, dockerfile);

    return yield* Docker.Image(logicalId, {
      build: {
        context: folder,
        dockerfile: path.join(folder, "Dockerfile"),
        options: ["--provenance=false"],
      },
      context,
      name: `peal-uptime-${logicalId.toLowerCase().replace(/image$/u, "")}`,
      tag,
    });
  });

const GATUS_DOCKERFILE = `FROM ${GATUS_BASE_IMAGE}\nCOPY config.yaml /config/config.yaml\n`;
const CADDY_DOCKERFILE = `FROM ${CADDY_BASE_IMAGE}\nCOPY Caddyfile /etc/caddy/Caddyfile\nCOPY brand/ /srv/peal-brand/\n`;

/**
 * Peal V2 Uptime & public status page stack (`status.peal.social` / `uptime.peal.social`)
 * deployed onto the Hetzner `peal-sandbox` Docker SSH host (`UPTIME_DOCKER_SSH_HOST`, falling
 * back to `PEAL_DOCKER_SSH_HOST`; fail-closed in `prod`). Reuses retained V1 volume names
 * (`peal-uptime-monitor`, `peal-uptime-caddy-data`, `peal-uptime-status`) so uptime history
 * and Let's Encrypt TLS certificates survive cutover and deploys.
 */
export const uptimeStackProgram = Effect.gen(function* () {
  const stage = yield* Stage;
  const isProd = stage === "prod";

  const explicitUptimeHost = yield* resolveDockerSshEndpointFor("UPTIME_DOCKER_SSH_HOST", false);
  const dockerSshEndpoint = Option.isSome(explicitUptimeHost)
    ? explicitUptimeHost
    : yield* resolveDockerSshEndpointFor("PEAL_DOCKER_SSH_HOST", isProd);

  const prodTelegram = yield* resolveTelegramAlertPair(
    "AXIOM_TELEGRAM_BOT_TOKEN",
    "AXIOM_TELEGRAM_CHAT_ID",
  );
  const stagingTelegram = yield* resolveTelegramAlertPair(
    "STAGING_AXIOM_TELEGRAM_BOT_TOKEN",
    "STAGING_AXIOM_TELEGRAM_CHAT_ID",
  );

  const alertConfig: MonitorAlertConfig = {
    hasProdTelegram: Option.isSome(prodTelegram),
    hasStagingTelegram: Option.isSome(stagingTelegram),
  };

  const context = yield* Docker.Context("PealUptimeDockerHost", {
    description: Option.isSome(dockerSshEndpoint)
      ? `Peal ${stage} Hetzner sandbox remote Docker host (uptime)`
      : `Peal ${stage} local Docker host (uptime)`,
    ...(Option.isSome(dockerSshEndpoint) ? { docker: dockerSshEndpoint.value } : {}),
    name: "peal-uptime-host",
  });

  const network = yield* Docker.Network("PealUptimeNetwork", {
    context,
    driver: "bridge",
    name: "peal-uptime",
  });

  const fs = yield* FileSystem.FileSystem;
  const faviconSvg = yield* fs.readFileString(SITE_FAVICON_PATH).pipe(Effect.orDie);
  const logoDataUri = encodeLogoDataUri(faviconSvg);

  const monitorImage = yield* buildContentAddressedImage(
    "MonitorImage",
    context,
    GATUS_DOCKERFILE,
    [{ content: buildMonitorConfig(alertConfig), path: "config.yaml" }],
  );
  const statusImage = yield* buildContentAddressedImage("StatusImage", context, GATUS_DOCKERFILE, [
    { content: buildStatusConfig(UPTIME_STATUS_CSS, logoDataUri), path: "config.yaml" },
  ]);
  const caddyImage = yield* buildContentAddressedImage("CaddyImage", context, CADDY_DOCKERFILE, [
    { content: buildUptimeCaddyfile(), path: "Caddyfile" },
    { content: faviconSvg, path: "brand/mark.svg" },
  ]);

  const monitorEnvironment = {
    GATUS_CONFIG_PATH: "/config/config.yaml",
    ...(Option.isSome(prodTelegram)
      ? {
          AXIOM_TELEGRAM_BOT_TOKEN: prodTelegram.value.botToken,
          AXIOM_TELEGRAM_CHAT_ID: prodTelegram.value.chatId,
        }
      : {}),
    ...(Option.isSome(stagingTelegram)
      ? {
          STAGING_AXIOM_TELEGRAM_BOT_TOKEN: stagingTelegram.value.botToken,
          STAGING_AXIOM_TELEGRAM_CHAT_ID: stagingTelegram.value.chatId,
        }
      : {}),
  } satisfies Record<string, string | Redacted.Redacted<string>>;

  const monitorData = yield* Docker.Volume("MonitorData", {
    context,
    name: "peal-uptime-monitor",
  }).pipe(RemovalPolicy.retain(), adopt(true));

  const monitor = yield* Docker.Container("Monitor", {
    ...CONTAINER_HARDENING,
    context,
    environment: monitorEnvironment,
    image: monitorImage.imageRef,
    name: "peal-uptime-monitor",
    networks: [{ aliases: ["monitor"], name: network.name }],
    ports: [{ external: `127.0.0.1:${String(UPTIME_DASHBOARD_PORT)}`, internal: 8080 }],
    volumes: [{ containerPath: "/data", hostPath: monitorData.name }],
  });

  const statusData = yield* Docker.Volume("StatusData", {
    context,
    name: "peal-uptime-status",
  }).pipe(RemovalPolicy.retain());

  const status = yield* Docker.Container("Status", {
    ...CONTAINER_HARDENING,
    context,
    environment: { GATUS_CONFIG_PATH: "/config/config.yaml" },
    image: statusImage.imageRef,
    name: "peal-uptime-status",
    networks: [{ aliases: ["status"], name: network.name }],
    volumes: [{ containerPath: "/data", hostPath: statusData.name }],
  });

  const caddyData = yield* Docker.Volume("CaddyData", {
    context,
    name: "peal-uptime-caddy-data",
  }).pipe(RemovalPolicy.retain(), adopt(true));

  const caddyConfig = yield* Docker.Volume("CaddyConfig", {
    context,
    name: "peal-uptime-caddy-config",
  });

  const caddy = yield* Docker.Container("Caddy", {
    ...CONTAINER_HARDENING,
    capAdd: ["NET_BIND_SERVICE"],
    context,
    healthcheck: {
      cmd: ["CMD", "wget", "-q", "-O", "/dev/null", "http://127.0.0.1:2019/config/"],
      interval: "10 seconds",
      retries: 5,
      startPeriod: "30 seconds",
      timeout: "5 seconds",
    },
    image: caddyImage.imageRef,
    name: "peal-uptime-caddy",
    networks: [{ aliases: ["caddy"], name: network.name }],
    ports: [{ external: 443, internal: 443 }],
    volumes: [
      { containerPath: "/data", hostPath: caddyData.name },
      { containerPath: "/config", hostPath: caddyConfig.name },
    ],
  });

  return {
    caddyContainerId: caddy.id,
    dnsResolver: UPTIME_DNS_RESOLVER,
    monitorContainerId: monitor.id,
    monitorUrl: `https://${UPTIME_MONITOR_HOST}/`,
    prodAlerting: alertConfig.hasProdTelegram ? "telegram" : "off",
    stage,
    stagingAlerting: alertConfig.hasStagingTelegram ? "telegram" : "off",
    statusContainerId: status.id,
    statusUrl: `https://${UPTIME_STATUS_HOST}/`,
  };
});

export const UptimeStack = Alchemy.Stack(
  UPTIME_STACK_NAME,
  {
    providers: Layer.mergeAll(
      Cloudflare.providers(),
      Docker.providers(),
      Layer.succeed(DockerEnvironment, STEADY_BUILD_ENV),
    ),
    state: pealCloudState(),
  },
  uptimeStackProgram,
);

export default UptimeStack;
