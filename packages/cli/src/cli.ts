import * as DomainCli from "@alchemy.run/domain/Cli";
import { PealApi, pealCliExpose } from "@peal/domain";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

/**
 * Builds the `peal` Effect CLI directly from `PealApi` via `@alchemy.run/domain/Cli`.
 * Every subcommand, flag, `--json` payload, and schema check is generated from the Domain Api.
 */
export const makePealCli = (headers?: Headers.Input) =>
  DomainCli.toCli(PealApi, {
    description:
      "Peal CLI — social media scheduling (8 networks) and Meta/Google Ads control plane.",
    expose: pealCliExpose,
    ...(headers !== undefined ? { headers } : {}),
    name: "peal",
  });

/** Default `peal` CLI reading `PEAL_API_KEY` from the environment as a bearer token when set. */
export const pealCli = DomainCli.toCli(PealApi, {
  description: "Peal CLI — social media scheduling (8 networks) and Meta/Google Ads control plane.",
  expose: pealCliExpose,
  headers: Config.option(Config.Redacted("PEAL_API_KEY")).pipe(
    Effect.map((maybeKey): Headers.Input =>
      Option.isSome(maybeKey) ? { authorization: `Bearer ${Redacted.value(maybeKey.value)}` } : {},
    ),
  ),
  name: "peal",
});
