import * as Domain from "@alchemy.run/domain";
import { toCli } from "@alchemy.run/domain/Cli";
import type * as DomainCli from "@alchemy.run/domain/Cli";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import * as Command from "effect/cli/Command";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

/**
 * What a person or a script gets of the short links at a terminal: the
 * default, read and set, one link's clicks, and the report. The views'
 * `list` and `snapshot` answer the model's own events and cursors, so they
 * are left out, as the staff and internal Apis are.
 */
export const shortLinksCommands = [
  "ChooseDefault",
  "List",
  "Default.get",
  "Clicks.get",
] as const satisfies ReadonlyArray<DomainCli.Exposable<typeof ShortLinksApi>>;

/** What `peal audit-logs` gives: the list. */
export const auditLogsCommands = ["List"] as const satisfies ReadonlyArray<DomainCli.Exposable<typeof AuditLogsApi>>;

/** Where each domain's Api answers on the server, as peal-server mounts them. */
export const rpcPaths = { "short-links": "/rpc/short-links", "audit-logs": "/rpc/audit-logs" } as const;

/**
 * The credential each call carries: the API key `PEAL_API_KEY` holds, as a
 * bearer token. A key acts in its own workspace; `PEAL_WORKSPACE`, when
 * set, names it too, and the server refuses a key from another. No key
 * sends none, and the server answers Unauthorized.
 */
const headers = Effect.all({
  key: Config.option(Config.Redacted("PEAL_API_KEY")),
  workspace: Config.option(Config.String("PEAL_WORKSPACE")),
}).pipe(
  Effect.map(({ key, workspace }) => ({
    ...Option.match(key, {
      onNone: () => ({}),
      onSome: (secret): Record<string, string> => ({ authorization: `Bearer ${Redacted.value(secret)}` }),
    }),
    ...Option.match(workspace, {
      onNone: () => ({}),
      onSome: (id): Record<string, string> => ({ "peal-workspace": id }),
    }),
  })),
);

/** The server's address, from `PEAL_URL`. */
const url = Config.String("PEAL_URL").pipe(Config.withDefault("http://localhost:8787"));

/** Each domain's calls over that domain's Domain protocol URL. */
const over = (path: string) =>
  Layer.unwrap(
    Effect.map(url, (base) => Domain.protocolHttp(`${base}${path}`).pipe(Layer.provide(FetchHttpClient.layer))),
  );

export const shortLinks = toCli(ShortLinksApi, { name: "short-links", expose: shortLinksCommands, headers }).pipe(
  Command.provide(over(rpcPaths["short-links"])),
);

export const auditLogs = toCli(AuditLogsApi, { name: "audit-logs", expose: auditLogsCommands, headers }).pipe(
  Command.provide(over(rpcPaths["audit-logs"])),
);

/** `peal`: one subcommand per domain. */
export const peal = Command.make("peal").pipe(
  Command.withDescription("Peal from a terminal: one subcommand per domain, each calling that domain's Api on the server PEAL_URL names."),
  Command.withSubcommands([shortLinks, auditLogs]),
);
