import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { staffOnly } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { Belonging, belongingsOf } from "./Belonging.ts";
import { Memberships } from "./Memberships.view.ts";
import { Workspace } from "./Workspace.aggregate.ts";

/** The workspaces a person is a member of, as the server's staff read them. */
export class Belongings extends Domain.Query(
  "Belongings",
  {
    input: { userId: UserId },
    success: Schema.Struct({ workspaces: Schema.Array(Belonging) }),
    middleware: [Session],
    rejects: [StaffOnly],
  },
  {
    description:
      "The workspaces a person is a member of, by name, with their role in each and whether each requires two-step verification. Staff only.",
  },
) {}

export const BelongingsLive = Belongings.toLayer(
  Effect.gen(function* () {
    const memberships = yield* Memberships;
    const workspaces = yield* Workspace;

    return Effect.fn(function* ({ userId }) {
      yield* staffOnly();

      return { workspaces: yield* belongingsOf(memberships, workspaces, userId) };
    });
  }),
);
