import {
  scrubbedSocialDisplayName,
  scrubbedSocialExternalAccountId,
  scrubbedSocialHandle,
} from "@peal/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { WriterFencedError, WriterFenceShape } from "../db/WriterFence.ts";

/**
 * Which workspace a stored domain object belongs to. An object is named `Peal.<Class>/<key>`, and a
 * key only means a workspace id for some classes: the same text can be a post's id in another. So
 * ownership always starts from the class, never from the key or the stored text alone.
 *
 * - `WORKSPACE_KEYED_AGGREGATES` and every view are keyed by the workspace's id.
 * - `AdCampaignSnapshot` keys start with the workspace's id and a colon, which ids can't contain.
 * - Every other aggregate records `workspaceId` in its state. When the state is gone (an instance
 *   that was forgotten or deleted), the events it still holds tell.
 * - A policy, or a scan of a view's run, is keyed `<Source>/<id>` and belongs with that source.
 *
 * Anything else (the instance directory, a run's root and relays) is shared by all workspaces.
 *
 * The owner is the `workspaceId` field of the stored state or event itself. The same text can stand
 * anywhere else in the value, for instance as a key of a post's alt texts, so finding the text only
 * selects the rows worth parsing.
 */
export const WORKSPACE_KEYED_AGGREGATES: readonly string[] = [
  "BillingAccount",
  "Queue",
  "Workspace",
];

const VIEW_CLASS = /^Peal\.\w+View(?:V\d+)?$/u;
const AGGREGATE_CLASS = /^Peal\.(\w+)Aggregate$/u;
const POLICY_CLASS = /^Peal\.\w+Policy$/u;
const RUN_CLASS = /^Peal\.\w+Run$/u;
const SCAN_PREFIX = "~scan/";

const OWNER_TEXT = '"workspaceId":"';

const ownerText = (workspaceId: string): string => `${OWNER_TEXT}${workspaceId}"`;

const OwnerRecord = Schema.Struct({ workspaceId: Schema.String });

const decodeState = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ state: OwnerRecord })),
);

const decodeEvent = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ event: OwnerRecord })),
);

const encodeEventOwner = Schema.encodeOption(
  Schema.fromJsonString(Schema.Struct({ event: OwnerRecord })),
);

const stateOwner = (meta: string | undefined): string | undefined =>
  Option.getOrUndefined(decodeState(meta))?.state.workspaceId;

const someEventOf = (
  rows: ReadonlyMap<string, string>,
  { prefix, workspaceId }: { readonly prefix: string; readonly workspaceId: string },
): boolean => {
  for (const [key, value] of rows) {
    if (
      key.startsWith(prefix) &&
      value.includes(ownerText(workspaceId)) &&
      Option.getOrUndefined(decodeEvent(value))?.event.workspaceId === workspaceId
    ) {
      return true;
    }
  }

  return false;
};

/** Whether the object named `object`, holding `rows`, belongs to `workspaceId`. */
export const domainObjectBelongsToWorkspace = (
  object: string,
  rows: ReadonlyMap<string, string>,
  workspaceId: string,
): boolean => {
  const slash = object.indexOf("/");
  const className = object.slice(0, slash);
  const key = object.slice(slash + 1);
  const isWorkspaceKeyedSource = (ref: string): boolean =>
    WORKSPACE_KEYED_AGGREGATES.some((name) => ref === `${name}/${workspaceId}`);

  if (VIEW_CLASS.test(className)) {
    return key === workspaceId;
  }

  if (POLICY_CLASS.test(className)) {
    return isWorkspaceKeyedSource(key) || someEventOf(rows, { prefix: "inbox:", workspaceId });
  }

  if (RUN_CLASS.test(className)) {
    return key.startsWith(SCAN_PREFIX) && isWorkspaceKeyedSource(key.slice(SCAN_PREFIX.length));
  }

  const aggregate = AGGREGATE_CLASS.exec(className)?.[1];
  if (aggregate === undefined) {
    return false;
  }
  if (WORKSPACE_KEYED_AGGREGATES.includes(aggregate)) {
    return key === workspaceId;
  }
  if (aggregate === "AdCampaignSnapshot") {
    return key.startsWith(`${workspaceId}:`);
  }

  const meta = rows.get("meta");
  if (meta?.includes(ownerText(workspaceId)) === true && stateOwner(meta) === workspaceId) {
    return true;
  }
  return someEventOf(rows, { prefix: "event:", workspaceId }) && stateOwner(meta) === undefined;
};

