import * as Cloudflare from "@alchemy.run/cloudflare";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Effect from "effect/Effect";

import { linkZoneSettings } from "./Https.ts";
import { recordDefaults } from "./MainZone.ts";
import type { AccountSettings } from "./Settings.ts";

/**
 * The paths the rewrite turns into /api/l/<path>: all but the bare domain,
 * Cloudflare's own under /cdn-cgi/ (Access's sign-in callback, the
 * challenge platform's scripts), which the rules see as any other path, and
 * a path that is /api/l/ already, so the rule never applies twice (Access
 * may send a tester back from its sign-in to the rewritten path).
 */
export const linkRewriteExpression =
  '(http.request.uri.path ne "/" and not starts_with(http.request.uri.path, "/cdn-cgi/") and not starts_with(http.request.uri.path, "/api/l/"))';

/**
 * The prefix the rewrite puts before a short link's code: the server's
 * redirect route, which the tunnel's routes (Routes.ts in the Environment
 * stack) let through with a code alone.
 */
export const linkRoutePrefix = "/api/l";

/**
 * The short-link domain (peal.link): a zone of its own, so a platform that
 * frowns on a host that redirects marks it and never the host people sign
 * in at. Every environment's short-link host name is on it (each
 * Environment stage makes its record, to its tunnel), so what applies to
 * the whole zone is here:
 *
 * - the zone, which Cloudflare Registrar made: adopted, never made again,
 *   and protected;
 * - DNSSEC, whose DS record Cloudflare Registrar publishes by itself;
 * - HTTPS and the origin's certificate checked, and the normalisation of
 *   incoming URLs, so the server gets /api/l/ and whatever follows, never a
 *   path that climbs out of it;
 * - mail: the domain sends and receives none, which a null MX (RFC 7505),
 *   an SPF record that allows no sender and a DMARC policy that rejects
 *   everything say;
 * - routing: the bare domain sends visitors to the site, with a 302 so
 *   browsers keep nothing should it get a page of its own; every other path
 *   is rewritten from /<code> to /api/l/<code>.
 */
export const linkZone = (settings: AccountSettings) =>
  Effect.gen(function* () {
    const { domain, linkDomain } = settings;

    const zone = yield* Cloudflare.Zone.Zone("LinkZone", {
      name: linkDomain,
      type: "full",
    }).pipe(RemovalPolicy.protect());
    const zoneId = zone.zoneId;

    yield* Cloudflare.DNS.Dnssec("LinkDnssec", {
      zoneId,
      status: "active",
    }).pipe(RemovalPolicy.protect());

    for (const [settingId, value] of Object.entries(linkZoneSettings)) {
      yield* Cloudflare.Zone.Setting(`LinkSetting-${settingId}`, {
        zoneId,
        settingId,
        value,
      });
    }

    yield* Cloudflare.UrlNormalization.UrlNormalization(
      "LinkUrlNormalization",
      {
        zoneId,
        scope: "incoming",
        type: "cloudflare",
      }
    ).pipe(RemovalPolicy.protect());

    yield* Cloudflare.DNS.Record("LinkMailNullMx", {
      ...recordDefaults,
      zoneId,
      name: linkDomain,
      type: "MX",
      content: ".",
      priority: 0,
    });
    yield* Cloudflare.DNS.Record("LinkMailSpf", {
      ...recordDefaults,
      zoneId,
      name: linkDomain,
      type: "TXT",
      content: '"v=spf1 -all"',
    });
    yield* Cloudflare.DNS.Record("LinkMailDmarc", {
      ...recordDefaults,
      zoneId,
      name: `_dmarc.${linkDomain}`,
      type: "TXT",
      content: '"v=DMARC1; p=reject; sp=reject; adkim=s; aspf=s"',
    });

    yield* Cloudflare.Ruleset.Ruleset("LinkRedirect", {
      zone,
      phase: "http_request_dynamic_redirect",
      name: "Short-link domain redirects",
      description: "The bare short-link domain leads to the site",
      rules: [
        {
          action: "redirect",
          actionParameters: {
            fromValue: {
              preserveQueryString: false,
              statusCode: 302,
              targetUrl: { value: `https://${domain}/` },
            },
          },
          description: "The bare domain to the site",
          expression: `(http.host eq "${linkDomain}" and http.request.uri.path eq "/")`,
        },
      ],
    }).pipe(RemovalPolicy.protect());

    yield* Cloudflare.Ruleset.Ruleset("LinkRewrite", {
      zone,
      phase: "http_request_transform",
      name: "Short-link domain rewrites",
      description: "A short link's path, to the server's redirect route",
      rules: [
        {
          action: "rewrite",
          actionParameters: {
            uri: {
              path: {
                expression: `concat("${linkRoutePrefix}", http.request.uri.path)`,
              },
            },
          },
          description: "/<code> to /api/l/<code>",
          expression: linkRewriteExpression,
        },
      ],
    }).pipe(RemovalPolicy.protect());

    return { linkZoneId: zoneId };
  });
