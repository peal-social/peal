import * as Cloudflare from "@alchemy.run/cloudflare";
import type { Input } from "alchemy/Input";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Effect from "effect/Effect";

import { type Audiences, ingressRules } from "./Routes.ts";
import { type EnvironmentSettings, hostnameKeys, hostOf } from "./Settings.ts";

/** The Account stack's zones the tunnel's host names go on. */
export interface AccountZones {
  readonly zoneId: Input<string>;
  readonly linkZoneId: Input<string>;
}

/**
 * The environment's tunnel, the host names that point to it, and its
 * routes. The tunnel is declared remotely managed, its target; while
 * `tunnelIngress` is `local`, its routes stay in the connector's own file,
 * and this stack writes none (Settings.ts).
 */
export const tunnel = (
  settings: EnvironmentSettings,
  zones: AccountZones,
  audiences: Audiences
) =>
  Effect.gen(function* () {
    const tunnel = yield* Cloudflare.Tunnel.Tunnel("Tunnel", {
      name: `peal-${settings.environment}`,
      configSrc: "cloudflare",
    }).pipe(RemovalPolicy.protect());

    const target = Output.interpolate`${tunnel.tunnelId}.cfargotunnel.com`;
    const toTunnel = (id: string, name: string, zoneId: Input<string>) =>
      Cloudflare.DNS.Record(id, {
        zoneId,
        name,
        type: "CNAME",
        content: target,
        proxied: true,
        ttl: 1,
        comment: "",
      }).pipe(RemovalPolicy.protect());

    // `@` is the bare domain, which Cloudflare flattens as a proxied CNAME.
    for (const key of hostnameKeys) {
      yield* toTunnel(
        `Hostname-${key}`,
        hostOf(settings, settings.hostnames[key]),
        zones.zoneId
      );
    }
    // Short links are on a zone of their own, whose rules rewrite /<code>
    // to the server's /api/l/<code> on the way.
    yield* toTunnel(
      "Hostname-short-links",
      settings.shortLinkHost,
      zones.linkZoneId
    );

    if (settings.tunnelIngress === "remote") {
      yield* Cloudflare.Tunnel.Configuration("TunnelRoutes", {
        tunnelId: tunnel.tunnelId,
        ingress: ingressRules(settings, audiences),
        catchAllService: "http_status:404",
      });
    }

    return { tunnelId: tunnel.tunnelId, tunnelToken: tunnel.token };
  });
