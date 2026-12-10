import * as Domain from "@alchemy.run/domain";
import { Access } from "./Access.model.ts";

/**
 * What the server itself reaches, in process only: the session reads a
 * workspace's standing and a presented key on every request; sign-in reads
 * an invitation by its id; the server adds a member, and accepts an
 * invitation for a person whose confirmed address it went to; its jobs
 * read a person's workspaces (the weekly digest). None of it
 * has the Session middleware, so it must never be served over the network.
 */
export class InternalApi extends Domain.Api(
  "access-internal",
  {
    model: Access,
    commands: ["AddMember", "AcceptInvitation", "RetireKey", "AddCustomer", "OffboardCustomer"],
    views: [
      "Standing",
      "Bearer",
      "Invitations",
      "InvitationsFor",
      "PartnerBearer",
      "ConnectDomain",
    ],
    streams: [],
    queries: ["WorkspacesOf", "Tenancy", "CustomerOf"],
  },
  {
    description:
      "Access as the server's session, sign-in and invitation route reach it, in process.",
  },
) {}
