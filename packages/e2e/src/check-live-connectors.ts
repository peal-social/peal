// Upgraded 16-step live staging smoke harness for Peal.
//
// Defaults to strictly `--read-only` mode (zero mutations). Mutating checks are opt-in:
//   PEAL_LIVE_API_KEY=peal_sk_… bun run test:live [--read-only]
//   PEAL_LIVE_API_KEY=peal_sk_… bun run test:live --publish --publish-target=bluesky:pealsandbox.bsky.social
//   PEAL_LIVE_API_KEY=peal_sk_… bun run test:live --ads-paused [--ads-change-sheet=<id>]
//   PEAL_LIVE_API_KEY=peal_sk_… bun run test:live --review [--review-post=<id>]
//   PEAL_LIVE_API_KEY=peal_sk_… bun run test:live --webhooks [--webhook-endpoint=<id>]
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Redacted from "effect/Redacted";

import {
  DEFAULT_SANDBOX_HANDLES,
  LiveSmokeFailed,
  parseSmokeFlags,
  planSmokeChecks,
  runLiveSmokeSuite,
  STAGING_API_URL,
} from "./live-smoke-harness.ts";

export {
  DEFAULT_SANDBOX_HANDLES,
  LiveSmokeFailed,
  parseSmokeFlags,
  planSmokeChecks,
  runLiveSmokeSuite,
  STAGING_API_URL,
} from "./live-smoke-harness.ts";

export type {
  PlannedSmokeStep,
  RunLiveSmokeOptions,
  SmokeFlags,
  SmokeRunReport,
  SmokeStepId,
  SmokeStepResult,
} from "./live-smoke-harness.ts";

const resolveSandboxHandles = (
  env: Readonly<Record<string, string | undefined>>
): ReadonlySet<string> => {
  const extra = env["PEAL_LIVE_SANDBOX_HANDLES"];

  if (extra === undefined || extra.trim().length === 0) {
    return DEFAULT_SANDBOX_HANDLES;
  }

  return new Set([
    ...DEFAULT_SANDBOX_HANDLES,
    ...extra
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.includes(":")),
  ]);
};

const reportFailure = Effect.fn(function* reportFailure(failure: {
  readonly message: string;
}) {
  yield* Console.error(`Staging smoke check failed: ${failure.message}`);
  process.exitCode = 1;
});

const runCli = Effect.gen(function* checkLiveConnectors() {
  const flags = yield* parseSmokeFlags(process.argv.slice(2), process.env);
  const key = yield* Config.Redacted("PEAL_LIVE_API_KEY");
  const httpClient = yield* HttpClient.HttpClient;
  const planned = planSmokeChecks(flags);

  yield* Console.log(
    `Running ${String(planned.length)} staging smoke check(s) against ${STAGING_API_URL} (${flags.readOnly ? "read-only" : "opt-in mutations enabled"})`
  );

  const report = yield* runLiveSmokeSuite({
    allowedPublishHandles: resolveSandboxHandles(process.env),
    apiKey: Redacted.value(key),
    apiUrl: STAGING_API_URL,
    flags,
    httpClient,
  });

  for (const { detail, platform, verdict } of report.connectionLines) {
    yield* Console.log(
      `${verdict.toUpperCase().padEnd(5)}${platform}: ${detail}`
    );
  }

  for (const step of report.results) {
    yield* Console.log(
      `${step.verdict.toUpperCase().padEnd(5)}[${step.id}] ${step.detail}`
    );
  }

  const failedSteps = report.results.filter((step) => step.verdict === "fail");

  if (failedSteps.length > 0) {
    return yield* new LiveSmokeFailed({
      reason: `${String(failedSteps.length)} smoke check(s) failed: ${failedSteps.map((step) => step.id).join(", ")}`,
    });
  }

  return yield* Effect.void;
}).pipe(Effect.catch(reportFailure), Effect.provide(FetchHttpClient.layer));

if (import.meta.main) {
  await Effect.runPromise(runCli);
}
