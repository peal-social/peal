import * as Context from "effect/Context";
import type * as Option from "effect/Option";

/**
 * Where this server's short links live (`PEAL_SHORT_LINK_BASE`): an address
 * ending in `/` that a code follows. None turns the feature off.
 */
export class ShortLinkBase extends Context.Service<
  ShortLinkBase,
  { readonly base: Option.Option<URL> }
>()("ShortLinks/ShortLinkBase") {}

/** A code's full short address under `base`. */
export const shortUrlOf = (base: URL, code: string): string => `${base.href}${code}`;
