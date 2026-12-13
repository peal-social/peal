import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { secretOrStandIn } from "../../DeployStandIns.ts";
import { isLoopback, publicUrlConfig } from "../../PublicUrl.ts";
import type { BlueskySettings } from "./BlueskyAdapter.ts";
import { keyFromBase64, type SigningKey } from "./Dpop.ts";
import type { ClientMode } from "./OAuth.ts";

// Bluesky's settings, under the old server's names where it had them:
//
// - `BLUESKY_CLIENT_KEYS` (a secret): comma-separated `keyId:base64url(private JWK)`
//   ES256 keys. With them Peal runs a confidential OAuth client, whose
//   metadata and keys it publishes at `PUBLIC_URL`, which must then be
//   HTTPS without a port; a key that does not read stops the server (a defect).
// - `BLUESKY_OAUTH_LOOPBACK=on`, without keys, on a server whose
//   `PUBLIC_URL` is this machine's: the protocol's development client.
// - Neither: members connect with an app password, at `BLUESKY_SERVICE`
//   (Bluesky's entryway by default).
// - `BLUESKY_SERVICE` is also where an OAuth sign-in without a handle
//   starts; `BLUESKY_PLC_DIRECTORY`, `BLUESKY_APPVIEW` and
//   `BLUESKY_VIDEO_SERVICE` move the PLC directory, the public AppView and
//   the video service (the protocol's public ones by default), for a test
//   or a network of one's own.

const keyIdPattern = /^[\w-]{1,64}$/u;

const keysOf = (value: string) =>
  Effect.gen(function* () {
    const keys: Array<{ readonly kid: string; readonly key: SigningKey }> = [];
    for (const [index, entry] of value.split(",").entries()) {
      const separator = entry.indexOf(":");
      const kid = entry.slice(0, Math.max(separator, 0)).trim();
      const key =
        separator === -1
          ? Option.none<SigningKey>()
          : keyFromBase64(entry.slice(separator + 1).trim());
      if (!keyIdPattern.test(kid) || Option.isNone(key)) {
        return yield* Effect.die(
          new Error(
            `BLUESKY_CLIENT_KEYS: entry ${index + 1} is not keyId:base64url(private ES256 JWK)`,
          ),
        );
      }
      keys.push({ kid, key: key.value });
    }

    return keys;
  });

/** Bluesky's settings: always there (an app password needs none), with the OAuth client where it is set. */
export const blueskySettings: Effect.Effect<BlueskySettings, Config.ConfigError> = Effect.gen(
  function* () {
    const entryway = yield* Config.String("BLUESKY_SERVICE").pipe(
      Config.withDefault("https://bsky.social"),
    );
    const publicUrl = yield* publicUrlConfig;
    const keys = yield* secretOrStandIn("BLUESKY_CLIENT_KEYS");
    const loopback = yield* Config.Boolean("BLUESKY_OAUTH_LOOPBACK").pipe(
      Config.withDefault(false),
    );
    const plcDirectory = yield* Config.String("BLUESKY_PLC_DIRECTORY").pipe(
      Config.withDefault("https://plc.directory"),
    );
    const appView = yield* Config.String("BLUESKY_APPVIEW").pipe(
      Config.withDefault("https://public.api.bsky.app"),
    );
    const videoService = yield* Config.String("BLUESKY_VIDEO_SERVICE").pipe(
      Config.withDefault("https://video.bsky.app"),
    );
    const keyText = Option.getOrElse(Option.map(keys, Redacted.value), () => "").trim();
    let mode: ClientMode | null = null;
    if (keyText !== "") {
      const url = new URL(publicUrl);
      if (url.protocol !== "https:" || url.port !== "") {
        return yield* Effect.die(
          new Error("BLUESKY_CLIENT_KEYS needs PUBLIC_URL on HTTPS without a port"),
        );
      }
      mode = { _tag: "confidential", keys: yield* keysOf(keyText) };
    } else if (loopback) {
      if (!isLoopback(publicUrl))
        return yield* Effect.die(
          new Error("BLUESKY_OAUTH_LOOPBACK needs PUBLIC_URL on this machine"),
        );
      mode = { _tag: "loopback" };
    }

    const settings: BlueskySettings = {
      entryway: new URL(entryway),
      appView: new URL(appView),
      videoService: new URL(videoService),
      ...(mode === null
        ? {}
        : {
            oauth: {
              mode,
              publicUrl,
              defaultService: new URL(entryway),
              plcDirectory: new URL(plcDirectory),
            },
          }),
    };
    return settings;
  },
);
