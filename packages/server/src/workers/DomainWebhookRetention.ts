import { ScrubWebhookEndpointSecret, WebhookEndpoint } from "@peal/domain";
import { WebhookEndpointId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import { listPostgresLegacyWebhookEndpointIds } from "../runtime/PostgresClusterRuntime.ts";
import { isolateWorkerItemDefect, orElseWarnWorkerFailure } from "./WorkerMetrics.ts";

const decodeWebhookEndpointIdOption = Schema.decodeOption(WebhookEndpointId);

/**
 * Rewrites any legacy `WebhookEndpointRegistered` events in `alchemy_domain_objects` that still
 * hold a plaintext webhook signing secret, replacing them with `redacted:legacy` across both the
 * aggregate log/snapshot and `WorkspaceWebhooks` view input rows. Active signing secrets remain
 * encrypted with AES-256-GCM in `peal_webhook_endpoints`.
 */
export const scrubLegacyWebhookSecretsOnce = (limit = 200): Effect.Effect<number> =>
  Effect.gen(function* () {
    const maybeSql = yield* Effect.serviceOption(SqlClient);
    const maybeWebhookEndpoints = yield* Effect.serviceOption(WebhookEndpoint);

    if (Option.isNone(maybeSql) || Option.isNone(maybeWebhookEndpoints)) {
      return 0;
    }

    const endpointIds = yield* listPostgresLegacyWebhookEndpointIds(maybeSql.value, limit).pipe(
      orElseWarnWorkerFailure({
        fallback: () => [],
        message: "Failed to scan alchemy_domain_objects for legacy webhook secrets",
        operation: "list_legacy_webhook_secrets",
        worker: "scheduled-job-prune",
      }),
    );

    const webhookEndpoints = maybeWebhookEndpoints.value;
    let scrubbedCount = 0;

    for (const rawId of endpointIds) {
      scrubbedCount += yield* Option.match(decodeWebhookEndpointIdOption(rawId), {
        onNone: () => Effect.succeed(0),
        onSome: (endpointId) =>
          webhookEndpoints.rewrite(endpointId, new ScrubWebhookEndpointSecret()).pipe(
            Effect.map((receipt) => (receipt.changed > 0 ? 1 : 0)),
            orElseWarnWorkerFailure({
              entityId: endpointId,
              fallback: () => 0,
              message: "Failed to scrub legacy webhook signing secret from domain log",
              operation: "scrub_legacy_webhook_secret",
              worker: "scheduled-job-prune",
            }),
            isolateWorkerItemDefect({
              entityId: endpointId,
              fallback: () => 0,
              message: "Unexpected defect while scrubbing legacy webhook signing secret",
              operation: "scrub_legacy_webhook_secret",
              worker: "scheduled-job-prune",
            }),
          ),
      });
    }

    return scrubbedCount;
  });
