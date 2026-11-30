import type { Recorded } from "../src/Recording.ts";

/**
 * Every resource the Account stack makes, as the engine records it for the
 * synthetic secrets of Account.test.ts: its type, its logical id (what the
 * state knows it by), its props and its removal policy. It holds what the
 * Pulumi project's account stack made, by the same names at Cloudflare and
 * with the same settings. Change it only with a change the account is
 * meant to take.
 */
export const accountResources: ReadonlyArray<Recorded> = [
  {
    type: "Cloudflare.Zone.Setting",
    id: "ZoneSetting-always_use_https",
    props: {
      zoneId: "lookup-Zone-peal.social-zone-id",
      settingId: "always_use_https",
      value: "on",
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Zone.Setting",
    id: "ZoneSetting-min_tls_version",
    props: {
      zoneId: "lookup-Zone-peal.social-zone-id",
      settingId: "min_tls_version",
      value: "1.2",
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Zone.Setting",
    id: "ZoneSetting-security_header",
    props: {
      zoneId: "lookup-Zone-peal.social-zone-id",
      settingId: "security_header",
      value: {
        strict_transport_security: {
          enabled: true,
          include_subdomains: true,
          max_age: 63072000,
          nosniff: true,
          preload: false,
        },
      },
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.UrlNormalization.UrlNormalization",
    id: "UrlNormalization",
    props: {
      zoneId: "lookup-Zone-peal.social-zone-id",
      scope: "incoming",
      type: "cloudflare",
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.DNS.Record",
    id: "UptimeA",
    props: {
      ttl: 1,
      comment: "",
      zoneId: "lookup-Zone-peal.social-zone-id",
      name: "uptime.peal.social",
      type: "A",
      content: "192.0.2.10",
      proxied: false,
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.DNS.Record",
    id: "UptimeAaaa",
    props: {
      ttl: 1,
      comment: "",
      zoneId: "lookup-Zone-peal.social-zone-id",
      name: "uptime.peal.social",
      type: "AAAA",
      content: "2001:db8::10",
      proxied: false,
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.DNS.Record",
    id: "StatusCname",
    props: {
      ttl: 1,
      comment: "",
      zoneId: "lookup-Zone-peal.social-zone-id",
      name: "status.peal.social",
      type: "CNAME",
      content: "uptime.peal.social",
      proxied: false,
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.DNS.Record",
    id: "BlueskyHandle",
    props: {
      ttl: 1,
      comment: "",
      zoneId: "lookup-Zone-peal.social-zone-id",
      name: "_atproto.peal.social",
      type: "TXT",
      content: '"did=did:plc:jttprfxjasemw7ebuk7g4pp4"',
      proxied: false,
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.DNS.Record",
    id: "DomainVerification-google",
    props: {
      ttl: 1,
      comment: "",
      zoneId: "lookup-Zone-peal.social-zone-id",
      name: "peal.social",
      type: "TXT",
      content:
        '"google-site-verification=0gyfRTApb84oQ70oMMZwW_NdQOU15S0fvTqQ8Xl0pOs"',
      proxied: false,
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.DNS.Record",
    id: "DomainVerification-tiktok",
    props: {
      ttl: 1,
      comment: "",
      zoneId: "lookup-Zone-peal.social-zone-id",
      name: "peal.social",
      type: "TXT",
      content:
        '"tiktok-developers-site-verification=uaLiK7ir8LCIzfP1Q6gwHzDtMsCn2L8x"',
      proxied: false,
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.DNS.Record",
    id: "BlogRedirectHost",
    props: {
      ttl: 1,
      comment: "",
      zoneId: "lookup-Zone-peal.social-zone-id",
      name: "blog.peal.social",
      type: "AAAA",
      content: "100::",
      proxied: true,
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.Ruleset.Ruleset",
    id: "SiteRedirect",
    props: {
      zone: {
        name: "peal.social",
        zoneId: "lookup-Zone-peal.social-zone-id",
        accountId: "account-synthetic",
      },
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
                expression:
                  'concat("https://peal.social/blog", http.request.uri.path)',
              },
            },
          },
          description: "blog.<domain> to the blog at <domain>/blog",
          expression: '(http.host eq "blog.peal.social")',
        },
      ],
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.Ruleset.Ruleset",
    id: "SiteCache",
    props: {
      zone: {
        name: "peal.social",
        zoneId: "lookup-Zone-peal.social-zone-id",
        accountId: "account-synthetic",
      },
      phase: "http_request_cache_settings",
      name: "Site cache rules",
      description: "What the edge caches of the site's host name",
      rules: [
        {
          action: "set_cache_settings",
          actionParameters: {
            cache: true,
            edgeTtl: {
              default: 86400,
              mode: "override_origin",
              statusCodeTtl: [
                {
                  statusCodeRange: {
                    from: 300,
                    to: 599,
                  },
                  value: -1,
                },
              ],
            },
          },
          description: "The blog's resized images, by their whole query",
          expression:
            '(http.host eq "peal.social" and http.request.uri.path eq "/blog/_image")',
        },
      ],
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.Zone.Zone",
    id: "LinkZone",
    props: {
      name: "peal.link",
      type: "full",
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.DNS.Dnssec",
    id: "LinkDnssec",
    props: {
      zoneId: "LinkZone-zone-id",
      status: "active",
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.Zone.Setting",
    id: "LinkSetting-always_use_https",
    props: {
      zoneId: "LinkZone-zone-id",
      settingId: "always_use_https",
      value: "on",
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Zone.Setting",
    id: "LinkSetting-min_tls_version",
    props: {
      zoneId: "LinkZone-zone-id",
      settingId: "min_tls_version",
      value: "1.2",
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Zone.Setting",
    id: "LinkSetting-security_header",
    props: {
      zoneId: "LinkZone-zone-id",
      settingId: "security_header",
      value: {
        strict_transport_security: {
          enabled: true,
          include_subdomains: true,
          max_age: 63072000,
          nosniff: true,
          preload: false,
        },
      },
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Zone.Setting",
    id: "LinkSetting-ssl",
    props: {
      zoneId: "LinkZone-zone-id",
      settingId: "ssl",
      value: "strict",
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.UrlNormalization.UrlNormalization",
    id: "LinkUrlNormalization",
    props: {
      zoneId: "LinkZone-zone-id",
      scope: "incoming",
      type: "cloudflare",
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.DNS.Record",
    id: "LinkMailNullMx",
    props: {
      ttl: 1,
      comment: "",
      zoneId: "LinkZone-zone-id",
      name: "peal.link",
      type: "MX",
      content: ".",
      priority: 0,
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.DNS.Record",
    id: "LinkMailSpf",
    props: {
      ttl: 1,
      comment: "",
      zoneId: "LinkZone-zone-id",
      name: "peal.link",
      type: "TXT",
      content: '"v=spf1 -all"',
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.DNS.Record",
    id: "LinkMailDmarc",
    props: {
      ttl: 1,
      comment: "",
      zoneId: "LinkZone-zone-id",
      name: "_dmarc.peal.link",
      type: "TXT",
      content: '"v=DMARC1; p=reject; sp=reject; adkim=s; aspf=s"',
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Ruleset.Ruleset",
    id: "LinkRedirect",
    props: {
      zone: {
        name: "peal.link",
        type: "full",
        zoneId: "LinkZone-zone-id",
        accountId: "account-synthetic",
      },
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
              targetUrl: {
                value: "https://peal.social/",
              },
            },
          },
          description: "The bare domain to the site",
          expression:
            '(http.host eq "peal.link" and http.request.uri.path eq "/")',
        },
      ],
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.Ruleset.Ruleset",
    id: "LinkRewrite",
    props: {
      zone: {
        name: "peal.link",
        type: "full",
        zoneId: "LinkZone-zone-id",
        accountId: "account-synthetic",
      },
      phase: "http_request_transform",
      name: "Short-link domain rewrites",
      description: "A short link's path, to the server's redirect route",
      rules: [
        {
          action: "rewrite",
          actionParameters: {
            uri: {
              path: {
                expression: 'concat("/api/l", http.request.uri.path)',
              },
            },
          },
          description: "/<code> to /api/l/<code>",
          expression:
            '(http.request.uri.path ne "/" and not starts_with(http.request.uri.path, "/cdn-cgi/") and not starts_with(http.request.uri.path, "/api/l/"))',
        },
      ],
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.Access.Policy",
    id: "OwnerOnly",
    props: {
      name: "Maxime only",
      decision: "allow",
      include: [
        {
          email: {
            email: "owner@example.test",
          },
        },
      ],
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.Access.Policy",
    id: "PublicCallbacks",
    props: {
      name: "Public callbacks",
      decision: "bypass",
      include: [
        {
          everyone: {},
        },
      ],
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.Access.IdentityProvider",
    id: "OneTimePin",
    props: {
      name: "One-time PIN",
      type: "onetimepin",
      config: {},
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.Email.Rule",
    id: "Forward-developers",
    props: {
      zone: {
        zoneId: "lookup-Zone-peal.social-zone-id",
      },
      name: "developers",
      enabled: true,
      matchers: [
        {
          type: "literal",
          field: "to",
          value: "developers@peal.social",
        },
      ],
      actions: [
        {
          type: "forward",
          value: ["owner@example.test"],
        },
      ],
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Email.Rule",
    id: "Forward-hello",
    props: {
      zone: {
        zoneId: "lookup-Zone-peal.social-zone-id",
      },
      name: "hello",
      enabled: true,
      matchers: [
        {
          type: "literal",
          field: "to",
          value: "hello@peal.social",
        },
      ],
      actions: [
        {
          type: "forward",
          value: ["owner@example.test"],
        },
      ],
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Email.Rule",
    id: "Forward-maxime",
    props: {
      zone: {
        zoneId: "lookup-Zone-peal.social-zone-id",
      },
      name: "maxime",
      enabled: true,
      matchers: [
        {
          type: "literal",
          field: "to",
          value: "maxime@peal.social",
        },
      ],
      actions: [
        {
          type: "forward",
          value: ["owner@example.test"],
        },
      ],
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Email.Rule",
    id: "Forward-notifications",
    props: {
      zone: {
        zoneId: "lookup-Zone-peal.social-zone-id",
      },
      name: "notifications",
      enabled: true,
      matchers: [
        {
          type: "literal",
          field: "to",
          value: "notifications@peal.social",
        },
      ],
      actions: [
        {
          type: "forward",
          value: ["owner@example.test"],
        },
      ],
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Email.Rule",
    id: "Forward-sandbox",
    props: {
      zone: {
        zoneId: "lookup-Zone-peal.social-zone-id",
      },
      name: "sandbox",
      enabled: true,
      matchers: [
        {
          type: "literal",
          field: "to",
          value: "sandbox@peal.social",
        },
      ],
      actions: [
        {
          type: "forward",
          value: ["owner@example.test"],
        },
      ],
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Email.Rule",
    id: "Forward-security",
    props: {
      zone: {
        zoneId: "lookup-Zone-peal.social-zone-id",
      },
      name: "security",
      enabled: true,
      matchers: [
        {
          type: "literal",
          field: "to",
          value: "security@peal.social",
        },
      ],
      actions: [
        {
          type: "forward",
          value: ["owner@example.test"],
        },
      ],
    },
    removalPolicy: "destroy",
  },
];
