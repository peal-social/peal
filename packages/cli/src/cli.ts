import * as DomainCli from "@alchemy.run/domain/Cli";
import { PealApi, pealCliExpose } from "@peal/domain";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

/** Deterministic exit codes for scripting & CI automation in `@peal-social/cli`. */
export const PEAL_CLI_EXIT_CODES = {
  AUTH: 3,
  ERROR: 1,
  HUMAN_APPROVAL_REQUIRED: 4,
  OK: 0,
  RATE_LIMITED: 5,
  VALIDATION: 2,
} as const;

export type PealCliExitCode = (typeof PEAL_CLI_EXIT_CODES)[keyof typeof PEAL_CLI_EXIT_CODES];

/** Maps a CLI failure reason into its deterministic scripting exit code (`1..5`). */
export const classifyCliExitCode = (message: string): PealCliExitCode => {
  const upper = message.toUpperCase();
  if (upper.includes("HUMAN_SESSION_REQUIRED") || upper.includes("HUMANSESSIONREQUIRED")) {
    return PEAL_CLI_EXIT_CODES.HUMAN_APPROVAL_REQUIRED;
  }
  if (upper.includes("RATE_LIMITED") || upper.includes("429") || upper.includes("TOO MANY")) {
    return PEAL_CLI_EXIT_CODES.RATE_LIMITED;
  }
  if (
    upper.includes("NOTSIGNEDIN") ||
    upper.includes("UNAUTHORIZED") ||
    upper.includes("FORBIDDEN")
  ) {
    return PEAL_CLI_EXIT_CODES.AUTH;
  }
  if (
    upper.includes("VALIDATION") ||
    upper.includes("INVALID") ||
    upper.includes("TEXT_TOO_LONG")
  ) {
    return PEAL_CLI_EXIT_CODES.VALIDATION;
  }

  return PEAL_CLI_EXIT_CODES.ERROR;
};

/**
 * Builds the `peal` Effect CLI directly from `PealApi` via `@alchemy.run/domain/Cli`.
 * Every subcommand, flag, `--json` payload, and schema check is generated from the Domain Api.
 */
export const makePealCli = (headers?: Headers.Input) =>
  DomainCli.toCli(PealApi, {
    description:
      "Peal CLI — social media scheduling (8 networks) and paid ads control plane (Meta, Google, TikTok, X).",
    expose: pealCliExpose,
    ...(headers !== undefined ? { headers } : {}),
    name: "peal",
  });

/** Default `peal` CLI reading `PEAL_API_KEY` and optional `PEAL_WORKSPACE_ID` from the environment. */
export const pealCli = DomainCli.toCli(PealApi, {
  description:
    "Peal CLI — social media scheduling (8 networks) and paid ads control plane (Meta, Google, TikTok, X).",
  expose: pealCliExpose,
  headers: Effect.gen(function* () {
    const maybeKey = yield* Config.option(Config.Redacted("PEAL_API_KEY"));
    const maybeWorkspace = yield* Config.option(Config.String("PEAL_WORKSPACE_ID"));
    const authToken = Option.isSome(maybeKey) ? Redacted.value(maybeKey.value).trim() : "";
    const workspaceId = Option.isSome(maybeWorkspace) ? maybeWorkspace.value.trim() : "";

    return {
      ...(authToken.length > 0 ? { authorization: `Bearer ${authToken}` } : {}),
      ...(workspaceId.length > 0 ? { "x-peal-workspace-id": workspaceId } : {}),
    };
  }),
  name: "peal",
});