/** Whether only its events can tell whose the object named `object`, holding `rows`, is. */
export const needsEventForOwner = (
  object: string,
  rows: readonly { readonly key: string; readonly value: string }[],
): boolean =>
  AGGREGATE_CLASS.test(object.slice(0, object.indexOf("/"))) &&
  stateOwner(rows.find((row) => row.key === "meta")?.value) === undefined;

/** What `domainObjectBelongsToWorkspace` needs of a stored event, without the rest of it. */
export const eventOwnerRecord = (event: string): string | undefined =>
  Option.getOrUndefined(Option.flatMap(decodeEvent(event), encodeEventOwner));

const escapeLikePattern = (value: string): string =>
  value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");

/**
 * Reads one text field of a stored `value`, or NULL when the value does not contain `text`. CASE
 * keeps PostgreSQL from parsing the other rows. A post can hold `\u0000` or half an emoji, which
 * `jsonb` refuses, so every escape sequence becomes `?` first. Names and ids have none.
 */
const storedField = (
  sql: SqlClient,
  path: readonly ["event" | "state", "_tag" | "members" | "status" | "workspaceId"],
  text: string,
) => sql`
  CASE WHEN value LIKE ${`%${escapeLikePattern(text)}%`} ESCAPE '\\' THEN
    regexp_replace(value, '\\\\(u[0-9a-fA-F]{4}|.)', '?', 'g')::jsonb #>> ${`{${path.join(",")}}`}::text[]
  END
`;

const stateIs = (sql: SqlClient, tag: "Deleted" | "Erased") =>
  sql`(${storedField(sql, ["state", "_tag"], `"_tag":"${tag}"`)}) IS NOT DISTINCT FROM ${tag}`;

const WorkspaceRow = Schema.Struct({ workspace_id: Schema.String });

const WORKSPACE_OBJECT_PREFIX = "Peal.WorkspaceAggregate/";
const MemberRow = Schema.Struct({ user_id: Schema.String, workspace_id: Schema.String });

/**
 * Lists the members of workspaces who no longer have an account. Earlier versions left them in the
 * workspace when the account was deleted. A membership row says that someone is joining right now.
 */
export const listMembersWithoutAccount = (
  sql: SqlClient,
): Effect.Effect<
  readonly { readonly userId: string; readonly workspaceId: string }[],
  SqlError.SqlError | Schema.SchemaError
> =>
  SqlSchema.findAll({
    Request: Schema.Void,
    Result: MemberRow,
    execute: () => sql`
      SELECT listed.workspace_id, member.user_id
      FROM (
        SELECT
          substr(object, ${WORKSPACE_OBJECT_PREFIX.length + 1}::int) AS workspace_id,
          (${storedField(sql, ["state", "members"], '"members":{')})::jsonb AS members
        FROM alchemy_domain_objects
        WHERE starts_with(object, ${WORKSPACE_OBJECT_PREFIX}) AND key = 'meta'
      ) AS listed
      CROSS JOIN LATERAL jsonb_object_keys(listed.members) AS member(user_id)
      WHERE NOT EXISTS (SELECT 1 FROM "user" AS account WHERE account.id = member.user_id)
        AND NOT EXISTS (
          SELECT 1 FROM peal_workspace_memberships AS row
          WHERE row.workspace_id = listed.workspace_id AND row.user_id = member.user_id
        )
    `,
  })(undefined).pipe(
    Effect.map((rows) =>
      rows.map((row) => ({ userId: row.user_id, workspaceId: row.workspace_id })),
    ),
  );

/**
 * Lists erased workspaces that still hold data while no job is due to delete it. Earlier versions
 * left them when the server stopped in the middle of an erasure.
 */
export const listLostErasures = (
  sql: SqlClient,
): Effect.Effect<readonly string[], SqlError.SqlError | Schema.SchemaError> =>
  SqlSchema.findAll({
    Request: Schema.Void,
    Result: WorkspaceRow,
    execute: () => sql`
      SELECT held.workspace_id FROM (
        SELECT workspace_id FROM peal_workspace_memberships
        UNION SELECT workspace_id FROM peal_oauth_tokens
        UNION SELECT workspace_id FROM peal_api_keys
        UNION SELECT workspace_id FROM peal_workspace_billing
      ) AS held
      WHERE EXISTS (
        SELECT 1 FROM alchemy_domain_objects AS erased
        WHERE erased.object = 'Peal.WorkspaceAggregate/' || held.workspace_id
          AND erased.key = 'meta'
          AND ${stateIs(sql, "Erased")}
      )
      AND NOT EXISTS (
        SELECT 1 FROM peal_scheduled_jobs AS job
        WHERE job.workspace_id = held.workspace_id
          AND job.kind = 'erasure'
          AND job.status IN ('pending', 'running')
      )
    `,
  })(undefined).pipe(Effect.map((rows) => rows.map((row) => row.workspace_id)));

