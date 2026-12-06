// Deterministic observability, tail-sampling, untraced-filtering, and PII/secret
// redaction probe against Peal production/sandbox.
//
// Sends exact, known counts of each class of request so Axiom datasets can be
// verified mathematically right after the run:
// 1. Untraced routes (/api/ready, /api/health, peal.link/0000000): 50 each
//    -> expected: 0 spans in traces dataset.
// 2. Auth failures (401) carrying synthetic secrets & PII in query/headers: 20
//    -> expected: 100% captured by tail_sampling ("auth-failures" policy),
//       0 raw synthetic tokens/emails/JWTs/client IPs in Axiom logs or traces.
// 3. Healthy fast 200 requests (/api/sign-in-settings): 200
//    -> expected: ~10% sampled in traces (~10-35 spans), 100% counted in
//       peal.http.requests metric.
//
// Usage:
//   RUN_TAG=obs-probe-1 k6 run k6/observability-probe.ts
import http from "k6/http";
import { Trend } from "k6/metrics";
import type { Options } from "k6/options";

import { baseHeaders, loadTargets, recordOutcome } from "./lib/common.ts";

const targets = loadTargets();
const runTag = __ENV["RUN_TAG"] ?? `obs-${Date.now()}`;

export const options: Options = {
  scenarios: {
    auth401Redaction: {
      exec: "sendAuth401Redaction",
      executor: "shared-iterations",
      iterations: Number(__ENV["AUTH_FAIL_COUNT"] ?? "20"),
      maxDuration: "2m",
      vus: 5,
    },
    healthySample: {
      exec: "sendHealthy200",
      executor: "shared-iterations",
      iterations: Number(__ENV["HEALTHY_COUNT"] ?? "200"),
      maxDuration: "2m",
      vus: 10,
    },
    untraced: {
      exec: "sendUntraced",
      executor: "shared-iterations",
      iterations: Number(__ENV["UNTRACED_COUNT"] ?? "60"),
      maxDuration: "2m",
      vus: 10,
    },
  },
  summaryTrendStats: ["avg", "min", "med", "p(95)", "p(99)", "max"],
  thresholds: {
    peal_server_errors: ["count==0"],
  },
};

const authTrend = new Trend("t_obs_auth401", true);
const healthyTrend = new Trend("t_obs_healthy200", true);
const untracedTrend = new Trend("t_obs_untraced", true);

// Synthetic canary tokens (never real credentials) to verify collector redaction.
const canaryEmail = `load-canary-${runTag}@example.test`;
const canaryPealKey = `peal_syntheticCanaryRedactionCheck_${runTag.replace(/[^A-Za-z0-9]/gu, "")}`;
const canaryJwt =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJzeW50aGV0aWMtbG9hZCJ9.syntheticSignature000";

export function sendUntraced() {
  const r1 = http.get(`${targets.apiBase}/api/ready`, {
    headers: baseHeaders(runTag),
    tags: { name: "obs /api/ready" },
  });
  recordOutcome(r1, "obs_ready", untracedTrend, [204]);

  const r2 = http.get(`${targets.apiBase}/api/health`, {
    headers: baseHeaders(runTag),
    tags: { name: "obs /api/health" },
  });
  recordOutcome(r2, "obs_health", untracedTrend, [204]);

  const r3 = http.get(`${targets.shortLinkBase}/0000000`, {
    headers: baseHeaders(runTag),
    redirects: 0,
    tags: { name: "obs peal.link/0000000" },
  });
  recordOutcome(r3, "obs_shortlink", untracedTrend, [404]);
}

export function sendAuth401Redaction() {
  const url = `${targets.apiBase}/api/v1/workspace?email=${encodeURIComponent(canaryEmail)}&jwt=${encodeURIComponent(canaryJwt)}`;
  const response = http.get(url, {
    headers: {
      ...baseHeaders(runTag),
      authorization: `Bearer ${canaryPealKey}`,
    },
    tags: { name: "obs 401 redaction" },
  });
  recordOutcome(response, "obs_auth_401", authTrend, [401]);
}

export function sendHealthy200() {
  const response = http.get(`${targets.apiBase}/api/sign-in-settings`, {
    headers: baseHeaders(runTag),
    tags: { name: "obs healthy 200" },
  });
  recordOutcome(response, "obs_healthy_200", healthyTrend, [200]);
}
