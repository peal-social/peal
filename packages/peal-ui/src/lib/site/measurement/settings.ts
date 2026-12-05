import { Exit, Schema } from "effect";
import { originOf, present } from "../links";

// The site's, the docs' and the blog's measurement settings, read at build
// (site, docs) or when the server starts (blog). Off unless a project
// token and a host are both set, so a copy that sets neither measures
// nothing; a value that is set but wrong stops the build or the start.

/** What a surface measures with. */
export interface MeasurementSettings {
  /**
   * The parent domain the answer and the visitor cookie are set on, so
   * one answer covers the site, the docs and the blog; `undefined` for
   * host-only cookies. It must be the registrable domain (`example.com`,
   * never `www.example.com`): PostHog's SDK sets its own cookies there,
   * whatever is configured, and the server expires them there.
   */
  readonly cookieDomain: string | undefined;
  /** Every event's `environment`: `production` unless set. */
  readonly environment: string;
  /** Where the SDK sends: a path on the same origin, or an https origin. */
  readonly host: string;
  /** The PostHog project's token, which browsers send. */
  readonly key: string;
}

const loopbackHostnames: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

// A path on the page's own origin, such as /pulse/site, or an https
// origin (http only on a loopback host), without credentials, query or
// fragment.
const isHost = (text: string): boolean => {
  if (text.startsWith("/")) {
    return /^(?:\/(?!\.{1,2}(?:\/|$))[A-Za-z0-9._-]+)+$/u.test(text);
  }

  const url = URL.parse(text);

  return (
    url !== null &&
    (url.protocol === "https:" ||
      (url.protocol === "http:" && loopbackHostnames.has(url.hostname))) &&
    url.username === "" &&
    url.password === "" &&
    url.search === "" &&
    url.hash === "" &&
    (url.pathname === "/" || url.pathname === "")
  );
};

const HostSchema = Schema.String.check(
  Schema.makeFilter(isHost, {
    expected:
      "a path on the same origin such as /pulse/site, or an https origin (http only on a loopback host)",
  }),
);

// The project token, as the web app's relay takes it.
const KeySchema = Schema.String.check(
  Schema.isPattern(/^phc_[A-Za-z0-9]+$/u, {
    expected: "a project token, `phc_` then letters and digits",
  }),
);

const DomainSchema = Schema.String.check(
  Schema.isPattern(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/u, {
    expected: "the registrable domain the site and the docs share, such as example.com",
  }),
);

const EnvironmentSchema = Schema.String.check(
  Schema.isPattern(/^[a-z0-9_-]{1,32}$/u, {
    expected: "a short lower-case name such as production",
  }),
);

const decodeOrThrow =
  <S extends Schema.Codec<string, string>>(schema: S, name: string) =>
  (value: string): S["Type"] => {
    const result = Schema.decodeExit(schema)(value);

    if (Exit.isSuccess(result)) {
      return result.value;
    }

    throw new Error(`${name}: ${String(result.cause)}`, {
      cause: result.cause,
    });
  };

/**
 * The attributes of a page's `<peal-consent>`: the notice reads its
 * language, the policy's address and the cookie domain; measurement reads
 * the rest.
 */
export const consentAttributes = (
  settings: MeasurementSettings,
  page: {
    readonly locale: string;
    /** The privacy policy's address, or none for no link. */
    readonly policy: string | undefined;
    readonly source: "blog" | "docs" | "site";
  },
): Record<`data-${string}`, string | undefined> => ({
  "data-cookie-domain": settings.cookieDomain,
  "data-environment": settings.environment,
  "data-host": settings.host,
  "data-key": settings.key,
  "data-locale": page.locale,
  "data-policy": page.policy,
  "data-source": page.source,
});

/**
 * The settings, or `undefined` while the key or the host is unset or
 * blank. A value that is set but malformed throws, naming the setting.
 */
export const measurementSettings = ({
  cookieDomain,
  environment,
  host,
  key,
  prefix,
}: {
  readonly cookieDomain?: string | undefined;
  readonly environment?: string | undefined;
  readonly host?: string | undefined;
  readonly key?: string | undefined;
  /** The settings' prefix, such as `SITE`, for the errors. */
  readonly prefix: string;
}): MeasurementSettings | undefined => {
  const presentKey = present(key);
  const presentHost = originOf(host);

  if (presentKey === undefined || presentHost === undefined) {
    return undefined;
  }

  const domain = present(cookieDomain)?.toLowerCase();

  return {
    cookieDomain:
      domain === undefined
        ? undefined
        : decodeOrThrow(DomainSchema, `${prefix}_POSTHOG_COOKIE_DOMAIN`)(domain),
    environment: decodeOrThrow(
      EnvironmentSchema,
      `${prefix}_POSTHOG_ENVIRONMENT`,
    )(present(environment) ?? "production"),
    host: decodeOrThrow(HostSchema, `${prefix}_POSTHOG_HOST`)(presentHost),
    key: decodeOrThrow(KeySchema, `${prefix}_POSTHOG_KEY`)(presentKey),
  };
};
