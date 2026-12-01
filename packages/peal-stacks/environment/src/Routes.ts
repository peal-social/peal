import type { Input } from "alchemy/Input";
import { linkRoutePrefix } from "peal-stacks-account/LinkZone";

import { type EnvironmentSettings, hostOf, hostSsh, type Origins } from "./Settings.ts";

/**
 * A path of the app's host name that Access treats apart: `prefixes` are
 * what its Access application covers (Access matches a path and what is
 * under it), and `pattern` what the tunnel routes, a regular expression
 * cloudflared matches against the path once it has resolved dot segments,
 * backslashes and repeated slashes. Both come from here, so the edge and the
 * tunnel never disagree.
 */
export interface Route {
  readonly prefixes: ReadonlyArray<string>;
  readonly pattern: string;
  readonly to: keyof Pick<Origins, "server" | "web">;
}

/**
 * The paths that outside services call on an environment behind Access
 * throughout, which the Bypass policy opens: Bluesky reads the OAuth client
 * metadata, Stripe posts its events and its meter error events, Meta its
 * data deletion requests and its events about social accounts' messages. The
 * server checks each (a signature, or the events' handshake by the verify
 * token).
 */
export const publicCallbackRoutes: ReadonlyArray<Route> = [
  {
    prefixes: ["api/channels/oauth"],
    pattern: "^/+api/+channels/+oauth/",
    to: "server",
  },
  {
    prefixes: ["api/auth/stripe/webhook"],
    pattern: "^/+api/+auth/+stripe/+webhook/*$",
    to: "server",
  },
  {
    prefixes: ["api/stripe/meter-errors"],
    pattern: "^/+api/+stripe/+meter-errors/*$",
    to: "server",
  },
  {
    prefixes: ["api/data-deletion"],
    pattern:
      "^/+api/+data-deletion/+(facebook|instagram|threads)(/+deauthorize)?/*$",
    to: "server",
  },
  {
    prefixes: ["api/platform-events"],
    pattern: "^/+api/+platform-events/+meta/+(facebook|instagram)/*$",
    to: "server",
  },
];

/**
 * The intake of the web app's error reports, which browsers call without
 * cookies, so without Access's: a Bypass application of its own. The
 * server takes no credential there and counts each address.
 */
export const clientErrorsRoute: Route = {
  prefixes: ["api/client-errors"],
  pattern: "^/+api/+client-errors/*$",
  to: "server",
};

/**
 * The pictures the emails show, which mail clients and the proxies of mail
 * services fetch without signing in: a Bypass application of its own, the
 * GIF and PNG files under it alone.
 */
export const emailAssetsRoute: Route = {
  prefixes: ["api/email-assets"],
  pattern: String.raw`^/+api/+email-assets/+[a-z0-9-]+\.(gif|png)$`,
  to: "server",
};

/** The web app's locales (packages/peal-web, src/i18n/routing.ts). */
export const locales = ["en", "fr"] as const;

/**
 * What Access guards on an environment otherwise public (production):
 * Better Auth's admin endpoints, the staff console's API, and its pages,
 * under each locale too, where Next serves pages the locale proxy skips.
 * Matched in any letter case.
 */
export const adminRoutes: ReadonlyArray<Route> = [
  {
    prefixes: ["api/auth/admin"],
    pattern: "(?i)^/+api/+auth/+admin(/|$)",
    to: "server",
  },
  { prefixes: ["api/admin"], pattern: "(?i)^/+api/+admin(/|$)", to: "server" },
  {
    prefixes: ["admin", ...locales.map((locale) => `${locale}/admin`)],
    pattern: `(?i)^/+((${locales.join("|")})/+)?admin(/|$)`,
    to: "web",
  },
];

/**
 * The blog's admin (packages/peal-blog), at the site's /_emdash, which
 * Access guards where the host is public, and its media files under it,
 * which its public pages show and the Bypass policy opens.
 */
export const blogAdminPath = "_emdash";
export const blogMediaPath = "_emdash/api/media/file";

/** The short links' route on their host name: the rewritten path and a code of seven letters and digits. */
export const shortLinkPattern = `^${linkRoutePrefix}/[0-9A-Za-z]{7}$`;

/** The audience tags of an environment's Access applications that cloudflared checks. */
export interface Audiences {
  readonly grafana: Input<string>;
  readonly ssh: Input<string>;
  /** The application covering everything (behind Access throughout). */
  readonly app?: Input<string>;
  /** The admin's (public environments). */
  readonly admin?: Input<string>;
  /** The blog admin's (public environments). */
  readonly blog?: Input<string>;
}

/**
 * One of the tunnel's routes, as `Cloudflare.Tunnel.Configuration` takes
 * it, with the audience tags still the Access applications' outputs.
 */
