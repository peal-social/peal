/**
 * Independent external dead-man's-switch / synthetic canary running on
 * Cloudflare Workers Cron (`*\/5 * * * *`), outside the Hetzner sandbox host.
 *
 * Probes production `/api/ready`, `status.peal.social`, and Gatus's own
 * `/api/v1/endpoints/statuses` API so a sandbox host outage never silences
 * uptime monitoring. Retries once before alerting to suppress transient
 * network blips. Sends only probe names and HTTP status codes to Slack /
 * Telegram (zero response bodies, zero PII).
 */

export interface CanaryTarget {
  readonly id: string;
  readonly url: string;
  readonly expectJsonArray?: boolean;
}

export interface CanaryEnv {
  readonly CANARY_TARGETS_JSON?: string;
  readonly SLACK_WEBHOOK_URL?: string;
  readonly TELEGRAM_BOT_TOKEN?: string;
  readonly TELEGRAM_CHAT_ID?: string;
}

export interface ProbeResult {
  readonly id: string;
  readonly ok: boolean;
  readonly status: number | "network_error";
}

export const defaultCanaryTargets = (
  productionBaseUrl: string,
  statusHostname: string,
): ReadonlyArray<CanaryTarget> => [
  { id: "production-api-ready", url: `${productionBaseUrl.replace(/\/+$/u, "")}/api/ready` },
  { id: "status-page", url: `https://${statusHostname}/` },
  {
    id: "gatus-statuses",
    url: `https://${statusHostname}/api/v1/endpoints/statuses`,
    expectJsonArray: true,
  },
];

export const probeTarget = async (
  target: CanaryTarget,
  fetchFn: typeof fetch = fetch,
): Promise<ProbeResult> => {
  try {
    const response = await fetchFn(target.url, {
      headers: { "user-agent": "peal-uptime-canary/1.0" },
      redirect: "follow",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      return { id: target.id, ok: false, status: response.status };
    }
    if (target.expectJsonArray === true) {
      const data: unknown = await response.json().catch(() => null);
      if (!Array.isArray(data) || data.length === 0) {
        return { id: target.id, ok: false, status: response.status };
      }
    }
    return { id: target.id, ok: true, status: response.status };
  } catch {
    return { id: target.id, ok: false, status: "network_error" };
  }
};

export const runCanary = async (
  env: CanaryEnv,
  options: { readonly fetchFn?: typeof fetch; readonly retryDelayMs?: number } = {},
): Promise<ReadonlyArray<ProbeResult>> => {
  const fetchFn = options.fetchFn ?? fetch;
  const retryDelayMs = options.retryDelayMs ?? 5000;
  let targets: ReadonlyArray<CanaryTarget> = [];
  if (typeof env.CANARY_TARGETS_JSON === "string" && env.CANARY_TARGETS_JSON.trim() !== "") {
    try {
      const parsed: unknown = JSON.parse(env.CANARY_TARGETS_JSON);
      if (Array.isArray(parsed)) targets = parsed as ReadonlyArray<CanaryTarget>;
    } catch {
      targets = [];
    }
  }
  if (targets.length === 0) {
    targets = defaultCanaryTargets("https://app.peal.social", "status.peal.social");
  }

  const results: Array<ProbeResult> = [];
  for (const target of targets) {
    let verdict = await probeTarget(target, fetchFn);
    if (!verdict.ok) {
      if (retryDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
      }
      verdict = await probeTarget(target, fetchFn);
    }
    results.push(verdict);
  }

  const failed = results.filter((entry) => !entry.ok);
  if (failed.length > 0) {
    const summary = failed.map((entry) => `${entry.id} (${entry.status})`).join(", ");
    const message = `Peal external canary ALERT: failed probes: ${summary}.`;
    const deliveries: Array<Promise<unknown>> = [];
    if (typeof env.SLACK_WEBHOOK_URL === "string" && env.SLACK_WEBHOOK_URL.trim() !== "") {
      deliveries.push(
        fetchFn(env.SLACK_WEBHOOK_URL, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text: message }),
        }).catch(() => null),
      );
    }
    if (
      typeof env.TELEGRAM_BOT_TOKEN === "string" &&
      env.TELEGRAM_BOT_TOKEN.trim() !== "" &&
      typeof env.TELEGRAM_CHAT_ID === "string" &&
      env.TELEGRAM_CHAT_ID.trim() !== ""
    ) {
      deliveries.push(
        fetchFn(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: message }),
        }).catch(() => null),
      );
    }
    await Promise.all(deliveries);
  }

  return results;
};

export interface ScheduledController {
  readonly scheduledTime?: number;
  readonly cron?: string;
}

export default {
  async scheduled(_controller: ScheduledController, env: CanaryEnv): Promise<void> {
    await runCanary(env);
  },
  fetch(): Response {
    return new Response("peal-uptime-canary", { status: 200 });
  },
};
