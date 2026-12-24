import * as Domain from "@alchemy.run/domain";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import * as Schema from "effect/Schema";

/** The address the member named by the command signs in with, or `null` if nobody knows it. */
export class MemberAddress extends Domain.RequestContext<MemberAddress>()(
  "Peal/MemberAddress",
  Schema.Struct({ email: Schema.NullOr(Schema.String) }),
) {}

/**
 * Looks up the member's address on the server. A workspace lists its members by id only, and its
 * invitations by address, so it can't tell by itself which invitations are for which member.
 */
export class MemberDirectory extends RpcMiddleware.Service<
  MemberDirectory,
  { provides: MemberAddress }
>()("Peal/MemberDirectory") {}
