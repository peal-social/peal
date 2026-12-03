import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Secret } from "../../SocialAccounts/TokenVault.ts";
import { bodyAs } from "../Exchange.ts";
import type { PlatformAnswer } from "../PlatformHttp.ts";

// What WordPress's two ways in share of its REST API
// (developer.wordpress.org/rest-api): a self-hosted site, at the API root
// discovery found, signed in with an application password (HTTP Basic);
// and a site on WordPress.com, whose core routes are served under
// `/wp/v2/sites/{site id}/` with the OAuth token as a bearer token
// (developer.wordpress.com/docs/api). From the old server's
// `shared/infrastructure/platforms/wordpress-api.ts`.

/** Where WordPress.com's API is. */
export const defaultWordPressComApi = "https://public-api.wordpress.com";

/** The address of `route` (such as `/wp/v2/posts`) under an API root, with `query`: the root's `rest_route` form kept. */
export const routeUrl = (
  root: string,
  route: string,
  query: Readonly<Record<string, string>> = {},
): URL => {
  const url = new URL(root);
  const restRoute = url.searchParams.get("rest_route");
  const relative = route.replace(/^\/+/u, "");
  if (restRoute === null) url.pathname = `${url.pathname.replace(/\/*$/u, "/")}${relative}`;
  else url.searchParams.set("rest_route", `${restRoute.replace(/\/*$/u, "/")}${relative}`);
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  return url;
};

/** Where a site's calls go and how they are signed, from its token set. */
export interface SiteRoutes {
  readonly url: (route: string, query?: Readonly<Record<string, string>>) => URL;
  readonly authorization: string;
}

/**
 * A self-hosted site's routes, at the API root kept as the set's server,
 * its application password kept as `user:password` and sent as Basic
 * credentials (which WordPress takes over HTTPS only).
 */
export const selfHostedRoutes = (secret: Secret): Option.Option<SiteRoutes> => {
  const root = secret.account?.server;
  if (root === undefined || root === null) return Option.none();
  return Option.some({
    url: (route, query) => routeUrl(root, route, query),
    authorization: `Basic ${Buffer.from(secret.accessToken).toString("base64")}`,
  });
};

/** A WordPress.com site's routes, its id kept as the set's account. */
export const comRoutes = (api: string, secret: Secret): Option.Option<SiteRoutes> => {
  const site = secret.account?.id;
  if (site === undefined || site === "") return Option.none();
  return Option.some({
    url: (route, query = {}) => {
      const below = route.replace(/^\/*wp\/v2\/?/u, "");
      const url = new URL(`/wp/v2/sites/${encodeURIComponent(site)}/${below}`, api);
      for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
      return url;
    },
    authorization: `Bearer ${secret.accessToken}`,
  });
};

const WordPressError = Schema.Struct({ code: Schema.String });

/** The site's own error code, if the answer is WordPress's: only then is a 401 the site refusing the credential, not a proxy in front of it. */
export const wordpressCodeOf = (answer: PlatformAnswer): Option.Option<string> =>
  Option.map(bodyAs(WordPressError)(answer), ({ code }) => code);
