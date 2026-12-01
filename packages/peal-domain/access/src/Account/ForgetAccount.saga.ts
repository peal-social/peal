import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Activity, DurableClock } from "effect/workflow";
import { system } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Erasure } from "../Erasure/Erasure.external.ts";
import { personSteps } from "../Erasure/Step.ts";
import { DeleteWorkspace } from "../Workspace/DeleteWorkspace.command.ts";
import { Memberships } from "../Workspace/Memberships.view.ts";
import { ownersIn } from "../Workspace/Membership.ts";
import { RemoveMember } from "../Workspace/RemoveMember.command.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { waitBetween } from "../Workspace/EraseWorkspace.saga.ts";
import { Account } from "./Account.aggregate.ts";
import { EndClosing } from "./CloseAccount.command.ts";

/** A closing's plan, ids only: the workspaces deleted with the account, those it leaves, or why it cannot close. */
const Plan = Schema.Struct({
  alone: Schema.Array(WorkspaceId),
  shared: Schema.Array(WorkspaceId),
  lastOwnerOf: Schema.Array(WorkspaceId),
});

/**
 * Forgets a person who closes their account, across every model.
 *
 * 1. `plan` reads their workspaces: those they alone belong to, those
 *    they share, and those they are the only owner of with others in it,
 *    which refuse the closing (`EndClosing` `lastOwner`, nothing forgotten).
 * 2. `hold`: the legal model keeps what the law has a host keep to
 *    identify them, sealed under its own keys, before anything is erased.
 * 3. `delete/<workspace>`: each workspace they alone belong to is deleted,
 *    as the system; its own erasure runs.
 * 4. `leave/<workspace>`: they leave each other one.
 * 5. `forget/<model>/<n>`: each model forgets them in the workspaces they
 *    left, which keep what they wrote without them (asked again after
 *    `wait/<model>/<n>` when it answers `wait`).
 * 6. `close`: sign-in forgets the account; then `EndClosing` `closed`.
 *
 * Every step is stored: a run stopped at any point resumes after its last
 * finished step, and each command is named after the person and the step.
 */
export class ForgetAccount extends Domain.Saga(
  "ForgetAccount",
  { key: UserId, input: {} },
  { description: "Forgets a person who closes their account, across every model, the legal hold first." },
) {}

export const ForgetAccountLive = ForgetAccount.toLayer(
  Effect.gen(function* () {
    const erasure = yield* Erasure;
    const accounts = yield* Account;
    const workspaces = yield* Workspace;
    const memberships = yield* Memberships;
    const asSystem = Effect.provideService(CurrentActor, system("ForgetAccount"));

    return Effect.fn(function* ({ key }) {
      const plan = yield* Activity.make({
        name: "plan",
        success: Plan,
        execute: Effect.gen(function* () {
          const mine = Option.getOrUndefined(yield* memberships.get(key).pipe(Effect.orDie));
          const alone: Array<WorkspaceId> = [];
          const shared: Array<WorkspaceId> = [];
          const lastOwnerOf: Array<WorkspaceId> = [];
          for (const [id, role] of Object.entries(mine?.workspaces ?? {})) {
            const workspaceId = WorkspaceId.make(id);
            const workspace = yield* workspaces.get(workspaceId);
            if (workspace._tag !== "Active") continue;
            const members = Object.keys(workspace.members);
            if (members.length === 1) alone.push(workspaceId);
            else if (role === "owner" && ownersIn(workspace.members) === 1) lastOwnerOf.push(workspaceId);
            else shared.push(workspaceId);
          }
          return { alone, shared, lastOwnerOf };
        }),
      });

      if (plan.lastOwnerOf.length > 0) {
        yield* Activity.make({
          name: "refuse",
          execute: accounts.send(new EndClosing({ userId: key, outcome: "lastOwner", workspaceIds: plan.lastOwnerOf }), { commandId: `closing:${key}:refused` }).pipe(Effect.orDie),
        });
        return;
      }

      yield* Activity.make({ name: "hold", execute: erasure.hold({ userId: key }).pipe(Effect.orDie) });

      for (const workspaceId of plan.alone) {
        yield* Activity.make({
          name: `delete/${workspaceId}`,
          execute: workspaces
            .send(new DeleteWorkspace({ workspaceId, name: "" }), { commandId: `closing:${key}:delete:${workspaceId}` })
            .pipe(asSystem, Effect.orDie),
        });
      }
      for (const workspaceId of plan.shared) {
        yield* Activity.make({
          name: `leave/${workspaceId}`,
          execute: workspaces
            .send(new RemoveMember({ workspaceId, userId: key }), { commandId: `closing:${key}:leave:${workspaceId}` })
            .pipe(asSystem, Effect.catchTag("MemberNotFound", () => Effect.void), Effect.orDie),
        });
      }

      for (const step of personSteps) {
        for (let n = 1; ; n += 1) {
          const outcome = yield* Activity.make({
            name: `forget/${step}/${n}`,
            success: Schema.Literals(["done", "wait"]),
            execute: erasure.forget({ step, userId: key, workspaceIds: plan.shared }).pipe(Effect.orDie),
          });
          if (outcome === "done") break;
          yield* DurableClock.sleep({ name: `wait/${step}/${n}`, duration: waitBetween, inMemoryThreshold: Duration.zero });
        }
      }

      yield* Activity.make({ name: "close", execute: erasure.close({ userId: key }).pipe(Effect.orDie) });
      yield* Activity.make({
        name: "closed",
        execute: accounts.send(new EndClosing({ userId: key, outcome: "closed", workspaceIds: [] }), { commandId: `closing:${key}:closed` }).pipe(Effect.orDie),
      });
    });
  }),
);
