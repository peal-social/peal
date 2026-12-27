import { PealApi, ProvisionMember, RemoveMember } from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import type { WorkspaceRole } from "@peal/shared/Roles";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import type { OperationalStoreShape } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { CommittedDomain } from "../runtime/CommittedDomain.ts";
import { listMembersWithoutAccount } from "../runtime/DomainObjectOwnership.ts";
import { AuthService } from "./AuthContext.ts";

/**
 * Whether `email` is a plain address on exactly `domain`. Subdomains don't count: they were
 * not part of the DNS check.
 */
export const isEmailOnDomain = (email: string, domain: string): boolean => {
  const match = /^[^\s@,;:<>()[\]\\"]+@([^\s@,;:<>()[\]\\"]+)$/u.exec(email.trim().toLowerCase());

  return match?.[1] === domain.trim().toLowerCase();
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

/** Changes workspace membership for the workspace's directory (SCIM) and for account deletions. */
export interface DirectoryMembers {
  /** Adds the person, or changes nothing if they are a member already. */
  readonly provision: (
    member: DirectoryMember & { readonly role: WorkspaceRole },
  ) => Effect.Effect<void, DirectoryMembersError>;
  readonly remove: (member: DirectoryMember) => Effect.Effect<void, DirectoryMembersError>;
  /** The role the workspace lists for the person, or null if it lists none. */
  readonly roleOf: (
    member: DirectoryMember,
  ) => Effect.Effect<WorkspaceRole | null, DirectoryMembersError>;
}

/**
 * The role a directory gives. Only the workspace gives another one, and it lists who has it. So a
 * row with another role, for someone the workspace doesn't list, is left from a membership that
 * ended and must not decide the new one.
 */
const DIRECTORY_ROLE: WorkspaceRole = "editor";

/** For the passes that run once, as the server starts and the domain may not answer yet. */
const STARTUP_RETRY = Schedule.exponential("1 second").pipe(Schedule.upTo({ times: 5 }));

const unexpected = (action: string) => (cause: { readonly _tag: string }) =>
  new DirectoryMembersError({
    conflict: false,
    reason: `Could not ${action} the workspace member (${cause._tag}).`,
  });

/** Runs directory changes as commands on the Workspace, so owners see and control the result. */
export const makeDirectoryMembers: Effect.Effect<
  DirectoryMembers,
  never,
  AuthService | CommittedDomain | typeof PealApi.Client.Identifier
> = Effect.gen(function* () {
  const auth = yield* AuthService;
  const committed = yield* CommittedDomain;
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
            Effect.mapError((error) =>
              error._tag === "DirectoryMembersError" ? error : unexpected("add")(error),
            ),
          );
      }),
    remove: ({ userId, workspaceId }) =>
      Effect.gen(function* () {
        const headers = yield* auth.internalSystemHeaders("member-removal");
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
              WorkspaceNotActive: () => Effect.void,
            }),
            Effect.mapError((error) =>
              error._tag === "DirectoryMembersError" ? error : unexpected("remove")(error),
            ),
          );
      }),
    // Not the members view: it can still show the role from before the latest change.
    roleOf: ({ userId, workspaceId }) =>
      committed
        .workspace(WorkspaceId.make(workspaceId))
        .pipe(
          Effect.map((state) => (state._tag === "Active" ? (state.members[userId] ?? null) : null)),
        ),
  };
});

/**
 * Gives someone in the directory access to the workspace, or updates the name and address of a
 * member. The row that grants access is written before the Workspace learns about the person: an
 * owner can only change or remove a listed member, so that change always finds a row to act on.
 *
 * Returns whether the person joined with this call. A row found for someone the Workspace doesn't
 * list is one that an earlier removal has not reached yet.
 */
export const syncDirectoryMember = (
  store: OperationalStoreShape,
  members: DirectoryMembers,
  person: DirectoryMember & { readonly email: string; readonly name: string },
): Effect.Effect<boolean, DirectoryMembersError> =>
  Effect.gen(function* () {
    const { userId, workspaceId } = person;
    const listed = yield* members.roleOf(person);
    const saved = yield* store.saveMemberProfile({
      ...person,
      mfaEnabled: false,
      role: DIRECTORY_ROLE,
    });
    yield* members
      .provision({ role: DIRECTORY_ROLE, userId, workspaceId })
      .pipe(
        Effect.onError(() =>
          saved.added
            ? store.deleteMembership(workspaceId, userId).pipe(Effect.ignore)
            : Effect.void,
        ),
      );
    if (!saved.added && listed !== null) {
      return false;
    }

    // The workspace has the last word on the role, above all over a row from before this call.
    const role = yield* members.roleOf(person);
    if (role !== null && role !== saved.role) {
      yield* store.upsertMembership({ ...person, mfaEnabled: false, role });
    }

    return true;
  }).pipe(
    Effect.catchTag("OperationalStoreError", (error) =>
      Effect.fail(new DirectoryMembersError({ conflict: false, reason: error.reason })),
    ),
  );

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
          if (row !== null && (yield* members.roleOf(member)) === null) {
            yield* members.provision({ ...member, role: DIRECTORY_ROLE }).pipe(
              Effect.retry({ schedule: STARTUP_RETRY, while: (error) => !error.conflict }),
              // An erased workspace has no member list to add anyone to.
              Effect.catchIf(
                (error) => error.conflict,
                () => Effect.void,
              ),
            );
            const role = yield* members.roleOf(member);
            if (role !== null && role !== row.role) {
              yield* store.upsertMembership({ ...row, role });
            }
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

/**
 * Takes people whose account is gone out of their workspaces, so that they stop counting as owners.
 * Safe to repeat.
 */
export const removeMembersWithoutAccount = (
  members: DirectoryMembers,
  sql: SqlClient,
): Effect.Effect<void, SqlError | Schema.SchemaError> =>
  listMembersWithoutAccount(sql).pipe(
    Effect.flatMap(
      Effect.forEach(
        (member) =>
          members.remove(member).pipe(
            Effect.retry({ schedule: STARTUP_RETRY, while: (error) => !error.conflict }),
            // A workspace whose only owner is gone needs someone to give it a new one.
            Effect.catchCause((cause) =>
              Effect.logWarning(
                `Could not remove deleted account ${member.userId} from workspace ${member.workspaceId}`,
                cause,
              ),
            ),
          ),
        { concurrency: 1, discard: true },
      ),
    ),
  );
