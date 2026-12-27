import type { AuthContext, Where } from "better-auth";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { OperationalStoreError, OperationalStoreShape } from "../db/OperationalStore.ts";

type AuthAdapter = Pick<AuthContext["adapter"], "deleteMany" | "findMany">;

export class DirectoryErasureError extends Schema.TaggedError<
  DirectoryErasureError,
  { readonly brand: unique symbol }
>()("DirectoryErasureError", {
  reason: Schema.String,
}) {}

const BindingRow = Schema.Struct({ provisioningDomainId: Schema.String });

const ExpiredTombstoneRow = Schema.Struct({
  id: Schema.String,
  provisioningDomainId: Schema.String,
  userId: Schema.String,
});

const IdRow = Schema.Struct({ id: Schema.String });
const PersonRow = Schema.Struct({ userId: Schema.String });

/** Better Auth returns 100 rows unless told otherwise. */
const EVERY_ROW = 2_147_483_647;
/** People handled per query, well below the number of values PostgreSQL accepts. */
const PEOPLE_PER_QUERY = 500;

/** Name of a workspace's directory connection. */
export const directoryConnectionId = (workspaceId: string) => `scim_${workspaceId}`;

const failed = (cause: unknown) => new DirectoryErasureError({ reason: String(cause) });

const findRows = <A>(
  adapter: AuthAdapter,
  row: Schema.Decoder<A>,
  model: string,
  where: Where[] = [],
): Effect.Effect<readonly A[], DirectoryErasureError> =>
  Effect.tryPromise({
    catch: failed,
    try: () => adapter.findMany<object>({ limit: EVERY_ROW, model, where }),
  }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(row))),
    Effect.catchTag("SchemaError", (error) => Effect.fail(failed(error))),
  );

const deleteRows = (
  adapter: AuthAdapter,
  model: string,
  where: Where[],
): Effect.Effect<void, DirectoryErasureError> =>
  Effect.tryPromise({
    catch: failed,
    try: () => adapter.deleteMany({ model, where }),
  }).pipe(Effect.asVoid);

/**
 * Removes an unclaimed SCIM-provisioned user immediately upon SCIM `DELETE /Users/:id` when:
 * - zero `scimUser` rows remain across all workspaces (rules out soft deactivation `active=false`
 *   and users provisioned by another workspace's directory),
 * - `emailVerified === false`,
 * - zero `account` sign-in methods exist, and
 * - zero memberships remain in any other workspace.
 *
 * Also cleans up `scimProjectionGrant`, `scimIdentityTombstone`, and `scimSubject` so neither
 * PostgreSQL nor the in-memory adapter retains orphaned directory records for unclaimed accounts.
 */
export const deleteUnclaimedDeprovisionedUser = (
  adapter: AuthAdapter,
  store: OperationalStoreShape,
  userId: string,
): Effect.Effect<boolean, DirectoryErasureError | OperationalStoreError> =>
  Effect.gen(function* () {
    const remainingDirectoryEntries = yield* findRows(adapter, PersonRow, "scimUser", [
      { field: "userId", value: userId },
    ]);
    if (remainingDirectoryEntries.length > 0) {
      return false;
    }

    const unconfirmed = { field: "emailVerified", value: false };
    const unverifiedUser = yield* findRows(adapter, IdRow, "user", [
      { field: "id", value: userId },
      unconfirmed,
    ]);
    if (unverifiedUser.length === 0) {
      return false;
    }

    const signInMethods = yield* findRows(adapter, PersonRow, "account", [
      { field: "userId", value: userId },
    ]);
    if (signInMethods.length > 0) {
      return false;
    }

    const memberships = yield* store.listMembershipsForUser(userId);
    if (memberships.length > 0) {
      return false;
    }

    const forUser = [{ field: "userId", value: userId }];
    yield* deleteRows(adapter, "scimProjectionGrant", forUser);
    yield* deleteRows(adapter, "scimIdentityTombstone", forUser);
    yield* deleteRows(adapter, "scimSubject", forUser);
    yield* deleteRows(adapter, "user", [{ field: "id", value: userId }, unconfirmed]);

    return true;
  });

/**
 * Prunes SCIM identity tombstones whose `deletedAt` timestamp is older than `olderThanMs`.
 * Before removing each expired tombstone, cleans up any unclaimed deprovisioned user still
 * orphaned from earlier releases so pruning a tombstone never strands an unclaimed account.
 */
