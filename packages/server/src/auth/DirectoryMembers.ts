import { PealApi, ProvisionMember, RemoveMember } from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import type { WorkspaceRole } from "@peal/shared/Roles";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { OperationalStore } from "../db/OperationalStore.ts";
import { AuthService } from "./AuthContext.ts";

/**
 * Whether `email` is a plain address on exactly `domain`. Subdomains don't count: they were
 * not part of the DNS check.
 */
export const isEmailOnDomain = (email: string, domain: string): boolean => {
  const match = /^[^\s@,;:<>()[\]\\"]+@([^\s@,;:<>()[\]\\"]+)$/u.exec(email.trim().toLowerCase());

  return domain.length > 0 && match?.[1] === domain.trim().toLowerCase();
};

/** `conflict` marks a state the workspace has to change first; anything else can be retried. */
export class DirectoryMembersError extends Schema.TaggedError<
  DirectoryMembersError,
  { readonly brand: unique symbol }
>()("DirectoryMembersError", {
  conflict: Schema.Boolean,
  reason: Schema.String,
}) {}

export interface DirectoryMember {
  readonly userId: string;
  readonly workspaceId: string;
}

/** Changes workspace membership on behalf of the workspace's directory (SCIM). */
export interface DirectoryMembers {
  readonly provision: (
    member: DirectoryMember & { readonly role: WorkspaceRole },
  ) => Effect.Effect<void, DirectoryMembersError>;
  readonly remove: (member: DirectoryMember) => Effect.Effect<void, DirectoryMembersError>;
}

const ADOPT_RETRY = Schedule.exponential("1 second").pipe(Schedule.upTo({ times: 5 }));

const unexpected = (action: string) => (cause: { readonly _tag: string }) =>
  new DirectoryMembersError({
    conflict: false,
    reason: `Could not ${action} the workspace member (${cause._tag}).`,
  });

/** Runs directory changes as commands on the Workspace, so owners see and control the result. */
export const makeDirectoryMembers: Effect.Effect<
  DirectoryMembers,
  never,
  AuthService | typeof PealApi.Client.Identifier
> = Effect.gen(function* () {
  const auth = yield* AuthService;
  const peal = yield* PealApi.Client;

  return {
    provision: ({ role, userId, workspaceId }) =>
      Effect.gen(function* () {
        const headers = yield* auth.internalSystemHeaders("scim-provisioning");
        yield* peal
          .ProvisionMember(
            new ProvisionMember({
              role,
              userId: UserId.make(userId),
              workspaceId: WorkspaceId.make(workspaceId),
            }),
            { headers },
          )
          .pipe(
            Effect.catchTag("WorkspaceNotActive", () =>
              Effect.fail(
                new DirectoryMembersError({
                  conflict: true,
                  reason: "This workspace is no longer active.",
                }),
              ),
            ),
            Effect.mapError((err) =>
              err._tag === "DirectoryMembersError" ? err : unexpected("add")(err),
            ),
          );
      }),
    remove: ({ userId, workspaceId }) =>
      Effect.gen(function* () {
        const headers = yield* auth.internalSystemHeaders("scim-provisioning");
        yield* peal
          .RemoveMember(
            new RemoveMember({
              userId: UserId.make(userId),
              workspaceId: WorkspaceId.make(workspaceId),
            }),
            { headers },
          )
          .pipe(
            Effect.asVoid,
            Effect.catchTags({
              LastOwnerRequired: () =>
                Effect.fail(
                  new DirectoryMembersError({
                    conflict: true,
                    reason:
                      "This person is the workspace's only owner. Make someone else an owner first.",
                  }),
                ),
              MemberNotFound: () => Effect.void,
              WorkspaceNotActive: () => Effect.void,
            }),
            Effect.mapError((err) =>
              err._tag === "DirectoryMembersError" ? err : unexpected("remove")(err),
            ),
          );
      }),
  };
});

/**
 * Members synced by earlier versions exist only as membership rows. Adds the ones that still
 * have access to their Workspace, so owners can see, demote and remove them. Safe to repeat.
 */
export const adoptDirectoryMembers = (
  members: DirectoryMembers,
  listed: readonly DirectoryMember[],
): Effect.Effect<void, never, OperationalStore> =>
  Effect.gen(function* () {
    const store = yield* OperationalStore;
    yield* Effect.forEach(
      listed,
      (member) =>
        Effect.gen(function* () {
          const row = yield* store.getMembership(member.workspaceId, member.userId);
          if (row !== null) {
            yield* members.provision({ ...member, role: row.role }).pipe(
              Effect.retry({ schedule: ADOPT_RETRY, while: (err) => !err.conflict }),
              // An erased workspace has no member list to add anyone to.
              Effect.catchIf(
                (err) => err.conflict,
                () => Effect.void,
              ),
            );
          }
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning(
              `Could not list directory member ${member.userId} in workspace ${member.workspaceId}`,
              cause,
            ),
          ),
        ),
      { concurrency: 1, discard: true },
    );
  });
