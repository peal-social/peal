import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Effect from "effect/Effect";

import { type AccountPolicies, accessApplications } from "./Access.ts";
import { buckets } from "./Buckets.ts";
import { cliHost } from "./CliHost.ts";
import { type EnvironmentSettings, hostOf } from "./Settings.ts";
import { type AccountZones, tunnel } from "./Tunnel.ts";

/** What an Environment stage reads of the Account stack. */
export type AccountRefs = AccountPolicies & AccountZones;

/**
 * The docs assistant's Turnstile widget, on the docs' host name: each
 * question is checked, beside the rate limit. An existing widget is found
 * by its name and adopted, keeping its keys.
 */
const docsWidget = (settings: EnvironmentSettings, name: string) =>
  Cloudflare.Turnstile.Widget("DocsWidget", {
    name,
    domains: [hostOf(settings, settings.hostnames.docs)],
    mode: "managed",
  }).pipe(
    Effect.map((widget) => ({
      siteKey: widget.sitekey,
      secretKey: widget.secret,
    }))
  );

/**
 * The Environment stack's program: one environment of Peal at Cloudflare.
 * It takes the stage's settings and the Account stack's outputs as
 * arguments, so `alchemy.run.ts` reads them and the tests pass synthetic
 * ones.
 */
export const environment = (
  settings: EnvironmentSettings,
  account: AccountRefs
) =>
  Effect.gen(function* () {
    const access = yield* accessApplications(settings, account);
    const { tunnelId, tunnelToken, sshTunnelId, sshTunnelToken } = yield* tunnel(
      settings,
      account,
      access.audiences
    );
    const stored = yield* buckets(settings);
    const docsTurnstile =
      settings.docsWidget === undefined
        ? undefined
        : yield* docsWidget(settings, settings.docsWidget);
    if (settings.cliHost !== undefined) {
      yield* cliHost(settings, settings.cliHost, account.zoneId);
    }

    return {
      tunnelId,
      tunnelToken,
      // SSH's own tunnel, whose token its connector runs from (`SshConnector.ts`).
      sshTunnelId,
      sshTunnelToken,
      accessAud: access.audiences,
      ...stored,
      uptimeAccessToken: access.uptimeAccessToken,
      docsTurnstile,
    };
  });
