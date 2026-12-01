import type { Recorded } from "peal-stacks-account/Recording";
import { ingressRules } from "../src/Routes.ts";
import { environmentSettings } from "../src/Settings.ts";

import {
  cliDocs,
  cliReleaseDownloads,
  cliWorkerSource,
} from "../src/CliHost.ts";

/**
 * Every resource production's stage makes, as the engine records it for the
 * synthetic Account outputs of Environment.test.ts. Change it only with a
 * change production is meant to take.
 */
export const productionResources: ReadonlyArray<Recorded> = [
  {
    type: "Cloudflare.Access.Application",
    id: "AccessGrafana",
    props: {
      type: "self_hosted",
      name: "Peal production Grafana",
      domain: "grafana.peal.social",
      destinations: [
        {
          type: "public",
          uri: "grafana.peal.social",
        },
      ],
      policies: [
        {
          id: "owner-policy",
          precedence: 1,
        },
      ],
      sessionDuration: "24h",
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Access.Application",
    id: "AccessSsh",
    props: {
      type: "self_hosted",
      name: "Peal production SSH",
      domain: "ssh.peal.social",
      destinations: [
        {
          type: "public",
          uri: "ssh.peal.social",
        },
      ],
      policies: [
        {
          id: "owner-policy",
          precedence: 1,
        },
      ],
      sessionDuration: "24h",
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Access.Application",
    id: "AccessAdmin",
    props: {
      type: "self_hosted",
      name: "Peal production admin",
      domain: "app.peal.social/api/auth/admin",
      destinations: [
        {
          type: "public",
          uri: "app.peal.social/api/auth/admin",
        },
        {
          type: "public",
          uri: "app.peal.social/api/admin",
        },
        {
          type: "public",
          uri: "app.peal.social/admin",
        },
        {
          type: "public",
          uri: "app.peal.social/en/admin",
        },
        {
          type: "public",
          uri: "app.peal.social/fr/admin",
        },
      ],
      policies: [
        {
          id: "owner-policy",
          precedence: 1,
        },
      ],
      sessionDuration: "24h",
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Access.Application",
    id: "AccessBlog",
    props: {
      type: "self_hosted",
      name: "Peal production blog admin",
      domain: "peal.social/_emdash",
      destinations: [
        {
          type: "public",
          uri: "peal.social/_emdash",
        },
      ],
      policies: [
        {
          id: "owner-policy",
          precedence: 1,
        },
      ],
      sessionDuration: "24h",
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Access.Application",
    id: "AccessBlogMedia",
    props: {
      type: "self_hosted",
      name: "Peal production blog media",
      domain: "peal.social/_emdash/api/media/file",
      destinations: [
        {
          type: "public",
          uri: "peal.social/_emdash/api/media/file",
        },
      ],
      policies: [
        {
          id: "callbacks-policy",
          precedence: 1,
        },
      ],
      sessionDuration: "24h",
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Tunnel.Tunnel",
    id: "Tunnel",
    props: {
      name: "peal-production",
      configSrc: "cloudflare",
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.Tunnel.Tunnel",
    id: "SshTunnel",
    props: {
      name: "peal-production-ssh",
      configSrc: "cloudflare",
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.Tunnel.Configuration",
    id: "SshTunnelRoutes",
    props: {
      tunnelId: "SshTunnel-id",
      ingress: [
        {
          hostname: "ssh.peal.social",
          service: "ssh://127.0.0.1:22",
          originRequest: {
            access: {
              required: true,
              teamName: "winter-resonance-b4ec",
              audTag: ["AccessSsh-aud"],
            },
          },
        },
      ],
      catchAllService: "http_status:404",
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.DNS.Record",
    id: "Hostname-app",
    props: {
      zoneId: "zone-synthetic",
      name: "app.peal.social",
      type: "CNAME",
      content: "Tunnel-id.cfargotunnel.com",
      proxied: true,
      ttl: 1,
      comment: "",
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.DNS.Record",
    id: "Hostname-site",
    props: {
      zoneId: "zone-synthetic",
      name: "peal.social",
      type: "CNAME",
      content: "Tunnel-id.cfargotunnel.com",
      proxied: true,
      ttl: 1,
      comment: "",
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.DNS.Record",
    id: "Hostname-docs",
    props: {
      zoneId: "zone-synthetic",
      name: "docs.peal.social",
      type: "CNAME",
      content: "Tunnel-id.cfargotunnel.com",
      proxied: true,
      ttl: 1,
      comment: "",
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.DNS.Record",
    id: "Hostname-grafana",
    props: {
      zoneId: "zone-synthetic",
      name: "grafana.peal.social",
      type: "CNAME",
      content: "Tunnel-id.cfargotunnel.com",
      proxied: true,
      ttl: 1,
      comment: "",
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.DNS.Record",
    id: "Hostname-ssh",
    props: {
      zoneId: "zone-synthetic",
      name: "ssh.peal.social",
      type: "CNAME",
      content: "SshTunnel-id.cfargotunnel.com",
      proxied: true,
      ttl: 1,
      comment: "",
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.DNS.Record",
    id: "Hostname-short-links",
    props: {
      zoneId: "link-zone-synthetic",
      name: "peal.link",
      type: "CNAME",
      content: "Tunnel-id.cfargotunnel.com",
      proxied: true,
      ttl: 1,
      comment: "",
    },
    removalPolicy: "protect",
  },
  // The tunnel's routes, at Cloudflare since 2026-12-01 (`tunnelIngress`
  // remote): the App stack's edge origins, which test/Routes.test.ts pins.
  {
    type: "Cloudflare.Tunnel.Configuration",
    id: "TunnelRoutes",
    props: {
      tunnelId: "Tunnel-id",
      ingress: ingressRules(environmentSettings.production, {
        admin: "AccessAdmin-aud",
        blog: "AccessBlog-aud",
        grafana: "AccessGrafana-aud",
        ssh: "AccessSsh-aud",
      }),
      catchAllService: "http_status:404",
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.R2.Bucket",
    id: "BucketMedia",
    props: {
      name: "peal-production-media",
      jurisdiction: "eu",
      lifecycleRules: [
        {
          id: "abort-incomplete-uploads",
          enabled: true,
          prefix: "",
          abortMultipartUploadsTransition: {
            condition: {
              type: "Age",
              maxAge: 86400,
            },
          },
        },
        {
          id: "expire-erasures",
          enabled: true,
          prefix: "erasures/",
          deleteObjectsTransition: {
            condition: {
              type: "Age",
              maxAge: 3628800,
            },
          },
        },
      ],
      cors: [
        {
          allowedMethods: ["GET", "PUT"],
          allowedOrigins: ["https://app.peal.social"],
          allowedHeaders: ["content-type", "if-none-match", "range"],
          exposeHeaders: ["accept-ranges", "content-length", "content-range"],
          maxAgeSeconds: 3600,
        },
      ],
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.R2.Bucket",
    id: "BucketBackups",
    props: {
      name: "peal-production-backups",
      jurisdiction: "eu",
      lifecycleRules: [
        {
          id: "Default Multipart Abort Rule",
          enabled: true,
          prefix: "",
          abortMultipartUploadsTransition: {
            condition: {
              type: "Age",
              maxAge: 604800,
            },
          },
        },
      ],
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.R2.Bucket",
    id: "BucketBlog",
    props: {
      name: "peal-production-blog",
      jurisdiction: "eu",
      lifecycleRules: [
        {
          id: "abort-incomplete-uploads",
          enabled: true,
          prefix: "",
          abortMultipartUploadsTransition: {
            condition: {
              type: "Age",
              maxAge: 86400,
            },
          },
        },
      ],
      cors: [
        {
          allowedMethods: ["PUT"],
          allowedOrigins: ["https://peal.social"],
          allowedHeaders: ["content-type"],
          maxAgeSeconds: 3600,
        },
      ],
    },
    removalPolicy: "protect",
  },
  {
    type: "Cloudflare.ApiToken.AccountApiToken",
    id: "KeyMedia",
    props: {
      name: "peal-production-media-key",
      policies: [
        {
          effect: "allow",
          permissionGroups: [
            {
              id: "2efd5506f9c8494dacb1fa10a3e7d5b6",
            },
          ],
          resources: {
            "com.cloudflare.edge.r2.bucket.account-synthetic_eu_peal-production-media":
              "*",
          },
        },
      ],
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.ApiToken.AccountApiToken",
    id: "KeyBackups",
    props: {
      name: "peal-production-backups-key",
      policies: [
        {
          effect: "allow",
          permissionGroups: [
            {
              id: "2efd5506f9c8494dacb1fa10a3e7d5b6",
            },
          ],
          resources: {
            "com.cloudflare.edge.r2.bucket.account-synthetic_eu_peal-production-backups":
              "*",
          },
        },
      ],
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.ApiToken.AccountApiToken",
    id: "KeyBlog",
    props: {
      name: "peal-production-blog-key",
      policies: [
        {
          effect: "allow",
          permissionGroups: [
            {
              id: "2efd5506f9c8494dacb1fa10a3e7d5b6",
            },
          ],
          resources: {
            "com.cloudflare.edge.r2.bucket.account-synthetic_eu_peal-production-blog":
              "*",
          },
        },
      ],
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Turnstile.Widget",
    id: "DocsWidget",
    props: {
      name: "Peal docs assistant",
      domains: ["docs.peal.social"],
      mode: "managed",
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Worker",
    id: "CliHost",
    props: {
      name: "peal-production-cli",
      script: cliWorkerSource(cliReleaseDownloads, cliDocs),
      compatibility: {
        date: "2026-11-01",
      },
      workersDev: false,
      domain: {
        name: "cli.peal.social",
        zoneId: "zone-synthetic",
      },
      isExternal: true,
    },
    removalPolicy: "destroy",
  },
];
