// Shared k6 configuration, open-model profile builders, Effect RPC NDJSON
// helpers, and strict error/latency telemetry for Peal production load tests.
import { check } from "k6";
import type { RefinedResponse, ResponseType } from "k6/http";
import { Counter, Rate, Trend } from "k6/metrics";
import type { Stage } from "k6/options";

export interface TargetWorkspace {
  readonly apiKey: string;
  readonly workspaceId: string;
  readonly cookie?: string;
}

export interface LoadTargets {
  readonly apiBase: string;
  readonly siteBase: string;
  readonly docsBase: string;
  readonly shortLinkBase: string;
  readonly workspaces: readonly TargetWorkspace[];
}

export const defaultTargets: LoadTargets = {
  apiBase: (__ENV["API_BASE"] ?? "https://app.peal.social").replace(/\/+$/u, ""),
  docsBase: (__ENV["DOCS_BASE"] ?? "https://docs.peal.social").replace(/\/+$/u, ""),
  shortLinkBase: (__ENV["SHORT_LINK_BASE"] ?? "https://peal.link").replace(/\/+$/u, ""),
  siteBase: (__ENV["SITE_BASE"] ?? "https://peal.social").replace(/\/+$/u, ""),
  workspaces: [],
};

export const loadTargets = (): LoadTargets => {
  const filePath = __ENV["TARGETS_FILE"];
  if (filePath !== undefined && filePath !== "") {
    const parsed = JSON.parse(open(filePath)) as Partial<LoadTargets>;
    return {
      apiBase: (parsed.apiBase ?? defaultTargets.apiBase).replace(/\/+$/u, ""),
      docsBase: (parsed.docsBase ?? defaultTargets.docsBase).replace(/\/+$/u, ""),
      shortLinkBase: (parsed.shortLinkBase ?? defaultTargets.shortLinkBase).replace(/\/+$/u, ""),
      siteBase: (parsed.siteBase ?? defaultTargets.siteBase).replace(/\/+$/u, ""),
      workspaces: parsed.workspaces ?? [],
    };
  }

  const singleKey = __ENV["PEAL_API_KEY"] ?? __ENV["PEAL_SMOKE_KEY"] ?? "";
  const singleWorkspace = __ENV["PEAL_WORKSPACE_ID"] ?? "";
  return {
    ...defaultTargets,
    workspaces:
      singleKey !== ""
        ? [{ apiKey: singleKey, workspaceId: singleWorkspace }]
        : [],
  };
};

export const buildStages = (profileName: string): Stage[] => {
  const step = Number(__ENV["RATE_STEP"] ?? "25");
  const steps = Number(__ENV["STEPS"] ?? "6");
  const stepDuration = __ENV["STEP_DURATION"] ?? "45s";
  const rate = Number(__ENV["RATE"] ?? "50");
  const duration = __ENV["DURATION"] ?? "60s";

  switch (profileName) {
    case "baseline":
      return [
        { duration: "15s", target: Number(__ENV["RATE"] ?? "15") },
        { duration: __ENV["DURATION"] ?? "90s", target: Number(__ENV["RATE"] ?? "15") },
      ];
    case "steps":
      return Array.from({ length: steps }, (_, index) => {
        const target = (index + 1) * step;
        return [
          { duration: "10s", target },
          { duration: stepDuration, target },
        ];
      }).flat();
    case "flat":
      return [
        { duration: "15s", target: rate },
        { duration, target: rate },
      ];
    case "spike": {
      const spikeRate = Number(__ENV["SPIKE_RATE"] ?? String(rate * 3));
      return [
        { duration: "15s", target: rate },
        { duration: "60s", target: rate },
        { duration: "15s", target: spikeRate },
        { duration: "60s", target: spikeRate },
        { duration: "15s", target: rate },
        { duration: "90s", target: rate },
      ];
    }
    case "soak":
      return [
        { duration: "30s", target: rate },
        { duration: __ENV["DURATION"] ?? "30m", target: rate },
        { duration: "15s", target: 0 },
      ];
    default:
      throw new Error(
        `Unknown PROFILE="${profileName}". Use baseline | steps | flat | spike | soak.`,
      );
  }
};

