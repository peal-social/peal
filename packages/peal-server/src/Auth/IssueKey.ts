import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { digestOf, drawKeyId, drawSecret, startOf } from "./Keys.ts";
import { ApiKeySecrets } from "./KeySecrets.ts";

/** What a new key is asked with. */
export interface KeyRequest {
  readonly workspaceId: WorkspaceId;
  readonly name: string;
  readonly permissions: ReadonlyArray<string>;
  readonly expiresAt: DateTime.Utc | null;
}

/**
 * Issue an API key for the caller the headers name: draw its secret here,
 * send the model only its digest and first characters (`CreateKey`, which
 * judges the caller through the session), and answer the secret this once.
 * Sent strong, so the key works on the very next request.
 */
export const issueKey = Effect.fn("Access.issueKey")(function* (
  request: KeyRequest,
  headers: Headers.Headers,
) {
  const access = yield* AccessApi.Client;
  const secrets = yield* ApiKeySecrets;
  const secret = yield* drawSecret;
  const start = startOf(secret);
  const receipt = yield* access.CreateKey(
    {
      keyId: yield* drawKeyId,
      workspaceId: request.workspaceId,
      name: request.name,
      start,
      digest: yield* digestOf(secret),
      permissions: request.permissions,
      expiresAt: request.expiresAt,
    },
    { headers, consistency: "strong" },
  );
  yield* secrets.save(request.workspaceId, receipt.reply.keyId, secret);

  return { keyId: receipt.reply.keyId, start, key: secret };
});
