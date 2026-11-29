import * as Domain from "@alchemy.run/domain";
import { toCli } from "@alchemy.run/domain/Cli";
import type * as DomainCli from "@alchemy.run/domain/Cli";
import { AuditLogsApi } from "peal-domain-audit-logs/AuditLogsApi.api";
import { ShortLinksApi } from "peal-domain-shortlinks/ShortLinksApi.api";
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
  "ChooseShortLinkDefault",
  "ShortLinkReport",
  "ShortLinkDefault.get",
  "ShortLinkClicks.get",
] as const satisfies ReadonlyArray<DomainCli.Exposable<typeof ShortLinksApi>>;

/** What `peal audit-logs` gives: the list. */
export const auditLogsCommands = ["AuditLogList"] as const satisfies ReadonlyArray<DomainCli.Exposable<typeof AuditLogsApi>>;

/** Where each domain's Api answers on the server, as peal-server mounts them. */
export const rpcPaths = { shortlinks: "/rpc/shortlinks", "audit-logs": "/rpc/audit-logs" } as const;

/**
 * The credential each call carries: for now the server's stand-in actor
 * header, from `PEAL_ACTOR` (the actor as JSON). None sends none, and the
 * server answers Unauthorized.
 */
const headers = Config.option(Config.Redacted("PEAL_ACTOR")).pipe(
  Effect.map(
    Option.match({
      onNone: () => ({}),
      onSome: (actor): Record<string, string> => ({ "x-peal-actor": Redacted.value(actor) }),
    }),
  ),
);

/** The server's address, from `PEAL_URL`. */
const url = Config.String("PEAL_URL").pipe(Config.withDefault("http://localhost:8787"));

/** Each domain's calls over that domain's Domain protocol URL. */
const over = (path: string) =>
  Layer.unwrap(
    Effect.map(url, (base) => Domain.protocolHttp(`${base}${path}`).pipe(Layer.provide(FetchHttpClient.layer))),
  );

export const shortlinks = toCli(ShortLinksApi, { name: "shortlinks", expose: shortLinksCommands, headers }).pipe(
  Command.provide(over(rpcPaths.shortlinks)),
);

export const auditLogs = toCli(AuditLogsApi, { name: "audit-logs", expose: auditLogsCommands, headers }).pipe(
  Command.provide(over(rpcPaths["audit-logs"])),
);

/** `peal`: one subcommand per domain. */
export const peal = Command.make("peal").pipe(
  Command.withDescription("Peal from a terminal: one subcommand per domain, each calling that domain's Api on the server PEAL_URL names."),
  Command.withSubcommands([shortlinks, auditLogs]),
);
