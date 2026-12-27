import { ScrubWebhookEndpointSecret, WebhookEndpoint } from "@peal/domain";
import { WebhookEndpointId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SqlClient } from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { decryptSecret } from "../auth/TokenVault.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { listPostgresLegacyWebhookEndpointIds } from "../runtime/PostgresClusterRuntime.ts";
import { isolateWorkerItemDefect, orElseWarnWorkerFailure } from "./WorkerMetrics.ts";

const decodeWebhookEndpointIdOption = Schema.decodeOption(WebhookEndpointId);

const ActiveWebhookSecretRowSchema = Schema.Struct({
  secret_ciphertext: Schema.String,
});

const findActiveWebhookSecretCiphertext = (
  sql: SqlClient,
  { endpointId, workspaceId }: { readonly endpointId: string; readonly workspaceId: string },
) => {
  const query = SqlSchema.findOneOption({
    Request: Schema.Void,
    Result: ActiveWebhookSecretRowSchema,
    execute: () => sql`
      SELECT secret_ciphertext
      FROM peal_webhook_endpoints
      WHERE id = ${endpointId}
        AND workspace_id = ${workspaceId}
        AND revoked = false
      LIMIT 1
    `,
  });

  return query(undefined);
};

const verifyActiveEncryptedCopy = (
  sql: SqlClient,
  maybeServerConfig: Option.Option<typeof ServerConfig.Service>,
  endpointId: WebhookEndpointId,
  workspaceId: string,
) =>
  Effect.gen(function* () {
    if (Option.isNone(maybeServerConfig)) {
      yield* Effect.logWarning(
        "Skipping legacy webhook secret scrub: ServerConfig unavailable to verify encrypted copy",
      ).pipe(Effect.annotateLogs({ endpointId, workspaceId }));
      return false;
    }

    const maybeRow = yield* findActiveWebhookSecretCiphertext(sql, { endpointId, workspaceId });
    if (Option.isNone(maybeRow) || maybeRow.value.secret_ciphertext.trim().length === 0) {
      yield* Effect.logWarning(
        "Skipping legacy webhook secret scrub: active endpoint has no encrypted copy in peal_webhook_endpoints",
      ).pipe(Effect.annotateLogs({ endpointId, workspaceId }));
      return false;
    }

    const maybeSecret = yield* decryptSecret(
      Redacted.value(maybeServerConfig.value.encryptionKey),
      maybeRow.value.secret_ciphertext,
    ).pipe(Effect.option);

    if (Option.isNone(maybeSecret) || maybeSecret.value.trim().length === 0) {
      yield* Effect.logWarning(
        "Skipping legacy webhook secret scrub: encrypted copy in peal_webhook_endpoints is not decryptable",
      ).pipe(Effect.annotateLogs({ endpointId, workspaceId }));
      return false;
    }

    return true;
  });

/**
 * Rewrites any legacy `WebhookEndpointRegistered` events in `alchemy_domain_objects` that still
 * hold a plaintext webhook signing secret, replacing them with `redacted:legacy` across both the
 * aggregate log/snapshot and `WorkspaceWebhooks` view input rows. Active endpoints are only
 * scrubbed after verifying a usable AES-256-GCM copy exists in `peal_webhook_endpoints`.
 */
export const scrubLegacyWebhookSecretsOnce = (limit = 200): Effect.Effect<number> =>
  Effect.gen(function* () {
    const maybeSql = yield* Effect.serviceOption(SqlClient);
    const maybeWebhookEndpoints = yield* Effect.serviceOption(WebhookEndpoint);
    const maybeServerConfig = yield* Effect.serviceOption(ServerConfig);

    if (Option.isNone(maybeSql) || Option.isNone(maybeWebhookEndpoints)) {
      return 0;
    }

    const sql = maybeSql.value;
    const endpointIds = yield* listPostgresLegacyWebhookEndpointIds(sql, limit).pipe(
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
          Effect.gen(function* () {
            const state = yield* webhookEndpoints.get(endpointId);
            if (state._tag === "Active") {
              const verified = yield* verifyActiveEncryptedCopy(
                sql,
                maybeServerConfig,
                endpointId,
                state.workspaceId,
              );
              if (!verified) {
                return 0;
              }
            }

            const receipt = yield* webhookEndpoints.rewrite(
              endpointId,
              new ScrubWebhookEndpointSecret(),
            );

            return receipt.changed > 0 ? 1 : 0;
          }).pipe(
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
