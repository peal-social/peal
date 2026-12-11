import * as Config from "effect/Config";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

/** Where PostHog's EU Cloud takes events. */
export const defaultHost = "https://eu.i.posthog.com";

/** Where PostHog's EU Cloud deletes persons. */
export const defaultAppHost = "https://eu.posthog.com";

/** What deleting persons at PostHog needs; without it, erasures are logged for the operator. */
export interface Erasure {
  /** The project's numeric id. */
  readonly projectId: string;
  /** A personal API key with `person:write` and `query:read` on the project. */
  readonly personalKey: Redacted.Redacted<string>;
  /** Where persons are deleted, without a trailing slash. */
  readonly appHost: string;
}

/** Product analytics, sent to a PostHog project. */
export interface ProductAnalyticsSettings {
  /** The project's token (`phc_…`). */
  readonly key: Redacted.Redacted<string>;
  /** Where events go, without a trailing slash. */
  readonly host: string;
  /** The `environment` property of every event. */
  readonly environment: string;
  /** The `service` property of every event (defaults to `OTEL_SERVICE_NAME` or `peal-server`). */
  readonly service?: string;
  readonly erasure: Option.Option<Erasure>;
  /** Users and workspaces nothing is ever sent about, by id. */
  readonly excluded: ReadonlySet<string>;
}

const optional = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Config.map(Option.map((value) => value.trim())),
    Config.map(Option.filter((value) => value !== "")),
  );

const loopback: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

// https, or http on this machine (tests, a local instance), with no
// credentials, query or fragment.
const Host = Schema.Trim.check(
  Schema.makeFilter(
    (text: string) => {
      const url = URL.parse(text);
      return (
        url !== null &&
        (url.protocol === "https:" || (url.protocol === "http:" && loopback.has(url.hostname))) &&
        url.username === "" &&
        url.password === "" &&
        url.search === "" &&
        url.hash === ""
      );
    },
    { expected: "an https URL without a query or fragment (http only on a loopback host)" },
  ),
);

const host = (name: string, byDefault: string) =>
  Config.schema(Host, name).pipe(
    Config.withDefault(byDefault),
    Config.map((url) => url.replace(/\/+$/u, "")),
  );

const Environment = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,31}$/u));

const ProjectId = Schema.String.check(Schema.isPattern(/^\d{1,20}$/u));

const environment = Config.String("NODE_ENV").pipe(
  Config.withDefault("development"),
  Config.flatMap((nodeEnv) =>
    Config.schema(Environment, "PEAL_POSTHOG_ENVIRONMENT").pipe(
      Config.withDefault(nodeEnv === "production" ? "production" : "development"),
    ),
  ),
);

// The personal key and the project's id go together: one without the other stops the server.
const erasure = Config.all({
  personalKey: optional("PEAL_POSTHOG_PERSONAL_API_KEY"),
  projectId: Config.option(Config.schema(ProjectId, "PEAL_POSTHOG_PROJECT_ID")),
}).pipe(
  Config.flatMap(({ personalKey, projectId }) => {
    if (Option.isSome(personalKey) && Option.isSome(projectId)) {
      return host("PEAL_POSTHOG_APP_HOST", defaultAppHost).pipe(
        Config.map((appHost) =>
          Option.some<Erasure>({
            appHost,
            personalKey: Redacted.make(personalKey.value),
            projectId: projectId.value,
          }),
        ),
      );
    }
    if (Option.isSome(personalKey)) {
      return Config.schema(ProjectId, "PEAL_POSTHOG_PROJECT_ID").pipe(
        Config.map(() => Option.none<Erasure>()),
      );
    }
    if (Option.isSome(projectId)) {
      return Config.NonEmptyString("PEAL_POSTHOG_PERSONAL_API_KEY").pipe(
        Config.map(() => Option.none<Erasure>()),
      );
    }
    return Config.succeed(Option.none<Erasure>());
  }),
);

const excluded = optional("PEAL_POSTHOG_EXCLUDED_IDS").pipe(
  Config.map(
    (ids): ReadonlySet<string> =>
      new Set(
        Option.match(ids, {
          onNone: () => [],
          onSome: (text) =>
            text
              .split(",")
              .map((id) => id.trim())
              .filter((id) => id !== ""),
        }),
      ),
  ),
);

/**
 * Product analytics, when `PEAL_POSTHOG_KEY` is set; off, and nothing else
 * read, when it is unset or empty:
 *
 * | Name | What | Default |
 * | --- | --- | --- |
 * | `PEAL_POSTHOG_KEY` | the project's token (`phc_…`) | unset: off |
 * | `PEAL_POSTHOG_HOST` | where events go | `https://eu.i.posthog.com` |
 * | `PEAL_POSTHOG_ENVIRONMENT` | the `environment` of every event | `production` under `NODE_ENV=production`, else `development` |
 * | `PEAL_POSTHOG_PERSONAL_API_KEY`, `PEAL_POSTHOG_PROJECT_ID` | together: a personal key with `person:write` and `query:read` and the project's id, so erasures delete persons and daily billing reconciliation queries PostHog | unset: erasures logged for the operator; reconciliation skipped |
 * | `PEAL_POSTHOG_APP_HOST` | where persons are deleted | `https://eu.posthog.com` |
 * | `PEAL_POSTHOG_EXCLUDED_IDS` | user and workspace ids, comma-separated, nothing is sent about | none |
 */
export const ProductAnalyticsSettings: Config.Config<Option.Option<ProductAnalyticsSettings>> =
  optional("PEAL_POSTHOG_KEY").pipe(
    Config.flatMap(
      Option.match({
        onNone: () => Config.succeed(Option.none<ProductAnalyticsSettings>()),
        onSome: (key) =>
          Config.all({
            host: host("PEAL_POSTHOG_HOST", defaultHost),
            environment,
            service: optional("OTEL_SERVICE_NAME").pipe(
              Config.map((value) => Option.getOrElse(value, () => "peal-server")),
            ),
            erasure,
            excluded,
          }).pipe(
            Config.map((settings) =>
              Option.some<ProductAnalyticsSettings>({ ...settings, key: Redacted.make(key) }),
            ),
          ),
      }),
    ),
  );
