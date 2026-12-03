import * as Schema from "effect/Schema";
import { fixedAddresses, homeOf, type ProviderId } from "./Catalogue.ts";

/** Why an address is refused. */
export const AddressProblem = Schema.Literals([
  "missing",
  "invalid",
  "notHttps",
  "port",
  "credentials",
  "query",
  "tooLong",
  "fixedAddress",
]);
export type AddressProblem = typeof AddressProblem.Type;

/** The longest address a connection keeps. */
export const maxAddressLength = 2048;

/**
 * The address a connection keeps, or why it is refused: the provider's own
 * when none is given, else HTTPS on the default port, without credentials,
 * query or fragment, at most 2,048 characters, kept without its final
 * slashes. A provider reached at fixed addresses takes one of them alone.
 * Whether the host is public is the outbound guard's to say, which the
 * server asks before it sends the command.
 */
export const addressOf = (
  provider: ProviderId,
  given: string | null,
):
  | { readonly _tag: "Address"; readonly address: string }
  | { readonly _tag: "Problem"; readonly problem: AddressProblem } => {
  const raw = given ?? homeOf[provider];
  if (raw === null || raw.trim() === "") return { _tag: "Problem", problem: "missing" };
  if (raw.length > maxAddressLength) return { _tag: "Problem", problem: "tooLong" };
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { _tag: "Problem", problem: "invalid" };
  }
  if (url.protocol !== "https:") return { _tag: "Problem", problem: "notHttps" };
  if (url.port !== "") return { _tag: "Problem", problem: "port" };
  if (url.username !== "" || url.password !== "")
    return { _tag: "Problem", problem: "credentials" };
  if (url.search !== "" || url.hash !== "" || raw.includes("?") || raw.includes("#")) {
    return { _tag: "Problem", problem: "query" };
  }
  const address = `${url.origin}${url.pathname}`.replace(/\/+$/, "");
  const fixed = fixedAddresses[provider];
  if (fixed !== undefined && !fixed.includes(address))
    return { _tag: "Problem", problem: "fixedAddress" };
  return { _tag: "Address", address };
};
