import * as Schema from "effect/Schema";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { sha256 } from "../Post/Sha256.ts";
import { maxKeyLength } from "./Rows.ts";

/**
 * One CSV import, by its workspace and the idempotency key it was sent
 * under: `import-` and 32 hex digits of their SHA-256. The same key in the
 * same workspace names the same import, so a file sent again after a lost
 * answer is answered, never imported twice.
 */
export const ImportId = Schema.String.check(Schema.isPattern(/^import-[0-9a-f]{32}$/u)).pipe(
  Schema.brand("ImportId"),
);
export type ImportId = typeof ImportId.Type;

/** The idempotency key a client sends an import under: what it names the import by. */
export const ImportKey = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(maxKeyLength),
  Schema.makeFilter((key: string) => !/\p{Cc}/u.test(key), {
    expected: "a key without control characters",
  }),
);

/** The import a workspace's key names. */
export const importIdOf = (workspaceId: WorkspaceId, importKey: string): ImportId =>
  ImportId.make(`import-${sha256(`${workspaceId}\u0000${importKey}`).slice(0, 32)}`);
