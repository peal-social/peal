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
 * 1. `plan/1` reads their workspaces: those they alone belong to, those
 *    they share, and those they are the only owner of with others in it,
 *    which refuse the closing (`EndClosing` `lastOwner`, nothing forgotten).
 * 2. `hold`: the legal model keeps what the law has a host keep to
 *    identify them, sealed under its own keys, before anything is erased.
 * 3. Rounds, until a plan finds none of their workspaces left:
 *    `delete/<workspace>` deletes each they alone belong to, as the
 *    system, which reads its members again and keeps one somebody joined
 *    since (`StillShared`): that one is left instead; `leave/<workspace>`
 *    leaves each other one; then `plan/<n>` reads again, so a workspace
 *    made or joined while the account closes goes too. A workspace whose
 *    only owner they now are, with others in it (`LastOwner`), stops the
 *    run: `EndClosing` `lastOwner` names it, the account is open again,
 *    and what was deleted or left stays so. So do more than
 *    `maxRounds` rounds, which only a person joining as fast as the run
 *    leaves would cause.
 * 4. `forget/<model>/<n>`: each model forgets them in the workspaces they
 *    left, which keep what they wrote without them (asked again after
 *    `wait/<model>/<n>` when it answers `wait`).
 * 5. `close`: sign-in forgets the account, its sessions included.
 * 6. `sweep`: their workspaces are read once more, now that no session of
 *    theirs can make or join one: any made or joined between the last
 *    round and `close` is deleted or left (`sweep/delete/<workspace>`,
 *    `sweep/leave/<workspace>`), and the models forget them there
 *    (`sweep/forget/<model>/<n>`). One they are the only owner of, with
 *    others in it, cannot be left without an owner: it is named in the
 *    run's log, ids only, for staff to give another owner. Then
 *    `EndClosing` `closed`.
 *
 * Every step is stored: a run stopped at any point resumes after its last
 * finished step, and each command is named after the person and the step.
 */
export class ForgetAccount extends Domain.Saga(
  "ForgetAccount",
  { key: UserId, input: {} },
  { description: "Forgets a person who closes their account, across every model, the legal hold first." },
) {}

/** How many rounds of deleting and leaving a closing makes before it goes on; see `ForgetAccount`. */
export const maxRounds = 10;

/** What a round did: the workspaces it left, and those it could not, where the person is the only owner. */
interface Round {
  readonly left: ReadonlyArray<WorkspaceId>;
  readonly lastOwnerOf: ReadonlyArray<WorkspaceId>;
}

const anyIn = (plan: typeof Plan.Type) => plan.alone.length + plan.shared.length + plan.lastOwnerOf.length > 0;

