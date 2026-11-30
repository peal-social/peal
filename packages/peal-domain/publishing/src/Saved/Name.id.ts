import * as Schema from "effect/Schema";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** The kinds of things a workspace saves under a name: one per name, whatever its case, in each kind. */
export const Kind = Schema.Literals(["queue", "tag", "signature", "set"]);
export type Kind = typeof Kind.Type;

/**
 * A name a workspace gave one of its saved things, `<workspaceId>/<kind>/<name>`
 * with the name in one Unicode form and lower case: the value the `Name`
 * aggregate keeps unique.
 */
export const NameKey = Schema.String.pipe(Schema.brand("NameKey"));
export type NameKey = typeof NameKey.Type;

export const nameKeyOf = (workspaceId: WorkspaceId, kind: Kind, name: string): NameKey =>
  NameKey.make(`${workspaceId}/${kind}/${name.normalize("NFC").trim().toLowerCase()}`);

/** A saved thing's name: a short line, without spaces around it or control characters. */
export const nameOf = (maximum: number) =>
  Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(maximum),
    Schema.makeFilter((name: string) => name === name.trim() && !/\p{Cc}/u.test(name), {
      expected: "a name on one line, without spaces around it",
    }),
  );
