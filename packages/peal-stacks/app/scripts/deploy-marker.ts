// Records a deploy annotation in Axiom so spikes in traces, logs, and metrics
// line up with exact release commits immediately. No-ops cleanly when
// `AXIOM_TOKEN` is unset (self-hosters and local stages).
//
//   ALCHEMY_STAGE=sandbox bun scripts/deploy-marker.ts sandbox <commit-sha> [release-tag]

import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

const apiUrl = "https://api.axiom.co/v2/annotations";

export const datasetsForStage = (stage: string): ReadonlyArray<string> => [
  `peal-${stage}-traces`,
  `peal-${stage}-logs`,
  `peal-${stage}-metrics`,
];

export const deployAnnotationPayload = (
  stage: string,
  sha: string,
  timeIso: string,
  releaseTag?: string,
) => ({
  type: "deploy",
  title:
    releaseTag !== undefined && releaseTag !== ""
      ? `Release ${releaseTag} (${sha})`
      : `Deploy ${sha} (${stage})`,
  description: `App stack deployed commit ${sha} to ${stage}.`,
  datasets: [...datasetsForStage(stage)],
  time: timeIso,
  url: `https://github.com/peal-social/peal/commit/${sha}`,
});

const main = Effect.gen(function* () {
  const [, , stage, sha, releaseTag] = process.argv;
  if (stage === undefined || sha === undefined || stage === "" || sha === "") {
    return yield* Effect.logWarning("deploy-marker: missing <stage> <sha> arguments, skipping.");
  }
  const token = yield* Config.option(Config.Redacted("AXIOM_TOKEN")).pipe(Effect.orDie);
  if (Option.isNone(token) || Redacted.value(token.value).trim() === "") {
    return yield* Effect.logInfo("deploy-marker: AXIOM_TOKEN unset, skipping annotation.");
  }
  const now = yield* DateTime.now;
  const payload = deployAnnotationPayload(stage, sha, DateTime.formatIso(now), releaseTag);
  const client = yield* HttpClient.HttpClient;
  const request = yield* HttpClientRequest.post(apiUrl).pipe(
    HttpClientRequest.bearerToken(Redacted.value(token.value).trim()),
    HttpClientRequest.bodyJson(payload),
  );
  const response = yield* client.execute(request);
  if (response.status >= 200 && response.status < 300) {
    yield* Effect.logInfo(`deploy-marker: recorded Axiom deploy annotation for ${stage} (${sha}).`);
  } else {
    yield* Effect.logWarning(
      `deploy-marker: Axiom returned HTTP ${response.status} while recording annotation for ${stage} (${sha}).`,
    );
  }
}).pipe(
  Effect.catchCause((cause) =>
    Effect.logWarning("deploy-marker: could not record Axiom annotation", cause),
  ),
  Effect.provide(FetchHttpClient.layer),
);

if (import.meta.main) {
  await Effect.runPromise(main);
}