export const ForgetAccountLive = ForgetAccount.toLayer(
  Effect.gen(function* () {
    const erasure = yield* Erasure;
    const accounts = yield* Account;
    const workspaces = yield* Workspace;
    const memberships = yield* Memberships;
    const asSystem = Effect.provideService(CurrentActor, system("ForgetAccount"));

    return Effect.fn(function* ({ key }) {
      /** Their workspaces now, ids only, under the step `name`. */
      const planned = (name: string) =>
        Activity.make({
          name,
          success: Plan,
          execute: Effect.gen(function* () {
            const mine = Option.getOrUndefined(yield* memberships.get(key).pipe(Effect.orDie));
            const alone: Array<WorkspaceId> = [];
            const shared: Array<WorkspaceId> = [];
            const lastOwnerOf: Array<WorkspaceId> = [];
            for (const [id, role] of Object.entries(mine?.workspaces ?? {})) {
              const workspaceId = WorkspaceId.make(id);
              const workspace = yield* workspaces.get(workspaceId);
              if (workspace._tag !== "Active" || workspace.members[key] === undefined) continue;
              const members = Object.keys(workspace.members);
              if (members.length === 1) alone.push(workspaceId);
              else if (role === "owner" && ownersIn(workspace.members) === 1) lastOwnerOf.push(workspaceId);
              else shared.push(workspaceId);
            }
            return { alone, shared, lastOwnerOf };
          }),
        });

      /**
       * Deletes each workspace they alone belong to, leaving instead one
       * somebody joined since, and leaves each other one, under steps and
       * commands named with `step`.
       */
      const removed = (step: string, plan: typeof Plan.Type) =>
        Effect.gen(function* () {
          const toLeave: Array<WorkspaceId> = [...plan.shared];
          for (const workspaceId of plan.alone) {
            const outcome = yield* Activity.make({
              name: `${step}delete/${workspaceId}`,
              success: Schema.Literals(["deleted", "shared"]),
              execute: workspaces
                .send(new DeleteWorkspace({ workspaceId, name: "" }), { commandId: `closing:${key}:${step}delete:${workspaceId}` })
                .pipe(
                  asSystem,
                  Effect.as("deleted" as const),
                  Effect.catchTag("StillShared", () => Effect.succeed("shared" as const)),
                  Effect.orDie,
                ),
            });
            if (outcome === "shared") toLeave.push(workspaceId);
          }
          const left: Array<WorkspaceId> = [];
          const lastOwnerOf: Array<WorkspaceId> = [...plan.lastOwnerOf];
          for (const workspaceId of toLeave) {
            const outcome = yield* Activity.make({
              name: `${step}leave/${workspaceId}`,
              success: Schema.Literals(["left", "lastOwner"]),
              execute: workspaces
                .send(new RemoveMember({ workspaceId, userId: key }), { commandId: `closing:${key}:${step}leave:${workspaceId}` })
                .pipe(
                  asSystem,
                  Effect.as("left" as const),
                  Effect.catchTag("MemberNotFound", () => Effect.succeed("left" as const)),
                  Effect.catchTag("LastOwner", () => Effect.succeed("lastOwner" as const)),
                  Effect.orDie,
                ),
            });
            if (outcome === "left") left.push(workspaceId);
            else lastOwnerOf.push(workspaceId);
          }
          return { left, lastOwnerOf } satisfies Round;
        });

      const refuse = (workspaceIds: ReadonlyArray<WorkspaceId>) =>
        Activity.make({
          name: "refuse",
          execute: accounts
            .send(new EndClosing({ userId: key, outcome: "lastOwner", workspaceIds: [...workspaceIds] }), { commandId: `closing:${key}:refused` })
            .pipe(Effect.orDie),
        });

      /** Each model forgets them in the workspaces they left, asked again while one answers `wait`. */
      const forgotten = (step: string, workspaceIds: ReadonlyArray<WorkspaceId>) =>
        Effect.gen(function* () {
          for (const model of personSteps) {
            for (let n = 1; ; n += 1) {
              const outcome = yield* Activity.make({
                name: `${step}forget/${model}/${n}`,
                success: Schema.Literals(["done", "wait"]),
                execute: erasure.forget({ step: model, userId: key, workspaceIds: [...workspaceIds] }).pipe(Effect.orDie),
              });
              if (outcome === "done") break;
              yield* DurableClock.sleep({ name: `${step}wait/${model}/${n}`, duration: waitBetween, inMemoryThreshold: Duration.zero });
            }
          }
        });

      const first = yield* planned("plan/1");
      if (first.lastOwnerOf.length > 0) return yield* refuse(first.lastOwnerOf);

      yield* Activity.make({ name: "hold", execute: erasure.hold({ userId: key }).pipe(Effect.orDie) });

      const left: Array<WorkspaceId> = [];
      let plan = first;
      for (let n = 1; n <= maxRounds && anyIn(plan); n += 1) {
        const round = yield* removed(`${n}/`, plan);
        left.push(...round.left);
        if (round.lastOwnerOf.length > 0) return yield* refuse(round.lastOwnerOf);
        plan = yield* planned(`plan/${n + 1}`);
      }

      yield* forgotten("", left);
      yield* Activity.make({ name: "close", execute: erasure.close({ userId: key }).pipe(Effect.orDie) });

      // No session of theirs is left to make or join a workspace: what came in between goes now.
      const late = yield* planned("sweep/plan");
      if (anyIn(late)) {
        const swept = yield* removed("sweep/", late);
        if (swept.left.length > 0) yield* forgotten("sweep/", swept.left);
        if (swept.lastOwnerOf.length > 0) {
          yield* Effect.logError("A closed account is still the only owner of workspaces others use", {
            workspaceIds: swept.lastOwnerOf,
          });
        }
      }

      yield* Activity.make({
        name: "closed",
        execute: accounts.send(new EndClosing({ userId: key, outcome: "closed", workspaceIds: [] }), { commandId: `closing:${key}:closed` }).pipe(Effect.orDie),
      });
    });
  }),
);
