import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { maxLogoUrlLength, maxReturnOrigins, PartnerName } from "./Details.ts";
import { PartnerDetailsInvalid } from "./PartnerDetailsInvalid.rejection.ts";
import { PartnerNotFound } from "./PartnerNotFound.rejection.ts";

/** What the partner's customers see of it, and where its hosted pages may send them back, as they now stand. */
export class PartnerChanged extends Domain.Event("PartnerChanged", {
  name: PartnerName,
  logoUrl: Schema.NullOr(Schema.String),
  accentColor: Schema.NullOr(Schema.String),
  returnOrigins: Schema.Array(Schema.String),
  connectOrigin: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  previousConnectOrigin: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
}) {}

/**
 * Change what the partner's customers see of it (its name, logo and accent
 * colour) and where its hosted pages may send them back. What is left out
 * stays as it is; null removes the logo or the colour; the origins given
 * replace the whole list. Needs partner:manage.
 */
export class UpdatePartner extends Domain.Command(
  "UpdatePartner",
  {
    middleware: [Session, Audited],
    input: {
      workspaceId: WorkspaceId,
      name: Schema.optionalKey(PartnerName),
      logoUrl: Schema.String.check(Schema.isMaxLength(maxLogoUrlLength)).pipe(
        Schema.NullOr,
        Schema.optionalKey,
      ),
      accentColor: Schema.String.check(Schema.isMaxLength(64)).pipe(
        Schema.NullOr,
        Schema.optionalKey,
      ),
      returnOrigins: Schema.optionalKey(
        Schema.Array(Schema.String.check(Schema.isMaxLength(maxLogoUrlLength))).check(
          Schema.isMaxLength(maxReturnOrigins * 2),
        ),
      ),
      connectOrigin: Schema.String.check(Schema.isMaxLength(maxLogoUrlLength)).pipe(
        Schema.NullOr,
        Schema.optionalKey,
      ),
    },
    events: [PartnerChanged],
    rejects: [MissingPermission, PartnerNotFound, PartnerDetailsInvalid],
  },
  {
    description:
      "Changes what the partner's customers see on its hosted pages (name, logo, accent colour) and the origins those pages may send them back to. What is left out stays; null removes the logo or the colour; the origins given replace the list. Needs partner:manage.",
  },
) {}
