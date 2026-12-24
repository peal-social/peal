import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";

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

const ownerField = (workspaceId: string): string => `"workspaceId":"${workspaceId}"`;

const someRow = (rows: ReadonlyMap<string, string>, prefix: string, needle: string): boolean => {
  for (const [key, value] of rows) {
    if (key.startsWith(prefix) && value.includes(needle)) {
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
    return isWorkspaceKeyedSource(key) || someRow(rows, "inbox:", ownerField(workspaceId));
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

  const state = rows.get("meta");
  return state?.includes('"workspaceId":"') === true
    ? state.includes(ownerField(workspaceId))
    : someRow(rows, "event:", ownerField(workspaceId));
};

const WorkspaceRow = Schema.Struct({ workspace_id: Schema.String });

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
          AND erased.value LIKE '%"_tag":"Erased"%'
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
          substring(value FROM '"workspaceId":"([^"]+)"') AS workspace_id
        FROM alchemy_domain_objects
        WHERE starts_with(object, ${MEDIA_OBJECT_PREFIX})
          AND key = 'meta'
          AND value LIKE '%"_tag":"Deleted"%'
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

const DeletedObjectRow = Schema.Struct({ object: Schema.String });

const escapeLikePattern = (value: string): string =>
  value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");

/**
 * Deletes every domain object of `workspaceId`, by the same rules, and returns their names. The
 * `meta` row that marks the workspace itself as erased stays, so its id can never be used again.
 */
export const deleteWorkspaceDomainObjects = (
  sql: SqlClient,
  workspaceId: string,
): Effect.Effect<
  readonly { readonly object: string }[],
  SqlError.SqlError | Schema.SchemaError
> => {
  const workspaceObject = `Peal.WorkspaceAggregate/${workspaceId}`;
  const ownerPattern = `%${escapeLikePattern(ownerField(workspaceId))}%`;
  const keyedObjects = WORKSPACE_KEYED_AGGREGATES.map(
    (name) => `Peal.${name}Aggregate/${workspaceId}`,
  );

  return SqlSchema.findAll({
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
            AND value LIKE ${ownerPattern} ESCAPE '\\'
          )
          OR (
            object ~ '^Peal\\.\\w+Policy/'
            AND starts_with(key, 'inbox:')
            AND value LIKE ${ownerPattern} ESCAPE '\\'
          )
        UNION
        SELECT e.object FROM alchemy_domain_objects AS e
        WHERE e.object ~ '^Peal\\.\\w+Aggregate/'
          AND starts_with(e.key, 'event:')
          AND e.value LIKE ${ownerPattern} ESCAPE '\\'
          AND NOT EXISTS (
            SELECT 1 FROM alchemy_domain_objects AS m
            WHERE m.object = e.object
              AND m.key = 'meta'
              AND m.value LIKE '%"workspaceId":"%'
          )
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
          object = ${workspaceObject} AND key = 'meta' AND value LIKE '%"_tag":"Erased"%'
        )
        RETURNING object
      )
      SELECT DISTINCT object FROM deleted
    `,
  })(undefined);
};
