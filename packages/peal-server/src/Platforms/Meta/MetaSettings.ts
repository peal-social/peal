import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { type MetaApp, type MetaHosts, metaHosts } from "./Graph.ts";

// Meta's apps, read once when the server starts, under the old server's
// names (`main:src/shared/infrastructure/platforms/meta-apps.ts`):
//
// - `META_APP_ID`, `META_APP_SECRET`: Meta's main app. Facebook Login, which
//   connects Facebook Pages and the Instagram accounts linked to them; the
//   Meta ads network; the signed events of Pages and of Instagram through
//   a Page; the data deletion and deauthorize callbacks of `facebook`.
// - `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`: the same app's Instagram
//   credentials, for Instagram Login, which needs no Page.
// - `THREADS_APP_ID`, `THREADS_APP_SECRET`: its Threads credentials.
//
// Each pair goes together or not at all: one without the other stops the
// server, as an id that is not one (1 to 32 digits). A pair unset leaves
// its platforms out of every registry: they are not offered, nothing is
// sent. Where the server reads a platform's comments or messages
// (`PEAL_INBOX_PLATFORMS`, `PEAL_INBOX_MESSAGES`), the sign-ins ask for
// their permissions too, as optional.

const appIdPattern = /^\d{1,32}$/u;

const appOf = (prefix: string) =>
  Effect.gen(function* () {
    const appId = yield* Config.option(Config.String(`${prefix}_APP_ID`));
    const appSecret = yield* Config.option(Config.Redacted(`${prefix}_APP_SECRET`));
    const id = Option.getOrUndefined(appId)?.trim() ?? "";
    const secret = Option.match(appSecret, {
      onNone: () => "",
      onSome: (value) => Redacted.value(value).trim(),
    });
    if (id === "" && secret === "") return null;
    if (id === "" || secret === "")
      return yield* Effect.die(new Error(`${prefix}_APP_ID and ${prefix}_APP_SECRET go together`));
    if (!appIdPattern.test(id))
      return yield* Effect.die(new Error(`${prefix}_APP_ID is not an app id`));

    const app: MetaApp = { appId: id, appSecret: Redacted.make(secret) };
    return app;
  });

const listed = (name: string) =>
  Config.String(name).pipe(
    Config.withDefault(""),
    Config.map(
      (value) =>
        new Set(
          value
            .split(",")
            .map((each) => each.trim())
            .filter((each) => each !== ""),
        ),
    ),
  );

/** What the Meta adapters are built with. */
export interface MetaSettings {
  readonly meta: MetaApp | null;
  readonly instagram: MetaApp | null;
  readonly threads: MetaApp | null;
  readonly hosts: MetaHosts;
  /** The platforms whose comments the inbox reads, and whose messages. */
  readonly comments: ReadonlySet<string>;
  readonly messages: ReadonlySet<string>;
  /**
   * `PEAL_META_HUMAN_AGENT`: `true` once Meta's App Review granted the main
   * app the Human Agent feature, so a member answering in person may answer
   * a Messenger or Instagram conversation for 7 days after the person's
   * last message; `false` when unset or empty. Any other value stops the server.
   */
  readonly humanAgent: boolean;
  /**
   * `META_INSTAGRAM_CONFIG_ID`: the main app's Facebook Login for Business
   * configuration that connects Instagram accounts (unified login, the
   * `unifiedLogin` way in); none when unset or empty.
   */
  readonly instagramConfigId: string | null;
}

export const humanAgentConfig = Config.Literals(
  ["", "false", "true"],
  "PEAL_META_HUMAN_AGENT",
).pipe(
  Config.withDefault(""),
  Config.map((value) => value === "true"),
);

const configIdConfig = Config.String("META_INSTAGRAM_CONFIG_ID").pipe(
  Config.withDefault(""),
  Config.map((value) => value.trim()),
);

export const metaSettings = Effect.gen(function* () {
  const settings: MetaSettings = {
    meta: yield* appOf("META"),
    instagram: yield* appOf("INSTAGRAM"),
    threads: yield* appOf("THREADS"),
    hosts: metaHosts,
    comments: yield* listed("PEAL_INBOX_PLATFORMS"),
    messages: yield* listed("PEAL_INBOX_MESSAGES"),
    humanAgent: yield* humanAgentConfig,
    instagramConfigId: yield* Effect.flatMap(configIdConfig, (value) => {
      if (value === "") return Effect.succeed(null);
      if (/^\d{1,32}$/u.test(value)) return Effect.succeed(value);
      return Effect.die(new Error("META_INSTAGRAM_CONFIG_ID is not a configuration id"));
    }),
  };
  // Unified login runs on the main app's Facebook Login for Business.
  if (settings.instagramConfigId !== null && settings.meta === null) {
    return yield* Effect.die(
      new Error("META_INSTAGRAM_CONFIG_ID needs META_APP_ID and META_APP_SECRET"),
    );
  }

  return settings;
}).pipe(Effect.orDie);
