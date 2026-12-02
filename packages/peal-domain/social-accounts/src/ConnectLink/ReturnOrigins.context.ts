import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * The origins a connect link made in the current request may send its
 * holder back to, exactly (`https://app.example.com`): those the
 * workspace's partner registered, read as the request arrives. Empty when
 * the workspace has no partner, so no link of it takes a `returnUrl`.
 */
export class CurrentReturnOrigins extends Domain.RequestContext<CurrentReturnOrigins>()(
  "Peal/SocialAccounts/CurrentReturnOrigins",
  Schema.Array(Schema.String),
) {}
