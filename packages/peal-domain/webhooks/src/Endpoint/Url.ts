import * as Schema from "effect/Schema";

/** The longest address an endpoint may have. */
export const maxUrlLength = 2048;

/**
 * Where an endpoint's deliveries go, as the model keeps it: HTTPS on the
 * default port, without credentials or fragment (`parseUrl`). Its path and
 * query may hold a secret of the receiver's: it is shown to those who
 * manage webhooks only, and logs, notices and staff name the endpoint by id
 * and `hostOf`.
 */
export const Url = Schema.NonEmptyString.pipe(Schema.brand("Url"));
export type Url = typeof Url.Type;

/**
 * Why an address is refused by the model's own rules. Whether its host is
 * public, resolves at all, or is Peal's own server is the `Reachable`
 * middleware's to say (`UrlNotDeliverable`), and the adapter checks it
 * again before every request.
 */
export const UrlProblem = Schema.Literals(["malformed", "notHttps", "credentials", "tooLong"]);
export type UrlProblem = typeof UrlProblem.Type;

/** The address as an endpoint keeps it, or why it is refused. */
export const parseUrl = (
  input: string,
):
  | { readonly _tag: "Url"; readonly url: Url }
  | { readonly _tag: "Refused"; readonly problem: UrlProblem } => {
  if (input.length > maxUrlLength) return { _tag: "Refused", problem: "tooLong" };
  if (!URL.canParse(input)) return { _tag: "Refused", problem: "malformed" };
  const url = new URL(input);
  if (url.protocol !== "https:" || url.port !== "") return { _tag: "Refused", problem: "notHttps" };
  if (url.username !== "" || url.password !== "")
    return { _tag: "Refused", problem: "credentials" };
  url.hash = "";
  return { _tag: "Url", url: Url.make(url.href) };
};

/** Where deliveries go, as a browser compares origins: header values are sealed for one. */
export const originOf = (url: Url): string => new URL(url).origin;

/** The host deliveries go to: all that logs, notices and staff see of the address. */
export const hostOf = (url: Url): string => new URL(url).host;
