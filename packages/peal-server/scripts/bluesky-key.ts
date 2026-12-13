// Prints a new key for Peal's Bluesky OAuth client, as one entry of
// BLUESKY_CLIENT_KEYS: `<keyId>:<base64url of the private JWK>`, ES256 (P-256).
// Put the new entry first to sign with it, and keep the old ones listed until
// the sessions they signed for have been renewed. The key is printed once,
// to this terminal: store it as a secret, never in a file of the repository.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import { newKey } from "../src/Platforms/Bluesky/Dpop.ts";

Effect.gen(function* () {
  const now = yield* DateTime.now;
  const keyId = `key-${DateTime.formatIsoDateUtc(now)}`;
  yield* Console.log(`${keyId}:${Base64Url.encode(newKey().sealed)}`);
}).pipe(NodeRuntime.runMain);
