import * as Cloudflare from "@alchemy.run/cloudflare";
import type { Input } from "alchemy/Input";
import * as Effect from "effect/Effect";

import {
  adminRoutes,
  type Audiences,
  blogAdminPath,
  blogMediaPath,
  clientErrorsRoute,
  emailAssetsRoute,
  publicCallbackRoutes,
  type Route,
} from "./Routes.ts";
import { type EnvironmentSettings, hostOf } from "./Settings.ts";

/** The Account stack's policies the applications use. */
export interface AccountPolicies {
  readonly ownerPolicyId: Input<string>;
  readonly publicCallbacksPolicyId: Input<string>;
}

/**
 * How long the uptime server's service token is valid: a year, in hours.
 * Renewed by bumping its `clientSecretVersion`, which rotates the secret.
 */
export const uptimeTokenDuration = "8760h";

/**
 * The uptime token's secret's version: Cloudflare shows a secret only to
 * whoever creates or rotates the token, so one adopted from Pulumi had
 * none in this stack's state. Version 2 rotated it on 2026-11-30, when the
 * uptime monitor moved into a stack of its own (peal-stacks-uptime), which
 * reads it from this stack's outputs. Bump it to rotate the secret again.
 */
export const uptimeTokenVersion = 2;

/**
 * An environment's Access applications. An application's domain is how an
 * existing one is found and adopted, keeping its audience tag; Access
 * applies the application with the longer path, and the policies in their
 * order, the owner's first.
 */
export const accessApplications = (
  settings: EnvironmentSettings,
  policies: AccountPolicies
) =>
  Effect.gen(function* () {
    const { hostnames } = settings;
    const host = (label: string) => hostOf(settings, label);
    const app = host(hostnames.app);
    const title = `Peal ${settings.environment}`;

    const application = (
      id: string,
      name: string,
      uris: ReadonlyArray<string>,
      policyIds: ReadonlyArray<Input<string>>
    ) =>
      Cloudflare.Access.Application(id, {
        type: "self_hosted",
        name,
        domain: uris[0] ?? "",
        destinations: uris.map((uri) => ({ type: "public" as const, uri })),
        policies: policyIds.map((policyId, index) => ({
          id: policyId,
          precedence: index + 1,
        })),
        sessionDuration: "24h",
      });

    const uris = (routes: ReadonlyArray<Route>) =>
      routes.flatMap((route) =>
        route.prefixes.map((prefix) => `${app}/${prefix}`)
      );

    const grafana = yield* application(
      "AccessGrafana",
      `${title} Grafana`,
      [host(hostnames.grafana)],
      [policies.ownerPolicyId]
    );
    const ssh = yield* application(
      "AccessSsh",
      `${title} SSH`,
      [host(hostnames.ssh)],
      [policies.ownerPolicyId]
    );

    if (settings.behindAccess) {
      // The uptime server's checks of the app, the site, the docs and the
      // short links: a token of their own, and a Service Auth policy that
      // lets it in alone, on this application and no other.
      const uptimeToken = yield* Cloudflare.Access.ServiceToken("UptimeToken", {
        name: `${title} uptime checks`,
        duration: uptimeTokenDuration,
        clientSecretVersion: uptimeTokenVersion,
      });
      const uptimePolicy = yield* Cloudflare.Access.Policy(
        "UptimeServiceAuth",
        {
          name: `${title} uptime checks`,
          decision: "non_identity",
          include: [{ serviceToken: { tokenId: uptimeToken.serviceTokenId } }],
        }
      );

      const everything = yield* application(
        "AccessApp",
        title,
        [
          app,
          host(hostnames.site),
          host(hostnames.docs),
          // The sandbox's short links stay behind Access with the rest of
          // it: a tester signed in follows them.
          settings.shortLinkHost,
        ],
        [policies.ownerPolicyId, uptimePolicy.policyId]
      );
      yield* application(
        "AccessCallbacks",
        `${title} callbacks`,
        uris(publicCallbackRoutes),
        [policies.publicCallbacksPolicyId]
      );
      yield* application(
        "AccessClientErrors",
        `${title} client errors`,
        uris([clientErrorsRoute]),
        [policies.publicCallbacksPolicyId]
      );
      yield* application(
        "AccessEmailAssets",
        `${title} email assets`,
        uris([emailAssetsRoute]),
        [policies.publicCallbacksPolicyId]
      );

      return {
        audiences: {
          app: everything.aud,
          grafana: grafana.aud,
          ssh: ssh.aud,
        } satisfies Audiences,
        uptimeAccessToken: {
          clientId: uptimeToken.clientId,
          clientSecret: uptimeToken.clientSecret,
          expiresAt: uptimeToken.expiresAt,
        },
      };
    }

    // Production: the app, the site, the docs and the short links are
    // public, and no application covers them.
    const admin = yield* application(
      "AccessAdmin",
      `${title} admin`,
      uris(adminRoutes),
      [policies.ownerPolicyId]
    );
    // The blog's admin, whose setup is first come, first served, for the
    // team only; its media files, which its pages show, for anyone.
    const site = host(hostnames.site);
    const blog = yield* application(
      "AccessBlog",
      `${title} blog admin`,
      [`${site}/${blogAdminPath}`],
      [policies.ownerPolicyId]
    );
    yield* application(
      "AccessBlogMedia",
      `${title} blog media`,
      [`${site}/${blogMediaPath}`],
      [policies.publicCallbacksPolicyId]
    );

    return {
      audiences: {
        admin: admin.aud,
        blog: blog.aud,
        grafana: grafana.aud,
        ssh: ssh.aud,
      } satisfies Audiences,
      uptimeAccessToken: undefined,
    };
  });
