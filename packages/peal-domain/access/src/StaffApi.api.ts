import * as Domain from "@alchemy.run/domain";
import { Access } from "./Access.model.ts";

/**
 * What the server's staff reach when a workspace or a person asks for
 * help: a workspace by its id or slug, and the workspaces a person is in.
 * Nothing to change: members manage their own.
 */
export class StaffApi extends Domain.Api(
  "access-staff",
  {
    model: Access,
    commands: ["GrantPartner"],
    views: [],
    streams: [],
    queries: ["Oversight", "Belongings"],
  },
  { description: "Workspaces and the people in them, as the server's staff read them." },
) {}
