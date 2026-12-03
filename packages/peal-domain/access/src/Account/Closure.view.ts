import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { NotSignedIn } from "peal-domain-shared/NotSignedIn.rejection";
import { signedIn } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Account } from "./Account.aggregate.ts";
import { NotYourAccount } from "./CloseAccount.command.ts";

/**
 * How a person's account closing stands, as they read it: never asked
 * (`Open`), under way since `since` (`Closing`), refused at `at` because
 * they are the only owner of the workspaces in `workspaceIds`, which others
 * use (`Refused`, the account open again), or done (`Closed`).
 */
export const ClosureState = Schema.Union([
  Schema.TaggedStruct("Open", {}),
  Schema.TaggedStruct("Closing", { since: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Refused", {
    reason: Schema.Literals(["lastOwner"]),
    workspaceIds: Schema.Array(WorkspaceId),
    at: Schema.DateTimeUtc,
  }),
  Schema.TaggedStruct("Closed", { at: Schema.DateTimeUtc }),
]);
export type ClosureState = typeof ClosureState.Type;

/**
 * How the closing of one's own account ended, or that it is still under
 * way: `CloseAccount` answers at once, and the run that forgets the person
 * ends later, closed or refused. Only the person reads their own.
 */
export class Closure extends Domain.View(
  "Closure",
  {
    from: [Account],
    key: Account,
    middleware: [Session],
    rejects: [NotSignedIn, NotYourAccount],
    state: ClosureState,
    initial: { _tag: "Open" },
    evolve: {
      AccountClosing: (_, __, { at }) => ({ _tag: "Closing" as const, since: at }),
      ClosureRefused: (_, e, { at }) => ({
        _tag: "Refused" as const,
        reason: e.reason,
        workspaceIds: e.workspaceIds,
        at,
      }),
      AccountClosed: (_, __, { at }) => ({ _tag: "Closed" as const, at }),
    },
  },
  {
    description:
      "How the closing of your own account stands: `Open` (never asked, or asked again after a refusal), `Closing` since when, `Refused` because you are the only owner of workspaces others use (their ids: give each another owner, then ask again), or `Closed`. Only you read your own.",
  },
) {}

/** The person themself, whatever workspace they name. */
export const ClosureLive = Closure.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      const person = yield* signedIn();
      if (person.userId !== request.key.id) return yield* NotYourAccount.make();
    }),
  ),
);