export const pruneExpiredScimTombstones = (
  adapter: AuthAdapter,
  store: OperationalStoreShape,
  olderThanMs: number,
): Effect.Effect<number, DirectoryErasureError | OperationalStoreError> =>
  Effect.gen(function* () {
    const cutoff = DateTime.toDate(DateTime.makeUnsafe(olderThanMs));
    const expired = yield* findRows(adapter, ExpiredTombstoneRow, "scimIdentityTombstone", [
      {
        field: "deletedAt",
        operator: "lt",
        value: cutoff,
      },
    ]);

    for (const row of expired) {
      yield* deleteUnclaimedDeprovisionedUser(adapter, store, row.userId);
      yield* deleteRows(adapter, "scimIdentityTombstone", [{ field: "id", value: row.id }]);
    }

    return expired.length;
  });

/**
 * Deletes the accounts among `userIds` that exist only because a directory added them: nobody
 * confirmed the address, nothing can sign in to them, and no other workspace lists them.
 */
const deleteUnclaimedAccounts = (
  adapter: AuthAdapter,
  store: OperationalStoreShape,
  workspaceId: string,
  userIds: readonly string[],
): Effect.Effect<void, DirectoryErasureError | OperationalStoreError> =>
  Effect.gen(function* () {
    const unconfirmed = { field: "emailVerified", value: false };
    const signInMethods = yield* findRows(adapter, PersonRow, "account", [
      { field: "userId", operator: "in", value: [...userIds] },
    ]);
    const canSignIn = new Set(signInMethods.map((row) => row.userId));
    const people = yield* findRows(adapter, IdRow, "user", [
      { field: "id", operator: "in", value: [...userIds] },
      unconfirmed,
    ]);

    for (const { id } of people.filter((person) => !canSignIn.has(person.id))) {
      const memberships = yield* store.listMembershipsForUser(id);
      if (memberships.every((membership) => membership.workspaceId === workspaceId)) {
        yield* deleteRows(adapter, "user", [{ field: "id", value: id }, unconfirmed]);
      }
    }
  });

/** Deletes everything a workspace's directory sent. Safe to repeat after a failure. */
export const deleteDirectoryData = (
  adapter: AuthAdapter,
  store: OperationalStoreShape,
  workspaceId: string,
): Effect.Effect<void, DirectoryErasureError | OperationalStoreError> =>
  Effect.gen(function* () {
    const inWorkspace = { field: "provisioningDomainId", value: workspaceId };
    // Every directory change ends by updating this row, so one still in progress fails without it.
    yield* deleteRows(adapter, "scimConnectionBinding", [inWorkspace]);

    const present = yield* findRows(adapter, PersonRow, "scimUser", [inWorkspace]);
    const removed = yield* findRows(adapter, PersonRow, "scimIdentityTombstone", [inWorkspace]);
    const people = globalThis.Array.from(
      new Set([...present, ...removed].map((row) => row.userId)),
    );
    for (let start = 0; start < people.length; start += PEOPLE_PER_QUERY) {
      const batch = people.slice(start, start + PEOPLE_PER_QUERY);
      const elsewhere = yield* findRows(adapter, PersonRow, "scimUser", [
        { field: "userId", operator: "in", value: batch },
        { ...inWorkspace, operator: "ne" },
      ]);
      const inOthers = new Set(elsewhere.map((row) => row.userId));
      const onlyHere = batch.filter((userId) => !inOthers.has(userId));
      if (Array.isReadonlyArrayNonEmpty(onlyHere)) {
        yield* deleteRows(adapter, "scimSubject", [
          { field: "userId", operator: "in", value: onlyHere },
        ]);
        yield* deleteUnclaimedAccounts(adapter, store, workspaceId, onlyHere);
      }
    }

    yield* deleteRows(adapter, "scimGroupMember", [
      { field: "connectionId", value: directoryConnectionId(workspaceId) },
    ]);
    // The people come last, so that a retry still finds them.
    for (const model of ["scimProjectionGrant", "scimGroup", "scimIdentityTombstone", "scimUser"]) {
      yield* deleteRows(adapter, model, [inWorkspace]);
    }
  });

/**
 * Earlier versions kept a directory's data when its workspace was deleted. Only that deletes the
 * directory settings of a workspace, so data without settings is left over.
 */
export const deleteLeftoverDirectories = (
  adapter: AuthAdapter,
  store: OperationalStoreShape,
): Effect.Effect<void, DirectoryErasureError | OperationalStoreError> =>
  Effect.gen(function* () {
    const bindings = yield* findRows(adapter, BindingRow, "scimConnectionBinding");
    for (const { provisioningDomainId } of bindings) {
      if ((yield* store.getScimConfig(provisioningDomainId)) === null) {
        yield* deleteDirectoryData(adapter, store, provisioningDomainId);
      }
    }
  });
