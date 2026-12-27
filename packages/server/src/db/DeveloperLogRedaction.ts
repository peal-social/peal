import type { DeveloperLogRecord } from "./OperationalStoreTypes.ts";

// In an https URL, `\` ends the host as `/` does.
const WHOLE_URL_PATTERN = /^(https?:\/\/)([^/?#\\]*)([\s\S]*)$/iu;
// A `)` right after the URL belongs to the sentence around it.
const URL_IN_TEXT_PATTERN = /(https?:\/\/)([^\s/?#)\\]*)(\S*?)(\)?)(?=\s|$)/giu;

const toOriginOnly = ({
  scheme,
  authority,
  rest,
}: {
  readonly scheme: string;
  readonly authority: string;
  readonly rest: string;
}): string => {
  const host = authority.slice(authority.lastIndexOf("@") + 1);

  return `${scheme}${host}${rest === "" || rest === "/" ? rest : "/[redacted]"}`;
};

// The IDs of the sessions that connect a social account (`cs_`) or an ad account (`acs_`).
const CONNECT_SESSION_ID_PATTERN = /cs_[0-9a-f]{8,}/iu;

const decodePathSegment = (segment: string): string | undefined => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
};

/**
 * Removes connect session IDs from a request path. The path is stored as it was sent, so its
 * segments are read the way the router reads them: in any letter case, percent-encoded or not, and
 * with repeated slashes. A segment that cannot be decoded is removed as well.
 */
const redactPath = (path: string): string => {
  let previous = "";

  return path
    .split("/")
    .map((segment) => {
      if (segment === "") return segment;

      const decoded = decodePathSegment(segment);
      const isSecret =
        decoded === undefined ||
        previous === "connect-sessions" ||
        CONNECT_SESSION_ID_PATTERN.test(decoded);
      previous = decoded?.toLowerCase() ?? "";

      return isSecret ? "[redacted]" : segment;
    })
    .join("/");
};

/**
 * Strips credentials, paths, query strings, and fragments from any `http(s)://` URLs embedded
 * inside free-form text (keeping only `scheme://host[:port]/[redacted]`).
 */
export const redactUrlsInText = (text: string): string =>
  text.replace(
    URL_IN_TEXT_PATTERN,
    (_match, scheme: string, authority: string, rest: string, after: string) =>
      `${toOriginOnly({ scheme, authority, rest })}${after}`,
  );

/**
 * Removes the credentials that addresses carry from a developer log, which members who may not
 * manage webhooks or connections can read. Webhook receivers often have one in the path or query
 * of their URL, so only the origin of a URL is kept. The ID of a connect session opens its public
 * connect link, so it is removed from request paths. The stores apply this when they write a log,
 * and again when they read one, for the rows written before.
 */
export const redactDeveloperLogUrls = (log: DeveloperLogRecord): DeveloperLogRecord => {
  const endpoint = log.endpoint.startsWith("/")
    ? redactPath(log.endpoint)
    : log.endpoint.replace(
        WHOLE_URL_PATTERN,
        (_match, scheme: string, authority: string, rest: string) =>
          toOriginOnly({ scheme, authority, rest }),
      );

  const redactText = (text: string): string =>
    // With a function, a `$&` in the address is not read as "insert the text that matched".
    redactUrlsInText(
      endpoint === log.endpoint ? text : text.replaceAll(log.endpoint, () => endpoint),
    );

  return {
    ...log,
    endpoint,
    requestSummary: redactText(log.requestSummary),
    responseSummary: redactText(log.responseSummary),
  };
};
