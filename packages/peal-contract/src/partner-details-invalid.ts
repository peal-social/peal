import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class PartnerDetailsInvalid extends Schema.TaggedError<PartnerDetailsInvalid>()(
  "PartnerDetailsInvalid",
  {
    ...errorEnvelope,
    field: Schema.Literals([
      "name",
      "logoUrl",
      "accentColor",
      "returnOrigins",
      "externalId",
      "permissions",
    ])
      .annotate({
        description:
          "A field of a partner account, a partner key or a workspace: `name`, `logoUrl`, `accentColor`, `returnOrigins`, `externalId` or `permissions`.",
        identifier: "PartnerDetailField",
      })
      .annotateKey({ description: "The field whose value cannot be kept." }),
  },
  {
    description:
      "A value cannot be kept; `field` names it. A name is empty, too long or holds control characters; a logo is not an HTTPS URL on the default port; an accent colour is not `#RRGGBB`, or has less than 3:1 contrast against white or against `#FAFAF9`; a return origin is not an origin (scheme, host and port: HTTPS, or HTTP on this machine alone), or there are more than a partner registers; a partner key was asked for a permission only people hold. Nothing was saved.",
    httpApiStatus: 422,
  }
) {}