export interface IngressRule {
  readonly hostname: string;
  readonly path?: string;
  readonly service: string;
  readonly originRequest?: {
    readonly access: {
      readonly required: boolean;
      readonly teamName: string;
      readonly audTag: Array<Input<string>>;
    };
  };
}

/**
 * The tunnel's routes, read in order: the first rule whose host name and
 * path match a request serves it, and anything else gets a 404 (the
 * configuration appends the catch-all). A rule with `access` refuses any
 * request without a valid Access token for that application, on top of the
 * application at the edge.
 */
export const ingressRules = (
  settings: EnvironmentSettings,
  audiences: Audiences
): ReadonlyArray<IngressRule> => {
  const { hostnames, origins } = settings;
  const host = (label: string) => hostOf(settings, label);
  const app = host(hostnames.app);
  const site = host(hostnames.site);
  const docs = host(hostnames.docs);

  const guarded = (
    aud: Input<string> | undefined
  ): Pick<IngressRule, "originRequest"> =>
    aud === undefined
      ? {}
      : {
          originRequest: {
            access: {
              required: true,
              teamName: settings.accessTeam,
              audTag: [aud],
            },
          },
        };
  // Behind Access throughout, every route but the open ones checks the
  // application covering everything; on a public environment, none.
  const everything = guarded(settings.behindAccess ? audiences.app : undefined);
  const route = (
    hostname: string,
    path: string,
    service: string,
    access: Pick<IngressRule, "originRequest"> = everything
  ): IngressRule => ({ hostname, path, service, ...access });
  const all = (hostname: string, service: string): IngressRule => ({
    hostname,
    service,
    ...everything,
  });

  return [
    // Grafana and SSH, for the team only.
    {
      hostname: host(hostnames.grafana),
      service: origins.grafana,
      ...guarded(audiences.grafana),
    },
    // Once the SSH tunnel serves the SSH name, the main tunnel leaves it out.
    ...(settings.sshTunnel === "serving"
      ? []
      : [
          {
            hostname: host(hostnames.ssh),
            service: origins.ssh,
            ...guarded(audiences.ssh),
          },
        ]),
    // Behind Access throughout, what carries no credentials stays open; on
    // a public environment, the admin is for the team only.
    ...(settings.behindAccess
      ? [...publicCallbackRoutes, clientErrorsRoute, emailAssetsRoute].map(
          (r) => route(app, r.pattern, origins[r.to], {})
        )
      : adminRoutes.map((r) =>
          route(app, r.pattern, origins[r.to], guarded(audiences.admin))
        )),
    // The app: the server answers /api/* and the OAuth discovery documents,
    // the web app everything else.
    route(app, String.raw`^/+(api/|\.well-known/oauth-)`, origins.server),
    all(app, origins.web),
    // What the site, the docs and the blog measure, through the web app's
    // relay. Nothing else of these host names reaches the web app.
    ...(settings.siteMeasurement
      ? [
          route(site, "^/+pulse/+site/", origins.web),
          route(docs, "^/+pulse/+site/", origins.web),
        ]
      : []),
    // The blog, on the site's host name: its pages under /blog, and
    // EmDash's admin and API at /_emdash. Never /blog/_emdash: EmDash would
    // take a call there for a public page, and skip its CSRF check.
    ...(settings.blog
      ? [
          route(site, "(?i)^/+blog/+_emdash", "http_status:404", {}),
          route(site, "^/+_emdash/+api/+media/+file/", origins.blog),
          route(
            site,
            "(?i)^/+_emdash(/|$)",
            origins.blog,
            settings.behindAccess ? everything : guarded(audiences.blog)
          ),
          route(site, "^/+blog(/|$)", origins.blog),
        ]
      : []),
    // The site and the docs.
    all(site, origins.site),
    all(docs, settings.docsServer ? origins.docsServer : origins.docs),
    // Short links: the edge rewrites /<code> to /api/l/<code> (the Account
    // stack's LinkZone.ts). The server gets that path alone, and the host
    // answers 404 to anything else.
    route(settings.shortLinkHost, shortLinkPattern, origins.server),
    { hostname: settings.shortLinkHost, service: "http_status:404" },
  ];
};

/**
 * The SSH tunnel's routes: the SSH name to the host's sshd, which its
 * connector, a unit on the host's network, reaches on the loopback,
 * checked against the `ssh` Access application. Anything else gets the
 * configuration's catch-all 404.
 */
export const sshIngressRules = (
  settings: EnvironmentSettings,
  audiences: Pick<Audiences, "ssh">
): ReadonlyArray<IngressRule> => [
  {
    hostname: hostOf(settings, settings.hostnames.ssh),
    service: hostSsh,
    originRequest: {
      access: {
        required: true,
        teamName: settings.accessTeam,
        audTag: [audiences.ssh],
      },
    },
  },
];