const MEDIA_OBJECT_PREFIX = "Peal.MediaAssetAggregate/";
const DeletedMediaRow = Schema.Struct({ media_id: Schema.String, workspace_id: Schema.String });

/**
 * Lists deleted media whose deletion never reached the operational records. Earlier versions
 * hid such a file from the library and left it in storage.
 */
export const listUnfollowedMediaDeletions = (
  sql: SqlClient,
  limit: number,
): Effect.Effect<
  readonly { readonly mediaId: string; readonly workspaceId: string }[],
  SqlError.SqlError | Schema.SchemaError
> =>
  SqlSchema.findAll({
    Request: Schema.Void,
    Result: DeletedMediaRow,
    execute: () => sql`
      SELECT * FROM (
        SELECT
          substr(object, ${MEDIA_OBJECT_PREFIX.length + 1}::int) AS media_id,
          ${storedField(sql, ["state", "workspaceId"], OWNER_TEXT)} AS workspace_id
        FROM alchemy_domain_objects
        WHERE starts_with(object, ${MEDIA_OBJECT_PREFIX})
          AND key = 'meta'
          AND ${stateIs(sql, "Deleted")}
      ) AS deleted
      WHERE workspace_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM peal_domain_sync_marks AS mark
          WHERE mark.mark_key = 'MediaAsset/' || deleted.media_id
        )
      LIMIT ${limit}
    `,
  })(undefined).pipe(
    Effect.map((rows) =>
      rows.map((row) => ({ mediaId: row.media_id, workspaceId: row.workspace_id })),
    ),
  );

const SOCIAL_ACCOUNT_OBJECT_PREFIX = "Peal.SocialAccountAggregate/";

const UnscrubbedSocialAccountRow = Schema.Struct({
  social_account_id: Schema.String,
  workspace_id: Schema.String,
});

const SCRUBBED_SOCIAL_DISPLAY_NAME_PATTERN = `%${escapeLikePattern(`"displayName":${JSON.stringify(scrubbedSocialDisplayName)}`)}%`;
const SCRUBBED_SOCIAL_HANDLE_PATTERN = `%${escapeLikePattern(`"handle":${JSON.stringify(scrubbedSocialHandle)}`)}%`;
const SCRUBBED_SOCIAL_EXTERNAL_ID_PATTERN = `%${escapeLikePattern(`"externalAccountId":${JSON.stringify(scrubbedSocialExternalAccountId)}`)}%`;

/**
 * Lists disconnected `SocialAccount` aggregates in PostgreSQL `alchemy_domain_objects` that
 * still hold unscrubbed `SocialAccountConnected` identifiers or intermediate lifecycle events
 * in their `event:*` log, including accounts disconnected before this rewrite existed.
 */
export const listUnscrubbedDisconnectedSocialAccounts = (
  sql: SqlClient,
  limit: number,
): Effect.Effect<
  readonly { readonly socialAccountId: string; readonly workspaceId: string }[],
  SqlError.SqlError | Schema.SchemaError
> =>
  SqlSchema.findAll({
    Request: Schema.Void,
    Result: UnscrubbedSocialAccountRow,
    execute: () => sql`
      SELECT * FROM (
        SELECT
          substr(object, ${SOCIAL_ACCOUNT_OBJECT_PREFIX.length + 1}::int) AS social_account_id,
          ${storedField(sql, ["state", "workspaceId"], OWNER_TEXT)} AS workspace_id
        FROM alchemy_domain_objects
        WHERE starts_with(object, ${SOCIAL_ACCOUNT_OBJECT_PREFIX})
          AND key = 'meta'
          AND (${storedField(sql, ["state", "status"], '"status":"disconnected"')}) = 'disconnected'
          AND EXISTS (
            SELECT 1 FROM alchemy_domain_objects AS ev
            WHERE ev.object = alchemy_domain_objects.object
              AND ev.key >= 'event:' AND ev.key < 'event;'
              AND (
                (
                  ev.value LIKE '%"_tag":"SocialAccountConnected"%'
                  AND NOT (
                    ev.value LIKE ${SCRUBBED_SOCIAL_DISPLAY_NAME_PATTERN} ESCAPE '\\'
                    AND ev.value LIKE ${SCRUBBED_SOCIAL_HANDLE_PATTERN} ESCAPE '\\'
                    AND ev.value LIKE ${SCRUBBED_SOCIAL_EXTERNAL_ID_PATTERN} ESCAPE '\\'
                    AND ev.value LIKE '%"tokenExpiresAt":null%'
                  )
                )
                OR ev.value LIKE '%"_tag":"AccountMarkedNeedsReconnect"%'
                OR ev.value LIKE '%"_tag":"TokenMarkedExpiringSoon"%'
                OR ev.value LIKE '%"_tag":"SocialAccountTokenRefreshed"%'
                OR ev.value LIKE '%"_tag":"SocialAccountProfileRefreshed"%'
                OR ev.value LIKE '%"_tag":"SocialAccountPaused"%'
                OR ev.value LIKE '%"_tag":"SocialAccountResumed"%'
                OR ev.value LIKE '%"_tag":"XAnalyticsOptInUpdated"%'
              )
          )
      ) AS disconnected
      WHERE workspace_id IS NOT NULL
      LIMIT ${limit}
    `,
  })(undefined).pipe(
    Effect.map((rows) =>
      rows.map((row) => ({
        socialAccountId: row.social_account_id,
        workspaceId: row.workspace_id,
      })),
    ),
  );

