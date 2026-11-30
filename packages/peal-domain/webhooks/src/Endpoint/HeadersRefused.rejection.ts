import * as Domain from "@alchemy.run/domain";

/**
 * The headers are not ones an endpoint may carry: more than five, a name
 * twice whatever its case, a name that is not an HTTP token or that Peal
 * sets itself (`Host`, `Content-*`, `Webhook-*` and the others of
 * `refusedHeaderNames`), or a header kept without a value that the
 * endpoint does not have.
 */
export class HeadersRefused extends Domain.Rejection(
  "HeadersRefused",
  {},
  {
    httpApiStatus: 422,
    description:
      "Up to five headers, each named once with an HTTP token that Peal does not set itself; a header kept without its value must be one the endpoint has.",
  },
) {}