export const serverErrors = new Counter("peal_server_errors");
export const clientErrors = new Counter("peal_client_errors");
export const rateLimited = new Counter("peal_rate_limited");
export const timeouts = new Counter("peal_timeouts");
export const okRate = new Rate("peal_ok_rate");
const rpcFailures = new Counter("peal_rpc_failures");

type Response = RefinedResponse<ResponseType | undefined>;

/**
 * How an Effect RPC NDJSON response body failed, if it did. The server answers
 * a payload it cannot decode, a defect, or a rejection with HTTP 200 and a
 * `Defect` line or an `Exit` whose `exit._tag` is `Failure`.
 */
const rpcFailureOf = (body: Response["body"]): "defect" | "failure" | undefined => {
  if (typeof body !== "string") return "defect";
  for (const line of body.split("\n")) {
    if (line.trim() === "") continue;
    const message = JSON.parse(line) as { _tag?: unknown; exit?: { _tag?: unknown } };
    if (message._tag === "Defect") return "defect";
    if (message._tag === "Exit" && message.exit?._tag === "Failure") return "failure";
  }
  return undefined;
};

const record = (
  response: Response,
  route: string,
  trend: Trend,
  allowedStatuses: readonly number[],
  rpcFailure: "defect" | "failure" | undefined,
): boolean => {
  trend.add(response.timings.duration);

  if (response.status === 0) {
    timeouts.add(1, { route });
    serverErrors.add(1, { route, status: "0" });
  } else if (response.status >= 500) {
    serverErrors.add(1, { route, status: String(response.status) });
  } else if (response.status === 429) {
    rateLimited.add(1, { route });
  } else if (response.status >= 400 && !allowedStatuses.includes(response.status)) {
    clientErrors.add(1, { route, status: String(response.status) });
  }

  if (rpcFailure !== undefined) {
    rpcFailures.add(1, { kind: rpcFailure, route });
  }

  const no5xx = response.status > 0 && response.status < 500;
  const expected = allowedStatuses.includes(response.status) && rpcFailure === undefined;
  okRate.add(expected ? 1 : 0);

  check(response, { "no 5xx": () => no5xx }, { kind: "no5xx", route });
  check(response, { "expected outcome": () => expected }, { kind: "expected", route });

  return expected;
};

export const recordOutcome = (
  response: Response,
  route: string,
  trend: Trend,
  allowedStatuses: readonly number[] = [200, 201, 204, 302],
): boolean => record(response, route, trend, allowedStatuses, undefined);

/** `recordOutcome` for Effect RPC NDJSON, which also fails on a `Defect` or failed `Exit` line. */
export const recordRpcOutcome = (
  response: Response,
  route: string,
  trend: Trend,
  allowedStatuses: readonly number[] = [200],
): boolean =>
  record(
    response,
    route,
    trend,
    allowedStatuses,
    response.status === 200 ? rpcFailureOf(response.body) : undefined,
  );

/**
 * Effect RPC NDJSON request (`@alchemy.run/domain` `protocolHttp`): one JSON
 * object per line with `_tag: "Request"`.
 */
const ndjsonRpcBody = (tag: string, payload: object): string =>
  `${JSON.stringify({
    _tag: "Request",
    headers: [],
    id: `${Date.now()}${Math.floor(Math.random() * 100_000)}`,
    payload,
    tag,
  })}\n`;

/** A view read: `<View>.get` takes the view's key. */
export const rpcViewGet = (view: string, key: string): string =>
  ndjsonRpcBody(`${view}.get`, { key });

/** A query: its input, and the page to read. */
export const rpcQuery = (
  tag: string,
  input: object,
  options: { readonly after?: string; readonly take?: number } = {},
): string => ndjsonRpcBody(tag, { ...options, input });

/** MCP JSON-RPC 2.0 request payload (`/api/mcp`). Never send Origin header. */
export const mcpRpcBody = (method: string, params: Record<string, unknown> = {}): string =>
  JSON.stringify({
    id: `${Date.now()}-${Math.floor(Math.random() * 100_000)}`,
    jsonrpc: "2.0",
    method,
    params,
  });

export const baseHeaders = (runTag: string): Record<string, string> => ({
  "accept-encoding": "gzip, br",
  "user-agent": `peal-load/${runTag}`,
  "x-peal-load-run": runTag,
});
