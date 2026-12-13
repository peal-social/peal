import * as Cloudflare from "@alchemy.run/cloudflare";
import type { Input } from "alchemy/Input";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Effect from "effect/Effect";
import { type Audiences, ingressRules, sshIngressRules } from "./Routes.ts";
import { type EnvironmentSettings, hostnameKeys, hostOf } from "./Settings.ts";

/** The Account stack's zones the tunnel's host names go on. */
export interface AccountZones {
  readonly zoneId: Input<string>;
  readonly linkZoneId: Input<string>;
}

/**
 * SSH's own tunnel, where the settings want one (`sshTunnel`): remotely
 * managed from the start, with the SSH name's route alone, protected like
 * the main one. Its connector is a container on the host's network, run
 * from its token alone by this stack (`SshConnector.ts`), never the App
 * stack's: a deploy runs over this SSH.
 */
const sshTunnel = (settings: EnvironmentSettings, audiences: Audiences) =>
  Effect.gen(function* () {
    const tunnel = yield* Cloudflare.Tunnel.Tunnel("SshTunnel", {
      name: `peal-${settings.environment}-ssh`,
      configSrc: "cloudflare",
    }).pipe(RemovalPolicy.protect());
    yield* Cloudflare.Tunnel.Configuration("SshTunnelRoutes", {
      tunnelId: tunnel.tunnelId,
      ingress: sshIngressRules(settings, audiences),
      catchAllService: "http_status:404",
    });

    return tunnel;
  });

/**
 * The environment's tunnel, the host names that point to it, and its
 * routes, at Cloudflare: the connector runs from the token alone (the App
 * stack's `Tunnel` service). Where `sshTunnel` is not
 * `none`, SSH's own tunnel too, and once it is `serving`, the SSH name
 * points at it.
 */
export const tunnel = (settings: EnvironmentSettings, zones: AccountZones, audiences: Audiences) =>
  Effect.gen(function* () {
    const tunnel = yield* Cloudflare.Tunnel.Tunnel("Tunnel", {
      name: `peal-${settings.environment}`,
      configSrc: "cloudflare",
    }).pipe(RemovalPolicy.protect());
    const ssh = settings.sshTunnel === "none" ? undefined : yield* sshTunnel(settings, audiences);

    const targetOf = (tunnelId: Input<string>) => Output.interpolate`${tunnelId}.cfargotunnel.com`;
    const target = targetOf(tunnel.tunnelId);
    const toTunnel = (
      id: string,
      name: string,
      zoneId: Input<string>,
      content: Input<string> = target,
    ) =>
      Cloudflare.DNS.Record(id, {
        zoneId,
        name,
        type: "CNAME",
        content,
        proxied: true,
        ttl: 1,
        comment: "",
      }).pipe(RemovalPolicy.protect());

    const toWorkersOrigin = (id: string, name: string, zoneId: Input<string>) =>
      Cloudflare.DNS.Record(id, {
        zoneId,
        name,
        type: "AAAA",
        content: "100::",
        proxied: true,
        ttl: 1,
        comment: "",
      }).pipe(RemovalPolicy.protect());

    // `site` and `docs` are served by Cloudflare Workers Routes (`stages/sites`)
    // via proxied originless `AAAA 100::` DNS records (updating the existing
    // protected records in place); `app` and `ssh` stay Tunnel CNAMEs.
    for (const key of hostnameKeys) {
      const fqdn = hostOf(settings, settings.hostnames[key]);
      if (key === "site" || key === "docs") {
        yield* toWorkersOrigin(`Hostname-${key}`, fqdn, zones.zoneId);
      } else {
        yield* toTunnel(
          `Hostname-${key}`,
          fqdn,
          zones.zoneId,
          key === "ssh" && ssh !== undefined && settings.sshTunnel === "serving"
            ? targetOf(ssh.tunnelId)
            : target,
        );
      }
    }
    // Retired host names, unprotected for the one deploy before the next
    // deletes them (`retiredHostnames`).
    for (const [key, label] of Object.entries(settings.retiredHostnames)) {
      yield* Cloudflare.DNS.Record(`Hostname-${key}`, {
        zoneId: zones.zoneId,
        name: hostOf(settings, label),
        type: "CNAME",
        content: target,
        proxied: true,
        ttl: 1,
        comment: "",
      }).pipe(RemovalPolicy.destroy());
    }
    // Short links are on a zone of their own, whose rules rewrite /<code>
    // to the server's /api/l/<code> on the way.
    yield* toTunnel("Hostname-short-links", settings.shortLinkHost, zones.linkZoneId);

    yield* Cloudflare.Tunnel.Configuration("TunnelRoutes", {
      tunnelId: tunnel.tunnelId,
      ingress: ingressRules(settings, audiences),
      catchAllService: "http_status:404",
    });

    return {
      tunnelId: tunnel.tunnelId,
      tunnelToken: tunnel.token,
      sshTunnelId: ssh?.tunnelId,
      sshTunnelToken: ssh?.token,
    };
  });
