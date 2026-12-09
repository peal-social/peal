import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Effect from "effect/Effect";
import {
  Domain as ResendDomain,
  type DnsRecord as ResendDnsRecord,
} from "peal-stacks-providers/Resend/Domain";
import { httpsZoneSettings } from "./Https.ts";
import type { AccountSecrets, AccountSettings } from "./Settings.ts";

/**
 * A DNS record as Peal writes them: automatic TTL, and no comment, as the
 * records made before Alchemy have none (Alchemy's default comment would
 * rewrite every one of them on adoption).
 */
export const recordDefaults = { ttl: 1, comment: "" } as const;

/**
 * Formats a TXT record's content into quoted RFC 1035 character-strings of at
 * most 255 bytes each, as Cloudflare stores and returns long TXT values
 * (such as 2048-bit DKIM keys).
 */
const formatTxtContent = (value: string): string => {
  const chunks: Array<string> = [];
  for (let i = 0; i < value.length; i += 255) {
    chunks.push(`"${value.slice(i, i + 255)}"`);
  }
  return chunks.join(" ");
};

const recordFqdn = (name: string, domain: string, subdomain: string): string => {
  if (name === "@" || name === "") return `${subdomain}.${domain}`;
  if (name === domain || name.endsWith(`.${domain}`)) return name;
  if (name === subdomain || name.endsWith(`.${subdomain}`)) return `${name}.${domain}`;
  return `${name}.${subdomain}.${domain}`;
};

const requireRecord = (
  records: ReadonlyArray<ResendDnsRecord>,
  predicate: (record: ResendDnsRecord) => boolean,
  label: string,
): ResendDnsRecord => {
  const found = records.find(predicate);
  if (found === undefined) {
    throw new Error(`Resend domain did not return the expected ${label} DNS record.`);
  }
  return found;
};

/**
 * The main zone (peal.social) and what applies to all of it. The zone
 * itself was never Peal's to make: it is looked up by name, so neither its
 * id nor the account's is written anywhere. Its settings, rulesets and
 * records are the stack's.
 *
 * What holds data or routes traffic is protected: a plan that would delete
 * or replace it fails before anything is applied.
 */
