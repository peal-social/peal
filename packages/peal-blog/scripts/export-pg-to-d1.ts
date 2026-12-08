// Exports all public-schema rows from the Postgres `peal_blog` database into
// a Cloudflare D1 (SQLite) SQL dump for migrating EmDash from Scaleway Postgres
// to Cloudflare D1 without losing posts, media metadata, users, or encrypted
// admin settings (preserve `PEAL_BLOG_ENCRYPTION_KEY` across the move).
//
// Usage:
//   PGHOST=... PGPORT=5432 PGDATABASE=peal_blog PGUSER=peal_blog PGPASSWORD=... \
//     bun packages/peal-blog/scripts/export-pg-to-d1.ts > /tmp/peal-blog-d1.sql
//
// Then apply after EmDash initializes D1 tables (or after D1 schema creation):
//   wrangler d1 execute peal-production-blog --remote --file=/tmp/peal-blog-d1.sql
import { Predicate } from "effect";
import { Client } from "pg";

export type SqliteJsonValue =
  | string
  | number
  | boolean
  | null
  | readonly SqliteJsonValue[]
  | { readonly [key: string]: SqliteJsonValue };

export type PgCellValue =
  | bigint
  | Date
  | Uint8Array
  | SqliteJsonValue
  | undefined;

type PgRow = Record<string, PgCellValue>;

const quoteIdent = (name: string): string => `"${name.replaceAll('"', '""')}"`;

export const sqliteLiteral = (value: PgCellValue): string => {
  if (value === null || value === undefined) {
    return "NULL";
  }

  if (Predicate.isBoolean(value)) {
    return value ? "1" : "0";
  }

  if (Predicate.isNumber(value)) {
    return Number.isFinite(value) ? String(value) : "NULL";
  }

  if (Predicate.isBigInt(value)) {
    return value.toString();
  }

  if (Predicate.isString(value)) {
    return `'${value.replaceAll("'", "''")}'`;
  }

  if (value instanceof Date) {
    return `'${value.toISOString().replaceAll("'", "''")}'`;
  }

  if (value instanceof Uint8Array) {
    return `X'${Buffer.from(value).toString("hex")}'`;
  }

  return `'${JSON.stringify(value).replaceAll("'", "''")}'`;
};

const exportTable = async (
  client: Client,
  tableName: string
): Promise<readonly string[]> => {
  const colsResult = await client.query<{ readonly column_name: string }>(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1
     ORDER BY ordinal_position`,
    [tableName]
  );

  const columns = colsResult.rows.map((row) => row.column_name);

  if (columns.length === 0) {
    return [];
  }

  const rowsResult = await client.query<PgRow>(
    `SELECT ${columns.map(quoteIdent).join(", ")} FROM ${quoteIdent(tableName)}`
  );

  if (rowsResult.rows.length === 0) {
    return [];
  }

  const colList = columns.map(quoteIdent).join(", ");

  const statements = rowsResult.rows.map((row) => {
    const values = columns.map((col) => sqliteLiteral(row[col])).join(", ");

    return `INSERT OR REPLACE INTO ${quoteIdent(tableName)} (${colList}) VALUES (${values});`;
  });

  return [
    `-- Table: ${tableName} (${rowsResult.rows.length} rows)`,
    ...statements,
    "",
  ];
};

const run = async (): Promise<void> => {
  const client = new Client();

  await client.connect();

  try {
    const tablesResult = await client.query<{ readonly table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       ORDER BY table_name`
    );

    const sections = await Promise.all(
      tablesResult.rows.map(
        async ({ table_name: tableName }) =>
          await exportTable(client, tableName)
      )
    );

    const lines = [
      "-- Exported from Postgres peal_blog for Cloudflare D1 (SQLite)",
      "PRAGMA defer_foreign_keys = ON;",
      "",
      ...sections.flat(),
    ];

    process.stdout.write(`${lines.join("\n")}\n`);
  } finally {
    await client.end();
  }
};

if (import.meta.main) {
  await run();
}
