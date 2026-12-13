import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

/** The GHCR repositories for the self-hostable app images. */
export const appImageNames = {
  api: "ghcr.io/peal-social/peal-api",
  runner: "ghcr.io/peal-social/peal-runner",
  web: "ghcr.io/peal-social/peal-web",
} as const;

/** The systems published images are built for, by Docker's name. */
const defaultImagePlatforms = ["linux/amd64", "linux/arm64"] as const;

/** Who pushes the images to GHCR: the workflow's own token. */
export interface Pusher {
  readonly username: string;
  readonly password: Redacted.Redacted<string>;
}

/**
 * What one run of the stack builds the images from, read from the environment
 * by {@link readAppImagesSettings}.
 */
export interface AppImagesSettings {
  /** Primary image tag (e.g. `sha-abcdef1`, `0.1.0`, or `local`). */
  readonly version: string;
  /** The Git revision recorded in OCI labels. */
  readonly revision: string;
  /** Build context directory for the bundled API and runner images. */
  readonly context: string;
  /** Target platform list passed to `docker build --platform` (omitted for host-native local builds). */
  readonly platform: Option.Option<string>;
  /** Whether to also publish the `latest` tag beside `version`. */
  readonly tagLatest: boolean;
  /** Unset, images are built locally and not pushed. */
  readonly pusher: Option.Option<Pusher>;
}

const nonEmpty = (value: Option.Option<string>): Option.Option<string> =>
  Option.filter(value, (text) => text.trim() !== "");

/**
 * Reads `PEAL_APP_IMAGES_VERSION`, `PEAL_APP_IMAGES_REVISION`,
 * `PEAL_APP_IMAGES_CONTEXT`, `PEAL_APP_IMAGES_PLATFORMS`,
 * `PEAL_APP_IMAGES_TAG_LATEST`, and optional `GITHUB_ACTOR` + `GITHUB_TOKEN`.
 */
export const readAppImagesSettings = Effect.gen(function* () {
  const version = yield* Config.String("PEAL_APP_IMAGES_VERSION").pipe(Config.withDefault("local"));
  const revision = yield* Config.String("PEAL_APP_IMAGES_REVISION").pipe(Config.withDefault("dev"));
  const context = yield* Config.String("PEAL_APP_IMAGES_CONTEXT").pipe(
    Config.withDefault("/tmp/peal-app-images"),
  );
  const rawActor = yield* Config.option(Config.String("GITHUB_ACTOR"));
  const username = nonEmpty(rawActor);
  const rawToken = yield* Config.option(Config.Redacted("GITHUB_TOKEN"));
  const password = Option.filter(rawToken, (secret) => Redacted.value(secret).trim() !== "");
  const pusher = Option.zipWith(username, password, (user, token) => ({
    username: user,
    password: token,
  }));
  const rawPlatforms = yield* Config.option(Config.String("PEAL_APP_IMAGES_PLATFORMS"));
  const explicitPlatforms = nonEmpty(rawPlatforms);
  const platform = Option.match(explicitPlatforms, {
    onSome: (value) => Option.some(value.trim()),
    onNone: () =>
      Option.isSome(pusher) ? Option.some(defaultImagePlatforms.join(",")) : Option.none(),
  });
  const tagLatest = yield* Config.Boolean("PEAL_APP_IMAGES_TAG_LATEST").pipe(
    Config.withDefault(Option.isSome(pusher)),
  );

  return {
    version,
    revision,
    context,
    platform,
    tagLatest,
    pusher,
  } satisfies AppImagesSettings;
});
