import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import { secretOrStandIn } from "./DeployStandIns.ts";

/**
 * Where people reach Peal when `PUBLIC_URL` is unset: the local entry's own
 * address (`bun src/Dev.ts`, port 8787). One default for every reader, so
 * sign-in, the emails' links, the platforms' redirects and the feeds' user
 * agent never name two addresses. The App stack sets each stage's.
 */
export const defaultPublicUrl = "http://localhost:8787";

/** The setting's name, which a self-hoster's stage also reads at deploy (`Docker/Settings.ts`). */
export const publicUrlSetting = "PUBLIC_URL";

/** `PUBLIC_URL` as it is set, or {@link defaultPublicUrl}: the one way the server reads it. */
export const publicUrlConfig: Config.Config<string> = Config.String(publicUrlSetting).pipe(
  Config.withDefault(defaultPublicUrl),
);

/** `PUBLIC_URL`'s origin: scheme, host and port, without a path or a trailing slash. */
export const publicOriginConfig: Config.Config<string> = publicUrlConfig.pipe(
  Config.map((url) => new URL(url).origin),
);

/**
 * Whether an address is this machine's (`localhost`, `127.0.0.1`, `::1`):
 * a server answering only there may fall back to the synthetic values a
 * developer's machine uses; one answering at a public name may not.
 */
export const isLoopback = (url: string): boolean => {
  const { hostname } = new URL(url);
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]"
  );
};

/**
 * `BETTER_AUTH_SECRET`, which the server's links are signed with (a
 * digest's unsubscribe link, a contract request's confirmation). Unset, a
 * server answering only on this machine signs with `fallback`, a public
 * synthetic secret; one answering at a public name refuses to start, since
 * anyone could sign its links with the public one. A server's stage
 * generates the secret (`Docker/StageSecrets.ts`).
 */
export const linkSecretOr = (fallback: Redacted.Redacted<string>) =>
  Effect.gen(function* () {
    const secret = yield* secretOrStandIn("BETTER_AUTH_SECRET");
    if (Option.isSome(secret)) return secret.value;
    const publicUrl = yield* publicUrlConfig;
    if (isLoopback(publicUrl)) return fallback;
    return yield* Effect.die(
      new Error(
        `BETTER_AUTH_SECRET is not set, and PUBLIC_URL (${publicUrl}) is not this machine's: links cannot be signed with a public secret.`,
      ),
    );
  });
