import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";

/** The image's repository, with its registry's host, which the push reads. */
export const imageName = "ghcr.io/peal-social/peal-cli";

/**
 * The image's base: glibc and the C++ runtime the executable links
 * against, running as nonroot (65532). Pinned by digest; Dependabot does
 * not read it, so move it by hand with the image's other inputs.
 */
export const baseImage =
  "gcr.io/distroless/cc-debian13:nonroot@sha256:29ee70762214fe8190cea04ef1c0a84a8365879e047ce8f911ae5a5ab2355fa2";

/** The systems the image is built for, by Docker's name. */
export const imagePlatforms = ["linux/amd64", "linux/arm64"] as const;

/** Who pushes the image to GHCR: the release workflow's own token. */
export interface Pusher {
  readonly username: string;
  readonly password: Redacted.Redacted<string>;
}

/**
 * What one run of the stack makes the image from, all read from the
 * environment by {@link readCliImageSettings}.
 */
export interface CliImageSettings {
  /** The release's version, `x.y.z`, the image's tag beside `latest`. */
  readonly version: string;
  /** The commit the release was built from (the image's revision label). */
  readonly revision: string;
  /** The folder of the release's files: its Linux executables and SHA256SUMS. */
  readonly release: string;
  /** The folder the image is built in, written by the stack. */
  readonly context: string;
  /** Unset, the image is built and not pushed: a check on a developer's machine. */
  readonly pusher: Option.Option<Pusher>;
}

/**
 * `PEAL_CLI_VERSION`, `PEAL_CLI_REVISION`, `PEAL_CLI_RELEASE` and
 * `PEAL_CLI_CONTEXT`; `GITHUB_ACTOR` and `GITHUB_TOKEN` to push, both or
 * neither.
 */
export const readCliImageSettings = Effect.gen(function* () {
  const version = yield* Config.String("PEAL_CLI_VERSION");
  const revision = yield* Config.String("PEAL_CLI_REVISION");
  const release = yield* Config.String("PEAL_CLI_RELEASE");
  const context = yield* Config.String("PEAL_CLI_CONTEXT");
  const username = yield* Config.option(Config.String("GITHUB_ACTOR"));
  const password = yield* Config.option(Config.Redacted("GITHUB_TOKEN"));

  const pusher = Option.zipWith(username, password, (user, token) => ({
    username: user,
    password: token,
  }));
  return { version, revision, release, context, pusher } satisfies CliImageSettings;
});