export const mainZone = (settings: AccountSettings, secrets: AccountSecrets) =>
  Effect.gen(function* () {
    const { domain } = settings;
    const zone = Cloudflare.Zone.Zone.lookup({ name: domain });
    const zoneId = zone.zoneId;

    // The domain's HTTPS, for every host name the edge proxies on it: the
    // app, the site, the docs and the blog of every environment. The uptime
    // server's records are not proxied, and Caddy gives them HTTPS of its
    // own.
    for (const [settingId, value] of Object.entries(httpsZoneSettings)) {
      yield* Cloudflare.Zone.Setting(`ZoneSetting-${settingId}`, {
        zoneId,
        settingId,
        value,
      });
    }

    // Cloudflare's normalisation of incoming URLs, its default, kept in
    // code: the edge's rules and the tunnel's routes read the path with its
    // dot segments, repeated slashes and backslashes resolved.
    yield* Cloudflare.UrlNormalization.UrlNormalization("UrlNormalization", {
      zoneId,
      scope: "incoming",
      type: "cloudflare",
    }).pipe(RemovalPolicy.protect());

    // The uptime server's records, which Cloudflare does not proxy: the
    // server and its status page answer when Cloudflare does not, and
    // Caddy's TLS-ALPN challenge reaches it. The status page's name is a
    // CNAME to the server's, so a new address changes the A and AAAA records
    // alone.
    const uptimeName = `${settings.uptime.hostname}.${domain}`;
    yield* Cloudflare.DNS.Record("UptimeA", {
      ...recordDefaults,
      zoneId,
      name: uptimeName,
      type: "A",
      content: secrets.uptimeIpv4,
      proxied: false,
    }).pipe(RemovalPolicy.protect());
    if (secrets.uptimeIpv6 !== undefined) {
      yield* Cloudflare.DNS.Record("UptimeAaaa", {
        ...recordDefaults,
        zoneId,
        name: uptimeName,
        type: "AAAA",
        content: secrets.uptimeIpv6,
        proxied: false,
      }).pipe(RemovalPolicy.protect());
    }
    yield* Cloudflare.DNS.Record("StatusCname", {
      ...recordDefaults,
      zoneId,
      name: `${settings.uptime.statusHostname}.${domain}`,
      type: "CNAME",
      content: uptimeName,
      proxied: false,
    }).pipe(RemovalPolicy.protect());

    // The domain is the handle of Peal's Bluesky account: Bluesky reads the
    // account's DID from this record.
    if (settings.blueskyDid !== undefined) {
      yield* Cloudflare.DNS.Record("BlueskyHandle", {
        ...recordDefaults,
        zoneId,
        name: `_atproto.${domain}`,
        type: "TXT",
        content: `"did=${settings.blueskyDid}"`,
        proxied: false,
      });
    }

    // What outside services read on the domain to check that Peal owns it.
    // A record's logical id is who asked, so a new text for the same
    // service updates its record in place.
    for (const [service, text] of Object.entries(settings.domainVerifications)) {
      yield* Cloudflare.DNS.Record(`DomainVerification-${service}`, {
        ...recordDefaults,
        zoneId,
        name: domain,
        type: "TXT",
        content: `"${text}"`,
        proxied: false,
      });
    }

    // Mail on the domain is handled by Google Workspace: Cloudflare Email
    // Routing stays disabled so its locked MX and SPF records do not
    // conflict with Google's.
    const emailRouting = yield* Cloudflare.Email.Routing("EmailRouting", {
      zone: { zoneId },
      enabled: false,
    });
    yield* Cloudflare.DNS.Record("MailMx", {
      ...recordDefaults,
      zoneId: emailRouting.zoneId,
      name: domain,
      type: "MX",
      content: "smtp.google.com",
      priority: 1,
    }).pipe(RemovalPolicy.protect());
    yield* Cloudflare.DNS.Record("MailSpf", {
      ...recordDefaults,
      zoneId: emailRouting.zoneId,
      name: domain,
      type: "TXT",
      content: '"v=spf1 include:_spf.google.com ~all"',
    }).pipe(RemovalPolicy.protect());
    if (settings.googleDkim !== undefined) {
      yield* Cloudflare.DNS.Record("MailDkim", {
        ...recordDefaults,
        zoneId: emailRouting.zoneId,
        name: `${settings.googleDkim.selector}._domainkey.${domain}`,
        type: "TXT",
        content: formatTxtContent(settings.googleDkim.value),
      }).pipe(RemovalPolicy.protect());
    }

    // Dedicated subdomain for marketing and changelog broadcasts
    // (`updates.<domain>`), isolating broadcast sender reputation from
    // transactional mail on the root domain. Managed as a Resend domain whose
    // DKIM and Forge SPF CNAMEs are wired straight into Cloudflare DNS.
    if (settings.broadcastMail !== undefined) {
      const { subdomain, region, dmarc } = settings.broadcastMail;
      const broadcastDomain = `${subdomain}.${domain}`;
      const resendBroadcast = yield* ResendDomain("BroadcastDomain", {
        name: broadcastDomain,
        region,
      });

      const dkim = Output.map(resendBroadcast.records, (records) =>
        requireRecord(records, (record) => record.record === "DKIM", "DKIM"),
      );
      const spfMx = Output.map(resendBroadcast.records, (records) =>
        requireRecord(
          records,
          (record) => record.record === "SPF" && record.type === "MX",
          "SPF MX",
        ),
      );
      const spfTxt = Output.map(resendBroadcast.records, (records) =>
        requireRecord(
          records,
          (record) => record.record === "SPF" && record.type === "TXT",
          "SPF TXT",
        ),
      );
      const spfRsend = Output.map(resendBroadcast.records, (records) =>
        requireRecord(
          records,
          (record) =>
            record.record === "SPF" && record.type === "CNAME" && record.name.startsWith("rsend"),
          "SPF rsend CNAME",
        ),
      );

      yield* Cloudflare.DNS.Record("BroadcastMailDkim", {
        ...recordDefaults,
        zoneId,
        name: Output.map(dkim, (record) => recordFqdn(record.name, domain, subdomain)),
        type: "TXT",
        content: Output.map(dkim, (record) => formatTxtContent(record.value)),
      });
      yield* Cloudflare.DNS.Record("BroadcastMailSpfMx", {
        ...recordDefaults,
        zoneId,
        name: Output.map(spfMx, (record) => recordFqdn(record.name, domain, subdomain)),
        type: "MX",
        content: Output.map(spfMx, (record) => record.value),
        priority: Output.map(spfMx, (record) => record.priority ?? 10),
      });
      yield* Cloudflare.DNS.Record("BroadcastMailSpfTxt", {
        ...recordDefaults,
        zoneId,
        name: Output.map(spfTxt, (record) => recordFqdn(record.name, domain, subdomain)),
        type: "TXT",
        content: Output.map(spfTxt, (record) => formatTxtContent(record.value)),
      });
      yield* Cloudflare.DNS.Record("BroadcastMailSpfRsend", {
        ...recordDefaults,
        zoneId,
        name: Output.map(spfRsend, (record) => recordFqdn(record.name, domain, subdomain)),
        type: "CNAME",
        content: Output.map(spfRsend, (record) => record.value),
      });
      yield* Cloudflare.DNS.Record("BroadcastMailDmarc", {
        ...recordDefaults,
        zoneId,
        name: `_dmarc.${broadcastDomain}`,
        type: "TXT",
        content: `"${dmarc}"`,
      });
    }

    // blog.<domain> leads to the blog at <domain>/blog, which search engines
    // index there (packages/peal-blog). The name has no origin: a proxied
    // record to an address that answers nothing (100::, the discard prefix)
    // lets the edge take the request and apply the redirect below.
    yield* Cloudflare.DNS.Record("BlogRedirectHost", {
      ...recordDefaults,
      zoneId,
      name: `blog.${domain}`,
      type: "AAAA",
      content: "100::",
      proxied: true,
    }).pipe(RemovalPolicy.protect());

    // A zone has one ruleset per phase: the zone's dynamic redirects and
    // cache rules live here, for every environment's host name on it.
    yield* Cloudflare.Ruleset.Ruleset("SiteRedirect", {
      zone,
      phase: "http_request_dynamic_redirect",
      name: "Site redirects",
      description: "Other names of the site's pages",
      rules: [
        {
          action: "redirect",
          actionParameters: {
            fromValue: {
              preserveQueryString: true,
              statusCode: 301,
              targetUrl: {
                expression: `concat("https://${domain}/blog", http.request.uri.path)`,
              },
            },
          },
          description: "blog.<domain> to the blog at <domain>/blog",
          expression: `(http.host eq "blog.${domain}")`,
        },
      ],
    }).pipe(RemovalPolicy.protect());

    // The blog's resized images, from the edge: the whole query is the
    // cache key (a custom key is not on the zone's plan), and the blog's
    // refusals (404) are never cached, so varying a parameter neither fills
    // the cache nor resizes anything. Production's name alone: the sandbox
    // is behind Access.
    yield* Cloudflare.Ruleset.Ruleset("SiteCache", {
      zone,
      phase: "http_request_cache_settings",
      name: "Site cache rules",
      description: "What the edge caches of the site's host name",
      rules: [
        {
          action: "set_cache_settings",
          actionParameters: {
            cache: true,
            edgeTtl: {
              default: settings.blogImageEdgeTtl,
              mode: "override_origin",
              statusCodeTtl: [{ statusCodeRange: { from: 300, to: 599 }, value: -1 }],
            },
          },
          description: "The blog's resized images, by their whole query",
          expression: `(http.host eq "${domain}" and http.request.uri.path eq "/blog/_image")`,
        },
        {
          action: "set_cache_settings",
          actionParameters: {
            cache: true,
            edgeTtl: {
              mode: "respect_origin",
            },
          },
          description: "The docs pages, respecting origin Cache-Control",
          expression: `(http.host eq "docs.${domain}" and not starts_with(http.request.uri.path, "/api/"))`,
        },
        {
          action: "set_cache_settings",
          actionParameters: {
            cache: true,
            edgeTtl: {
              mode: "respect_origin",
            },
          },
          description: "The public OpenAPI document, respecting origin Cache-Control",
          expression: `(http.host eq "app.${domain}" and http.request.uri.path eq "/api/v1/openapi.json")`,
        },
      ],
    }).pipe(RemovalPolicy.protect());

    return { zoneId };
  });
