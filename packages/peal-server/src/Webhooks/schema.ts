import { bigint, boolean, index, integer, jsonb, pgSchema, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

// The webhooks model's stores, in a Postgres schema of their own: the
// delivery log its `DeliveryLog` projection writes and its `List` query
// reads, the sealed signing secrets and header values of endpoints, and
// the counts of what members send by hand. Never a secret or a header
// value in clear; never a request body or a receiver's whole answer.
export const webhooksSchema = pgSchema("webhooks");

/**
 * Each delivery of an event to an endpoint, as its log shows it: the
 * columns a page filters on, the whole row as JSON (`row`, the `Row` the
 * model's `DeliveryIndex` answers, with its attempts), and the sequence
 * of the last event applied, so a replay changes nothing.
 */
export const deliveries = webhooksSchema.table(
  "deliveries",
  {
    deliveryId: text("delivery_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    endpointId: text("endpoint_id").notNull(),
    eventId: text("event_id").notNull(),
    type: text("type").notNull(),
    resourceId: text("resource_id").notNull(),
    status: text("status").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
    row: jsonb("row").notNull(),
    seq: bigint("seq", { mode: "number" }).notNull(),
  },
  (table) => [
    // A workspace's deliveries, newest first, paged by (created_at, delivery_id).
    index("deliveries_workspace_newest").on(table.workspaceId, table.createdAt.desc(), table.deliveryId.desc()),
  ],
);

/**
 * Each signing secret drawn for an endpoint, sealed with the token
 * keyring and bound to `webhook:<endpointId>`. `recorded` once the
 * endpoint holds it; one never recorded is swept after a quarter of an hour.
 */
export const signingSecrets = webhooksSchema.table(
  "signing_secrets",
  {
    secretId: text("secret_id").primaryKey(),
    endpointId: text("endpoint_id").notNull(),
    sealed: text("sealed").notNull(),
    keyId: text("key_id").notNull(),
    recorded: boolean("recorded").notNull(),
    // The endpoint's version that recorded it: null until then, or when the command's outcome was not known.
    version: integer("version"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [index("signing_secrets_endpoint").on(table.endpointId)],
);

/**
 * Each value of a header set, sealed and bound to the endpoint, the
 * header's lower-cased name and the origin it goes to.
 */
export const headerValues = webhooksSchema.table(
  "header_values",
  {
    setId: text("set_id").notNull(),
    position: integer("position").notNull(),
    endpointId: text("endpoint_id").notNull(),
    name: text("name").notNull(),
    origin: text("origin").notNull(),
    sealed: text("sealed").notNull(),
    keyId: text("key_id").notNull(),
    recorded: boolean("recorded").notNull(),
    version: integer("version"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.setId, table.position] }), index("header_values_endpoint").on(table.endpointId)],
);

/**
 * The origin each endpoint's deliveries go to, as the newest version the
 * vault recorded had it: where a change of headers that keeps the address
 * seals their values, without reading the endpoint.
 */
export const endpointOrigins = webhooksSchema.table("endpoint_origins", {
  endpointId: text("endpoint_id").primaryKey(),
  origin: text("origin").notNull(),
  version: integer("version"),
});

/** What a workspace's members sent by hand, per kind and fixed UTC hour. */
export const sendCounts = webhooksSchema.table(
  "send_counts",
  {
    workspaceId: text("workspace_id").notNull(),
    kind: text("kind").notNull(),
    hour: timestamp("hour", { withTimezone: true, mode: "date" }).notNull(),
    sent: integer("sent").notNull(),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.kind, table.hour] }), index("send_counts_hour").on(table.hour)],
);
