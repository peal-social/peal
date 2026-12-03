import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { Members } from "peal-domain-notifications/Systems/Members.external";
import type { Role } from "peal-domain-shared/Role";
import { UserId } from "peal-domain-shared/User.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { roleTable } from "../Auth/Roles.ts";
import { People } from "./People.ts";

/** One member as a request of theirs would be decided now. */
export interface Acting {
  readonly userId: UserId;
  readonly permissions: ReadonlyArray<string>;
}

/**
 * A workspace's members as a request of theirs would be decided now: their
 * role from the access model's `Standing`, its permissions from the
 * server's role table, and nothing for a banned account, a closed one, or
 * one without the second step the workspace requires. Read fresh each
 * time, never cached. Also the weekly digest's check of each workspace.
 */
export class Workforce extends Context.Service<
  Workforce,
  {
    readonly name: (workspaceId: WorkspaceId) => Effect.Effect<Option.Option<string>>;
    readonly acting: (workspaceId: WorkspaceId) => Effect.Effect<ReadonlyArray<Acting>>;
    readonly one: (
      workspaceId: WorkspaceId,
      userId: UserId,
    ) => Effect.Effect<Option.Option<Acting>>;
  }
>()("Peal/Notifications/Workforce") {}

export const WorkforceLive = Layer.effect(
  Workforce,
  Effect.gen(function* () {
    const access = yield* AccessInternalApi.Client;
    const people = yield* People;
    const context = yield* Effect.context<Domain.Api.ClientKey<"access-internal">>();
    const standingOf = (workspaceId: WorkspaceId) =>
      access.Standing.get(workspaceId, { atLeast: [] }).pipe(Effect.orDie, Effect.provide(context));
    const actingAs = (userId: UserId, role: Role, twoStepRequired: boolean) =>
      Effect.map(people.find(userId), (found) =>
        Option.flatMap(found, (person) =>
          person.banned || (twoStepRequired && !person.twoFactor)
            ? Option.none()
            : Option.some({ userId, permissions: roleTable[role] }),
        ),
      );
    return Workforce.of({
      name: (workspaceId) =>
        Effect.map(standingOf(workspaceId), (standing) =>
          standing === null || standing.name === "" ? Option.none() : Option.some(standing.name),
        ),
      acting: (workspaceId) =>
        Effect.gen(function* () {
          const standing = yield* standingOf(workspaceId);
          if (standing === null) return [];
          const each = yield* Effect.forEach(
            Object.entries(standing.members),
            ([userId, role]) => actingAs(UserId.make(userId), role, standing.twoStepRequired),
            { concurrency: 8 },
          );
          return each.flatMap(Option.toArray);
        }),
      one: (workspaceId, userId) =>
        Effect.gen(function* () {
          const standing = yield* standingOf(workspaceId);
          const role = standing?.members[userId];
          return standing === null || role === undefined
            ? Option.none()
            : yield* actingAs(userId, role, standing.twoStepRequired);
        }),
    });
  }),
);

/**
 * The notifications model's `Members`, over {@link Workforce}: every
 * member holding one of the permissions asked, each with those they hold;
 * one person's permissions, or null once they are no longer a member.
 */
export const MembersLive = Members.toLayer(
  Effect.gen(function* () {
    const workforce = yield* Workforce;
    return {
      list: ({ workspaceId, permissions }) =>
        Effect.map(workforce.acting(workspaceId), (acting) => ({
          members: acting.flatMap((member) => {
            const held = permissions.filter((permission) =>
              member.permissions.includes(permission),
            );
            return held.length === 0 ? [] : [{ userId: member.userId, permissions: held }];
          }),
        })),
      member: ({ workspaceId, userId }) =>
        Effect.map(workforce.one(workspaceId, userId), (found) => ({
          permissions: Option.match(found, {
            onNone: () => null,
            onSome: (member) => [...member.permissions],
          }),
        })),
    };
  }),
);
