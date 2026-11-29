import { defineConfig } from "drizzle-kit";

// `drizzle-kit generate` (`bun run db:generate` here) reads each store's
// tables and writes the SQL that brings a database to them into ./drizzle,
// one folder per migration with its SQL and snapshot. Commit both. Every
// process applies the pending ones when its stores start (src/Migrations.ts).
export default defineConfig({
  dialect: "postgresql",
  out: "./drizzle",
  schema: ["./src/ShortLinks/schema.ts", "./src/AuditLogs/schema.ts"],
});
