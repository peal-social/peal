import type { Recorded } from "peal-stacks-account/Recording";
import { ingressRules } from "../src/Routes.ts";
import { environmentSettings } from "../src/Settings.ts";

/**
 * Every resource the sandbox's stage makes, as the engine records it for
 * the synthetic Account outputs of Environment.test.ts: its type, its
 * logical id (what the state knows it by), its props and its removal
 * policy. It holds what the Pulumi project's sandbox stack made
 * (test/sandbox-resources.ts there), with the lifecycle and CORS rules on
 * their buckets. Change it only with a change the sandbox is meant to take.
 */
export const sandboxResources: ReadonlyArray<Recorded> = [
  {
    type: "Cloudflare.Access.Application",
    id: "AccessGrafana",
    props: {
      type: "self_hosted",
      name: "Peal sandbox Grafana",
      domain: "sandbox-grafana.peal.social",
      destinations: [
        {
          type: "public",
          uri: "sandbox-grafana.peal.social",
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
      name: "Peal sandbox SSH",
      domain: "sandbox-ssh.peal.social",
      destinations: [
        {
          type: "public",
          uri: "sandbox-ssh.peal.social",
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
    type: "Cloudflare.Access.ServiceToken",
    id: "UptimeToken",
    props: {
      name: "Peal sandbox uptime checks",
      duration: "8760h",
      clientSecretVersion: 2,
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Access.Policy",
    id: "UptimeServiceAuth",
    props: {
      name: "Peal sandbox uptime checks",
      decision: "non_identity",
      include: [
        {
          serviceToken: {
            tokenId: "UptimeToken-id",
          },
        },
      ],
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Access.Application",
    id: "AccessApp",
    props: {
      type: "self_hosted",
      name: "Peal sandbox",
      domain: "sandbox.peal.social",
      destinations: [
        {
          type: "public",
          uri: "sandbox.peal.social",
        },
        {
          type: "public",
          uri: "sandbox-site.peal.social",
        },
        {
          type: "public",
          uri: "sandbox-docs.peal.social",
        },
        {
          type: "public",
          uri: "sandbox.peal.link",
        },
      ],
      policies: [
        {
          id: "owner-policy",
          precedence: 1,
        },
        {
          id: "UptimeServiceAuth-id",
          precedence: 2,
        },
      ],
      sessionDuration: "24h",
    },
    removalPolicy: "destroy",
  },
  {
    type: "Cloudflare.Access.Application",
    id: "AccessCallbacks",
    props: {
      type: "self_hosted",
      name: "Peal sandbox callbacks",
      domain: "sandbox.peal.social/api/channels/oauth",
      destinations: [
        {
          type: "public",
          uri: "sandbox.peal.social/api/channels/oauth",
        },
        {
          type: "public",
          uri: "sandbox.peal.social/api/auth/stripe/webhook",
        },
        {
          type: "public",
          uri: "sandbox.peal.social/api/stripe/meter-errors",
        },
        {
          type: "public",
          uri: "sandbox.peal.social/api/data-deletion",
        },
        {
          type: "public",
          uri: "sandbox.peal.social/api/platform-events",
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
    type: "Cloudflare.Access.Application",
    id: "AccessClientErrors",
    props: {
      type: "self_hosted",
      name: "Peal sandbox client errors",
      domain: "sandbox.peal.social/api/client-errors",
      destinations: [
        {
          type: "public",
          uri: "sandbox.peal.social/api/client-errors",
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
    type: "Cloudflare.Access.Application",
    id: "AccessEmailAssets",
    props: {
      type: "self_hosted",
      name: "Peal sandbox email assets",
      domain: "sandbox.peal.social/api/email-assets",
      destinations: [
        {
          type: "public",
          uri: "sandbox.peal.social/api/email-assets",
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
      name: "peal-sandbox",
      configSrc: "cloudflare",
    },
    removalPolicy: "protect",
  },
  // SSH's own tunnel, serving the SSH name since 2026-12-01, the way
  // production will be reached, tried here first.
  {
    type: "Cloudflare.Tunnel.Tunnel",
    id: "SshTunnel",
    props: {
      name: "peal-sandbox-ssh",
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
          hostname: "sandbox-ssh.peal.social",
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
      name: "sandbox.peal.social",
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
      name: "sandbox-site.peal.social",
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
      name: "sandbox-docs.peal.social",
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
      name: "sandbox-grafana.peal.social",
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
      name: "sandbox-ssh.peal.social",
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
      name: "sandbox.peal.link",
      type: "CNAME",
      content: "Tunnel-id.cfargotunnel.com",
      proxied: true,
      ttl: 1,
      comment: "",
    },
    removalPolicy: "protect",
  },
  // The tunnel's routes, at Cloudflare since 2026-11-30 (`tunnelIngress`
  // remote): the App stack's edge origins, which test/Routes.test.ts pins.
  {
    type: "Cloudflare.Tunnel.Configuration",
    id: "TunnelRoutes",
    props: {
      tunnelId: "Tunnel-id",
      ingress: ingressRules(environmentSettings.sandbox, {
        app: "AccessApp-aud",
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
      name: "peal-sandbox-media",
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
          allowedOrigins: ["https://sandbox.peal.social"],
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
      name: "peal-sandbox-backups",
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
      name: "peal-sandbox-blog",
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
          allowedOrigins: ["https://sandbox-site.peal.social"],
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
      name: "peal-sandbox-media-key",
      policies: [
        {
          effect: "allow",
          permissionGroups: [
            {
              id: "2efd5506f9c8494dacb1fa10a3e7d5b6",
            },
          ],
          resources: {
            "com.cloudflare.edge.r2.bucket.account-synthetic_eu_peal-sandbox-media":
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
      name: "peal-sandbox-backups-key",
      policies: [
        {
          effect: "allow",
          permissionGroups: [
            {
              id: "2efd5506f9c8494dacb1fa10a3e7d5b6",
            },
          ],
          resources: {
            "com.cloudflare.edge.r2.bucket.account-synthetic_eu_peal-sandbox-backups":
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
      name: "peal-sandbox-blog-key",
      policies: [
        {
          effect: "allow",
          permissionGroups: [
            {
              id: "2efd5506f9c8494dacb1fa10a3e7d5b6",
            },
          ],
          resources: {
            "com.cloudflare.edge.r2.bucket.account-synthetic_eu_peal-sandbox-blog":
              "*",
          },
        },
      ],
    },
    removalPolicy: "destroy",
  },
];
