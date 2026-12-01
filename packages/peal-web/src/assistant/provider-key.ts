import { Data, Effect, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";

import type { ConnectionRequest } from "#assistant/connections.ts";

// A provider's key never reaches the assistant model: the server seals it
// in its key store, for the workspace, the provider and the exact address,
// and answers the store's generation, which `ConnectProvider` then names
// (peal-server's `ProviderKeys.seal`, ai-host's "a provider route that
// seals a key before ConnectProvider { keyGeneration }"). The route is
// the server's to write; this is the shape the app expects of it:
//
//   POST /api/assistant/provider-keys   (peal-workspace: <workspace id>)
//   { "provider": "anthropic", "address": "https://…", "key": "…" }
//   200 { "keyGeneration": 3 }
//   4xx { "_tag": "AddressRefused", "reason": "notPublic" | "unknownHost" }
//       { "_tag": "KeysNotConfigured" } | { "_tag": "MissingPermission" } …
//
// It checks the address with the outbound guard and never calls the
// provider.

/** Where the browser asks the server to seal a provider's key. */
export const providerKeyPath = "/api/assistant/provider-keys";

/** The server refused to keep the key: its answer, decoded by `connectionErrorKey`. */
export class KeyRefused extends Data.TaggedError("KeyRefused")<{
  readonly answer: unknown;
}> {}

const Sealed = Schema.Struct({ keyGeneration: Schema.Int });

/** Seals a key typed for a provider at an address, and answers its generation. */
export const sealProviderKey = (
  workspaceId: string,
  request: ConnectionRequest & { readonly key: string }
) =>
  Effect.gen(function* seal() {
    const client = yield* HttpClient.HttpClient;

    const response = yield* client.execute(
      HttpClientRequest.post(
        `${globalThis.location.origin}${providerKeyPath}`
      ).pipe(
        HttpClientRequest.setHeader(workspaceHeader, workspaceId),
        HttpClientRequest.bodyJsonUnsafe({
          address: request.address,
          key: request.key,
          provider: request.provider,
        })
      )
    );

    const answer: unknown = yield* response.json.pipe(
      Effect.orElseSucceed(() => null)
    );

    if (response.status >= 300) {
      return yield* new KeyRefused({ answer });
    }

    return yield* Schema.decodeUnknownEffect(Sealed)(answer).pipe(
      Effect.map(({ keyGeneration }) => keyGeneration),
      Effect.mapError(() => new KeyRefused({ answer }))
    );
  });
