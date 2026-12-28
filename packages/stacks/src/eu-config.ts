import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Config from "effect/Config";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

/**
 * Canonical EU-first residency defaults for Peal Cloud managed stacks.
 * Self-hosted deployments (`docker-compose.yaml`) are 100% independent of these cloud bindings.
 */
export const PEAL_EU_RESIDENCY = {
  axiomEdgeDeployment: "cloud.eu-central-1.aws" as const,
  cloudflareJurisdiction: "eu" as const,
  cloudflareLocationHint: "weur" as const,
  posthogApiHost: "https://eu.posthog.com" as const,
  posthogHost: "https://eu.i.posthog.com" as const,
  resendRegion: "eu-west-1" as const,
  scalewayServerModel: "Start-2-L" as const,
  stripeHeadOfficeCountry: "FR" as const,
} as const;

/**
 * Remote Cloudflare state backend shared across all 4 Alchemy stacks
 * (eliminating local `.alchemy` state drift across engineers and CI runners).
 */
export const pealCloudState = () => Cloudflare.state();

/** Earlier versions of this public file generated these values for local stages, so anyone knows them. */
const PUBLISHED_STAGE_SECRET =
  /^local-.+-(?:postgres-password|better-auth-secret|encryption-key)-0123456789/u;

const makeProductionSecretSchema = (minLength: number) =>
  Schema.String.pipe(
    Schema.check(
      Schema.makeFilter((value) => {
        const trimmed = value.trim();

        if (trimmed.length < minLength) {
          return `Secret must be at least ${String(minLength)} non-whitespace characters`;
        }

        if (
          trimmed === "peal" ||
          trimmed.includes("dev-only") ||
          trimmed.includes("replace-in-production") ||
          trimmed.includes("replace-me") ||
          PUBLISHED_STAGE_SECRET.test(trimmed)
        ) {
          return "Secret must not use a development placeholder value";
        }

        return undefined;
      }),
    ),
  );

const NonEmptyTrimmedStringSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value) =>
      value.trim().length > 0 ? undefined : "Configuration value must not be empty",
    ),
  ),
);

const ALLOWED_DOCKER_SCHEMES = ["ssh://", "tcp://", "unix://"] as const;
const DEFAULT_DEV_SERVER_IMAGE = "ghcr.io/peal-social/peal:latest";
const SHA256_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/u;
const DOCKER_TAG_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/u;

const validateServerImageTagSuffix = (nameAndTag: string): string | undefined => {
  const lastSlash = nameAndTag.lastIndexOf("/");
  const tagColon = nameAndTag.indexOf(":", lastSlash + 1);

  if (tagColon === -1) {
    return nameAndTag.endsWith("/")
      ? "Production PEAL_SERVER_IMAGE repository must not end with '/'"
      : undefined;
  }

  const repoPart = nameAndTag.slice(0, tagColon);
  const tag = nameAndTag.slice(tagColon + 1);

  if (
    repoPart.length === 0 ||
    repoPart.endsWith("/") ||
    tag.length === 0 ||
    !DOCKER_TAG_PATTERN.test(tag)
  ) {
    return "Production PEAL_SERVER_IMAGE must use a valid image repository and tag";
  }

  if (tag.toLowerCase() === "latest") {
    return "Production PEAL_SERVER_IMAGE must not use the mutable :latest tag";
  }

  return undefined;
};

const ProductionServerImageSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value) => {
      const trimmed = value.trim();

      if (trimmed.length === 0) {
        return "Production PEAL_SERVER_IMAGE must not be empty";
      }

      if (/\s/u.test(trimmed)) {
        return "Production PEAL_SERVER_IMAGE must not contain whitespace";
      }

      const atIndex = trimmed.indexOf("@");

      if (atIndex !== -1) {
        const namePart = trimmed.slice(0, atIndex);
        const digestPart = trimmed.slice(atIndex + 1);

        if (namePart.length === 0 || digestPart.includes("@")) {
          return "Production PEAL_SERVER_IMAGE must be a valid <repository>@sha256:<64-hex> reference";
        }

        if (!SHA256_DIGEST_PATTERN.test(digestPart)) {
          return "Production PEAL_SERVER_IMAGE digest must be a lowercase @sha256:<64-hex> digest";
        }

        return validateServerImageTagSuffix(namePart);
      }

      const lastSlash = trimmed.lastIndexOf("/");
      const tagColon = trimmed.indexOf(":", lastSlash + 1);

      if (tagColon === -1) {
        return "Production PEAL_SERVER_IMAGE must specify an immutable @sha256:<digest> or an explicit non-latest tag";
      }

      return validateServerImageTagSuffix(trimmed);
    }),
  ),
);

const DockerHostEndpointSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value) => {
      const trimmed = value.trim();

      if (trimmed.length === 0) {
        return "Docker host endpoint must not be empty";
      }

      const rawEndpoint = trimmed.startsWith("host=") ? trimmed.slice("host=".length) : trimmed;
      const endpointPart = rawEndpoint.split(",")[0]?.trim() ?? "";

      if (!ALLOWED_DOCKER_SCHEMES.some((scheme) => endpointPart.startsWith(scheme))) {
        return "Docker host endpoint must use an ssh://, tcp://, or unix:// scheme (e.g. ssh://deploy@host)";
      }

      if (endpointPart.startsWith("ssh://")) {
        try {
          const parsed = new URL(endpointPart);

          if (parsed.hostname.length === 0) {
            return "Docker SSH host endpoint must include a hostname";
          }

          if (parsed.password.length > 0) {
            return "Docker SSH host endpoint must not embed a password (authenticate via SSH keys/agent)";
          }
        } catch {
          return "Docker SSH host endpoint must be a valid ssh:// URL";
        }
      }

      return undefined;
    }),
  ),
);

/**
 * Reads a stage secret, rejecting unset, short, or placeholder values in every stage: each stage
 * is reachable through its Cloudflare Tunnel, wherever its containers run.
 */
export const resolveStageSecret = (input: {
  readonly minLength?: number;
  readonly name: string;
}): Config.Config<Redacted.Redacted<string>> =>
  Config.schema(makeProductionSecretSchema(input.minLength ?? 32), input.name).pipe(
    Config.map((value) => Redacted.make(value.trim())),
  );

/**
 * Reads an external provider credential that is required in `prod` and optional in non-`prod` stages.
 */
export const resolveStageProviderSecret = (input: {
  readonly isProd: boolean;
  readonly name: string;
}): Config.Config<Option.Option<Redacted.Redacted<string>>> =>
  input.isProd
    ? Config.schema(NonEmptyTrimmedStringSchema, input.name).pipe(
        Config.map((value) => Option.some(Redacted.make(value.trim()))),
      )
    : optionalConfigRedacted(input.name);

export const optionalConfigString = (name: string): Config.Config<Option.Option<string>> =>
  Config.option(Config.String(name)).pipe(
    Config.map((value) =>
      Option.flatMap(value, (raw) => {
        const trimmed = raw.trim();

        return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
      }),
    ),
  );

export const optionalConfigRedacted = (
  name: string,
): Config.Config<Option.Option<Redacted.Redacted<string>>> =>
  Config.option(Config.Redacted(name)).pipe(
    Config.map((value) =>
      Option.flatMap(value, (raw) => {
        const trimmed = Redacted.value(raw).trim();

        return trimmed.length > 0 ? Option.some(Redacted.make(trimmed)) : Option.none();
      }),
    ),
  );

/**
 * Returns `true` when `raw` is a syntactically valid `https://` URL with no embedded userinfo.
 */
export const isHttpsUrlWithoutCredentials = (raw: string): boolean => {
  try {
    const parsed = new URL(raw.trim());

    return (
      parsed.protocol === "https:" && parsed.username.length === 0 && parsed.password.length === 0
    );
  } catch {
    return false;
  }
};

/**
 * Normalizes a Docker SSH host endpoint for `Docker.Context` (`host=ssh://user@host`).
 */
export const normalizeDockerSshEndpoint = (raw: string): string => {
  const trimmed = raw.trim();

  return trimmed.startsWith("host=") ? trimmed : `host=${trimmed}`;
};

/**
 * Resolves and validates a remote SSH Docker endpoint env var.
 * Fail-closed when `required` is `true`; optional otherwise, while still validating
 * scheme and absence of inline SSH passwords whenever provided.
 */
export const resolveDockerSshEndpointFor = (
  envName: string,
  required: boolean,
): Config.Config<Option.Option<string>> =>
  required
    ? Config.schema(DockerHostEndpointSchema, envName).pipe(
        Config.map((value) => Option.some(normalizeDockerSshEndpoint(value))),
      )
    : Config.option(Config.String(envName)).pipe(
        Config.flatMap((maybeRaw) => {
          const maybeEndpoint = Option.map(maybeRaw, (raw) => raw.trim()).pipe(
            Option.filter((value) => value.length > 0),
          );

          if (Option.isNone(maybeEndpoint)) {
            return Config.succeed(Option.none<string>());
          }

          return Config.schema(DockerHostEndpointSchema, envName).pipe(
            Config.map((value) => Option.some(normalizeDockerSshEndpoint(value))),
          );
        }),
      );

/**
 * Resolves and validates the remote Scaleway Start-2-L SSH Docker endpoint.
 * Fail-closed in `prod` (`PEAL_DOCKER_SSH_HOST` required); optional in non-`prod` stages,
 * and validates scheme + absence of inline SSH passwords whenever provided.
 */
export const resolveDockerSshEndpoint = (isProd: boolean): Config.Config<Option.Option<string>> =>
  resolveDockerSshEndpointFor("PEAL_DOCKER_SSH_HOST", isProd);