const DeletedObjectRow = Schema.Struct({ object: Schema.String });

/**
 * Deletes every domain object of `workspaceId`, by the same rules, and returns their names. The
 * `meta` row that marks the workspace itself as erased stays, so its id can never be used again.
 */
export const deleteWorkspaceDomainObjects = (
  sql: SqlClient,
  { fence, workspaceId }: { readonly fence: WriterFenceShape; readonly workspaceId: string },
): Effect.Effect<
  readonly { readonly object: string }[],
  Schema.SchemaError | SqlError.SqlError | WriterFencedError
> => {
  const workspaceObject = `Peal.WorkspaceAggregate/${workspaceId}`;
  const namesOwner = (container: "event" | "state") =>
    sql`(${storedField(sql, [container, "workspaceId"], ownerText(workspaceId))}) = ${workspaceId}`;
  const keyedObjects = WORKSPACE_KEYED_AGGREGATES.map(
    (name) => `Peal.${name}Aggregate/${workspaceId}`,
  );

  const deleteOwned = SqlSchema.findAll({
    Request: Schema.Void,
    Result: DeletedObjectRow,
    execute: () => sql`
      WITH owned AS (
        SELECT object FROM alchemy_domain_objects
        WHERE ${sql.in("object", keyedObjects)}
          OR starts_with(object, ${`Peal.AdCampaignSnapshotAggregate/${workspaceId}:`})
          OR (
            object ~ '^Peal\\.\\w+View(V\\d+)?/'
            AND substr(object, strpos(object, '/') + 1) = ${workspaceId}
          )
          OR (
            object ~ '^Peal\\.\\w+Aggregate/'
            AND key = 'meta'
            AND ${namesOwner("state")}
          )
          OR (
            object ~ '^Peal\\.\\w+Policy/'
            AND starts_with(key, 'inbox:')
            AND ${namesOwner("event")}
          )
        UNION
        SELECT object FROM (
          SELECT DISTINCT object FROM alchemy_domain_objects
          WHERE object ~ '^Peal\\.\\w+Aggregate/'
            AND starts_with(key, 'event:')
            AND ${namesOwner("event")}
        ) AS recorded
        WHERE (
          SELECT ${storedField(sql, ["state", "workspaceId"], OWNER_TEXT)}
          FROM alchemy_domain_objects AS m
          WHERE m.object = recorded.object AND m.key = 'meta'
        ) IS NULL
      ),
      sources AS (
        SELECT regexp_replace(object, '^Peal\\.(\\w+)Aggregate/', '\\1/') AS ref FROM owned
        UNION
        SELECT regexp_replace(name, '^Peal\\.(\\w+)Aggregate/', '\\1/')
        FROM jsonb_array_elements_text(${JSON.stringify(keyedObjects)}::jsonb) AS keyed(name)
      ),
      deleted AS (
        DELETE FROM alchemy_domain_objects
        WHERE (
          object IN (SELECT object FROM owned)
          OR (
            object ~ '^Peal\\.\\w+(Policy/|Run/~scan/)'
            AND regexp_replace(object, '^[^/]+/(~scan/)?', '') IN (SELECT ref FROM sources)
          )
        )
        AND NOT (
          object = ${workspaceObject} AND key = 'meta' AND ${stateIs(sql, "Erased")}
        )
        RETURNING object
      )
      SELECT DISTINCT object FROM deleted
    `,
  });

  return fence.write(deleteOwned(undefined));
};
