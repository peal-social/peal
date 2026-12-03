import * as Context from "effect/Context";
import * as OpenApi from "effect/http-api/OpenApi";

/** When an endpoint was deprecated, and what its callers should know. */
export interface DeprecationNotice {
  /** Where the deprecation is explained, with what to call instead: the `Link` header's target (`rel="deprecation"`). */
  readonly link?: string;
  /** Since when it is deprecated: an instant, in ISO 8601 (UTC). */
  readonly since: string;
  /** When it stops answering, if that is decided: an instant, in ISO 8601, never before `since`. */
  readonly sunset?: string;
}

/**
 * An endpoint's deprecation, which the server tells its callers in every
 * answer (`Deprecation`, RFC 9745; `Sunset`, RFC 8594; `Link`) and the
 * OpenAPI document marks. Annotate an endpoint with `deprecated(...)`.
 */
export class Deprecation extends Context.Service<Deprecation, DeprecationNotice>()(
  "peal-contract/Deprecation",
) {}

/**
 * The annotations of a deprecated endpoint:
 * `.annotateMerge(deprecated({ since: "2027-01-01T00:00:00Z" }))`. The
 * endpoint keeps answering as before until its sunset.
 */
export const deprecated = (notice: DeprecationNotice) =>
  Context.make(Deprecation, notice).pipe(Context.add(OpenApi.Deprecated, true));
