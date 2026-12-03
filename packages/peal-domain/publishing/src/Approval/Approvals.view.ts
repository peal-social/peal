import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readPosts } from "../Permissions.ts";
import { Approvals as Choice } from "./ChooseApprovals.command.ts";
import { Settings } from "./Settings.aggregate.ts";

/** Which of a workspace's posts wait for an approval. */
export class Approvals extends Domain.View(
  "Approvals",
  {
    from: [Settings],
    key: Settings,
    middleware: [Session],
    rejects: [MissingPermission],
    state: Schema.Struct({ approvals: Choice }),
    initial: { approvals: "never" },
    evolve: {
      ApprovalsChosen: (_, e) => ({ approvals: e.approvals }),
    },
  },
  {
    description:
      "Which of the workspace's posts wait for an approval; never until it chooses. Needs post:read.",
  },
) {}

/** A member of that workspace with post:read. */
export const ApprovalsLive = Approvals.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith(readPosts, request.key.id);
    }),
  ),
);
