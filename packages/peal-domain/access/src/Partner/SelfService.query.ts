import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readPartner } from "../Grants.ts";
import { Partnering } from "./Partnering.middleware.ts";
import { PartnerTerms } from "./PartnerTerms.context.ts";

/** Whether this server lets the caller's workspace's people open a partner account themselves. */
export class SelfService extends Domain.Query(
  "SelfService",
  {
    input: {},
    success: Schema.Struct({ canOpen: Schema.Boolean }),
    middleware: [Session, Partnering],
    rejects: [MissingPermission],
  },
  {
    description:
      "Whether this server lets a workspace's people open a partner account themselves (`canOpen`); otherwise its staff do. Needs partner:read.",
  },
) {}

export const SelfServiceLive = SelfService.toLayer(
  Effect.succeed(
    Effect.fn(function* () {
      yield* memberWith(readPartner);
      const { selfService } = yield* PartnerTerms;

      return { canOpen: selfService };
    }),
  ),
);
