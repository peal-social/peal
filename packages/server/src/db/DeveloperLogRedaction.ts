import type { DeveloperLogRecord } from "./OperationalStoreTypes.ts";

// In an https URL, `\` ends the host as `/` does.
const WHOLE_URL_PATTERN = /^(https?:\/\/)([^/?#\\]*)([\s\S]*)$/iu;
// A `)` right after the URL belongs to the sentence around it.
const URL_IN_TEXT_PATTERN = /(https?:\/\/)([^\s/?#)\\]*)(\S*?)(\)?)(?=\s|$)/giu;

const toOriginOnly = (scheme: string, authority: string, rest: string): string => {
  const host = authority.slice(authority.lastIndexOf("@") + 1);

  return `${scheme}${host}${rest === "" || rest === "/" ? rest : "/[redacted]"}`;
};

/**
 * Keeps only the origin of every URL in a developer log. Webhook receivers often carry their
 * credential in the path or query of their URL, and members who may not manage webhooks can read
 * the logs. The stores apply this when they write a log, and again when they read one, for the
 * rows written before.
 */
export const redactDeveloperLogUrls = (log: DeveloperLogRecord): DeveloperLogRecord => {
  const endpointIsUrl = WHOLE_URL_PATTERN.test(log.endpoint);
  const endpoint = log.endpoint.replace(
    WHOLE_URL_PATTERN,
    (_match, scheme: string, authority: string, rest: string) =>
      toOriginOnly(scheme, authority, rest),
  );

  const redactText = (text: string): string =>
    (endpointIsUrl ? text.replaceAll(log.endpoint, endpoint) : text).replace(
      URL_IN_TEXT_PATTERN,
      (_match, scheme: string, authority: string, rest: string, after: string) =>
        `${toOriginOnly(scheme, authority, rest)}${after}`,
    );

  return {
    ...log,
    endpoint,
    requestSummary: redactText(log.requestSummary),
    responseSummary: redactText(log.responseSummary),
  };
};
