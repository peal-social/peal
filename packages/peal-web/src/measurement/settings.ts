import { Config, Effect, Option, Schema } from "effect";

import { relayConfig } from "./relay.ts";

// Whether the web app measures its use for a person, and how, read from
// the web app's own settings: the server on the domain models answers
// nothing of it (no `browserAnalytics` in a session, no place to keep a
// person's choice; MIGRATION.md in this folder). The same names as the
// server's product analytics: PEAL_POSTHOG_WEB and PEAL_POSTHOG_KEY (the
// relay's, `relayConfig`), PEAL_POSTHOG_ENVIRONMENT and
// PEAL_POSTHOG_EXCLUDED_IDS.

/** What a person chooses: whether their use is linked to their account and recorded. */
export type MeasurementChoice = "granted" | "refused";

/** What the page's measurement is handed, where the web app measures. */
export interface MeasurementSettings {
  /** The product analytics project's token: public by design. */
  readonly token: string;
  /** The `environment` of every event. */
  readonly environment: string;
  /** The person's choice; `undecided` while nothing keeps one. */
  readonly consent: "granted" | "refused" | "undecided";
  /** When the choice was made, an ISO instant; none while undecided. */
  readonly decidedAt: string | null;
  /** The workspaces whose pages are measured nothing of. */
  readonly excludedWorkspaceIds: readonly string[];
}

/** The web app's own measurement settings, none while it measures nothing. */
export interface WebMeasurement {
  readonly token: string;
  readonly environment: string;
  /** User and workspace ids nothing is measured about. */
  readonly excluded: readonly string[];
}

const EnvironmentSchema = Schema.Trim.check(
  Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/u, {
    expected: "lower-case letters, digits and dashes",
  })
);

const environmentConfig = Config.String("NODE_ENV").pipe(
  Config.withDefault("development"),
  Config.flatMap((nodeEnv) =>
    Config.schema(EnvironmentSchema, "PEAL_POSTHOG_ENVIRONMENT").pipe(
      Config.withDefault(
        nodeEnv === "production" ? "production" : "development"
      )
    )
  )
);

const excludedConfig = Config.String("PEAL_POSTHOG_EXCLUDED_IDS").pipe(
  Config.withDefault(""),
  Config.map((listed) =>
    listed
      .split(",")
      .map((id) => id.trim())
      .filter((id) => id !== "")
  )
);

/**
 * The web app's measurement, read per request: none while PEAL_POSTHOG_WEB
 * is off, the relay's token otherwise, with the environment and the ids
 * excluded.
 */
export const webMeasurementConfig: Config.Config<WebMeasurement | null> =
  Config.all({
    environment: environmentConfig,
    excluded: excludedConfig,
    target: relayConfig,
  }).pipe(
    Config.map(({ environment, excluded, target }) =>
      Option.match(target, {
        onNone: () => null,
        onSome: ({ token }) => ({ environment, excluded, token }),
      })
    )
  );

/**
 * What a person's pages are measured with: none where the web app
 * measures nothing, for staff acting as them, and for a person excluded;
 * otherwise undecided, as nothing keeps their choice yet, and the
 * workspaces excluded.
 */
export const measurementOf = (
  web: WebMeasurement | null,
  person: {
    readonly impersonatedBy: string | null;
    readonly userId: string;
    /** The person's choice that still stands, as the server keeps it (`GET /api/me`); none to ask. */
    readonly choice?: {
      readonly choice: "granted" | "refused";
      readonly decidedAt: string;
    } | null;
  }
): MeasurementSettings | null =>
  web === null ||
  person.impersonatedBy !== null ||
  web.excluded.includes(person.userId)
    ? null
    : {
        consent: person.choice?.choice ?? "undecided",
        decidedAt: person.choice?.decidedAt ?? null,
        environment: web.environment,
        // Ids are told apart by their shape alone: a workspace's never
        // is a person's, so the list holds both.
        excludedWorkspaceIds: web.excluded,
        token: web.token,
      };

/**
 * For Server Components: the web app's measurement settings, none when
 * they cannot be read, which is logged: a page never fails for them.
 */
export const webMeasurement = async (): Promise<WebMeasurement | null> =>
  await Effect.runPromise(
    Effect.gen(function* readWebMeasurement() {
      return yield* webMeasurementConfig;
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning(
          "The web app's measurement settings could not be read",
          cause
        ).pipe(Effect.as(null))
      )
    )
  );
