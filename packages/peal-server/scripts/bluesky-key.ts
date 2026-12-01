// Prints a new key for Peal's Bluesky OAuth client, as one entry of
// BLUESKY_CLIENT_KEYS: `<keyId>:<base64url of the private JWK>`, ES256 (P-256).
// Put the new entry first to sign with it, and keep the old ones listed until
// the sessions they signed for have been renewed. The key is printed once,
// to this terminal: store it as a secret, never in a file of the repository.
import { newKey } from "../src/Platforms/Bluesky/Dpop.ts";

const keyId = `key-${new Date().toISOString().slice(0, 10)}`;
process.stdout.write(`${keyId}:${Buffer.from(newKey().sealed).toString("base64url")}\n`);