const makeTelegramBotTokenSchema = (envName: string) =>
  Schema.String.pipe(
    Schema.check(
      Schema.makeFilter((value) => {
        const trimmed = value.trim();

        if (trimmed.length === 0 || /[\s/?#]/u.test(trimmed)) {
          return `${envName} must be non-empty without whitespace, slashes, query, or fragment characters.`;
        }

        return undefined;
      }),
    ),
  );

const makeTelegramChatIdSchema = (envName: string) =>
  Schema.String.pipe(
    Schema.check(
      Schema.makeFilter((value) =>
        /^(?:-?\d+|@[A-Za-z0-9_]{5,})$/u.test(value.trim())
          ? undefined
          : `${envName} must be a numeric Telegram chat ID or @channel username.`,
      ),
    ),
  );

/**
 * Resolves an optional pair of Telegram bot token and chat ID environment variables.
 * Returns `None` when both are unset/blank, and fails closed when only one is set or malformed.
 */
export const resolveTelegramAlertPair = (
  botTokenEnv: string,
  chatIdEnv: string,
): Config.Config<
  Option.Option<{
    readonly botToken: Redacted.Redacted<string>;
    readonly chatId: Redacted.Redacted<string>;
  }>
> =>
  Config.all({
    botToken: Config.option(Config.Redacted(botTokenEnv)),
    chatId: Config.option(Config.Redacted(chatIdEnv)),
  }).pipe(
    Config.flatMap(({ botToken, chatId }) => {
      const hasToken = Option.isSome(
        Option.map(botToken, (raw) => Redacted.value(raw).trim()).pipe(
          Option.filter((value) => value.length > 0),
        ),
      );
      const hasChatId = Option.isSome(
        Option.map(chatId, (raw) => Redacted.value(raw).trim()).pipe(
          Option.filter((value) => value.length > 0),
        ),
      );

      if (!hasToken && !hasChatId) {
        return Config.succeed(Option.none());
      }

      return Config.all({
        botToken: Config.schema(makeTelegramBotTokenSchema(botTokenEnv), botTokenEnv).pipe(
          Config.map((value) => Redacted.make(value.trim())),
        ),
        chatId: Config.schema(makeTelegramChatIdSchema(chatIdEnv), chatIdEnv).pipe(
          Config.map((value) => Redacted.make(value.trim())),
        ),
      }).pipe(Config.map((pair) => Option.some(pair)));
    }),
  );

/**
 * Resolves and validates `PEAL_SERVER_IMAGE` for `AppStack`.
 * Fail-closed in `prod`: requires an immutable `@sha256:<64-hex>` digest or an explicit
 * non-`latest` tag (rejecting unset, untagged, or `:latest` references).
 * Non-`prod` stages preserve the `ghcr.io/peal-social/peal:latest` default when unset.
 */
export const resolveServerImage = (isProd: boolean): Config.Config<string> =>
  isProd
    ? Config.schema(ProductionServerImageSchema, "PEAL_SERVER_IMAGE").pipe(
        Config.map((value) => value.trim()),
      )
    : optionalConfigString("PEAL_SERVER_IMAGE").pipe(
        Config.map(Option.getOrElse(() => DEFAULT_DEV_SERVER_IMAGE)),
      );

const BackupImageSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter((value) =>
      /^[^\s@]+@sha256:[a-f0-9]{64}$/u.test(value.trim())
        ? undefined
        : "PEAL_BACKUP_IMAGE must be an immutable <repository>@sha256:<64-hex> reference",
    ),
  ),
);

/**
 * The published backup image that was built from the same commit as `PEAL_SERVER_IMAGE`.
 * Without one, the stack builds it on the Docker host.
 */
export const resolveBackupImage: Config.Config<Option.Option<string>> = optionalConfigString(
  "PEAL_BACKUP_IMAGE",
).pipe(
  Config.flatMap((image) =>
    Option.isNone(image)
      ? Config.succeed(Option.none<string>())
      : Config.schema(BackupImageSchema, "PEAL_BACKUP_IMAGE").pipe(
          Config.map((value) => Option.some(value.trim())),
        ),
  ),
);

/**
 * Builds a PostgreSQL connection URL with strict RFC 3986 percent-encoding on credentials
 * so special characters (`@`, `:`, `/`, `#`, `%`, `?`, `+`) never corrupt `DATABASE_URL`.
 */
export const buildPostgresUrl = (input: {
  readonly database: string;
  readonly host: string;
  readonly password: Redacted.Redacted<string>;
  readonly port?: number;
  readonly user: string;
}): Redacted.Redacted<string> => {
  const user = encodeURIComponent(input.user);
  const password = encodeURIComponent(Redacted.value(input.password));
  const database = encodeURIComponent(input.database);
  const port = input.port ?? 5432;

  return Redacted.make(`postgres://${user}:${password}@${input.host}:${String(port)}/${database}`);
};
