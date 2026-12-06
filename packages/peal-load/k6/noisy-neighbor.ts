// Noisy-neighbor & contention isolation test:
// - Scenario `noisy`: hammers one workspace key past its 600 req/min rate limit
//   (15–20 req/s on one key -> triggers real api.rate_windows hot-row contention
//   and 429 RateLimited responses).
// - Scenario `healthy`: concurrently hits healthy endpoints (a second workspace
//   key if provided, or unauthenticated /api/sign-in-settings + /login) to prove
//   that one noisy tenant cannot degrade latency or cause 5xx for others.
//
// Usage:
//   PEAL_SMOKE_KEY=... k6 run k6/noisy-neighbor.ts
import http from "k6/http";
import { Trend } from "k6/metrics";
import type { Options } from "k6/options";

import { baseHeaders, loadTargets, recordOutcome } from "./lib/common.ts";

const targets = loadTargets();
const runTag = __ENV["RUN_TAG"] ?? `noisy-${Date.now()}`;
const noisyRate = Number(__ENV["NOISY_RATE"] ?? "20");
const healthyRate = Number(__ENV["HEALTHY_RATE"] ?? "10");
const duration = __ENV["DURATION"] ?? "75s";

export const options: Options = {
  scenarios: {
    healthy: {
      duration,
      exec: "healthyTenant",
      executor: "constant-arrival-rate",
      maxVUs: 100,
      preAllocatedVUs: 25,
      rate: healthyRate,
      timeUnit: "1s",
    },
    noisy: {
      duration,
      exec: "noisyTenant",
      executor: "constant-arrival-rate",
      maxVUs: 100,
      preAllocatedVUs: 30,
      rate: noisyRate,
      timeUnit: "1s",
    },
  },
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
  thresholds: {
    peal_server_errors: ["count==0"],
    t_healthy_tenant: ["p(95)<500"],
  },
};

const noisyTrend = new Trend("t_noisy_tenant", true);
const healthyTrend = new Trend("t_healthy_tenant", true);

export function noisyTenant() {
  const ws = targets.workspaces[0];
  if (ws === undefined) {
    throw new Error("Need at least one API key in PEAL_SMOKE_KEY / TARGETS_FILE");
  }
  const response = http.get(`${targets.apiBase}/api/v1/workspace`, {
    headers: {
      ...baseHeaders(runTag),
      authorization: `Bearer ${ws.apiKey}`,
    },
    tags: { name: "noisy GET /api/v1/workspace" },
  });
  recordOutcome(response, "noisy_workspace", noisyTrend, [200, 429]);
}

export function healthyTenant() {
  const second = targets.workspaces[1];
  if (second !== undefined) {
    const response = http.get(`${targets.apiBase}/api/v1/workspace`, {
      headers: {
        ...baseHeaders(runTag),
        authorization: `Bearer ${second.apiKey}`,
      },
      tags: { name: "healthy GET /api/v1/workspace" },
    });
    recordOutcome(response, "healthy_workspace", healthyTrend, [200]);
    return;
  }

  const response = http.get(`${targets.apiBase}/api/sign-in-settings`, {
    headers: baseHeaders(runTag),
    tags: { name: "healthy GET /api/sign-in-settings" },
  });
  recordOutcome(response, "healthy_sign_in_settings", healthyTrend, [200]);
}
