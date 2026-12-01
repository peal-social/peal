import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { readBilling } from "../Grants.ts";
import { Workspace } from "./Workspace.aggregate.ts";

/**
 * Which customer pays for a workspace, as its own members read it: the
 * paying workspace's id, the workspace itself when it pays, or null while
 * billing has not billed it to anyone (it then pays for itself once it
 * first claims or counts). The members of a workspace another pays for
 * read only that it does: the money is the paying workspace's.
 */
export class Billed extends Domain.View(
  "Billed",
  {
    from: [Workspace],
    key: Workspace,
    middleware: [Session],
    rejects: [MissingPermission],
    state: Schema.Struct({ customerId: Schema.NullOr(WorkspaceId) }),
    initial: { customerId: null },
    evolve: {
      WorkspaceBilled: (_, e) => ({ customerId: e.customerId }),
    },
  },
  {
    description:
      "Which customer pays for this workspace: the paying workspace's id (this one's when it pays for itself), or null before it was billed to any. Needs billing:read in this workspace.",
  },
) {}

/** A member of that workspace with billing:read. */
export const BilledLive = Billed.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith(readBilling, request.key.id);
    }),
  ),
);
