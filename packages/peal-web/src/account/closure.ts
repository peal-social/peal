import { Option } from "effect";
import type { ClosureState } from "peal-domain-access/Account/Closure.view";

/** A workspace the closing was refused for. */
export interface Held {
  readonly workspaceId: string;
  readonly name: string;
}

/** What closing answered: under way (or done), or refused for these workspaces. */
export type Closing =
  | { readonly _tag: "Closing" }
  | { readonly _tag: "Held"; readonly workspaces: readonly Held[] };

/**
 * What the page makes of the model's `Closure`: refused, the workspaces it
 * names, each by the name the person's list gives it (its id when the list
 * no longer holds it); none yet while it is still `Open`; under way
 * otherwise.
 */
export const closingOf = (
  state: ClosureState | null,
  names: Readonly<Record<string, string>>,
): Option.Option<Closing> => {
  if (state === null || state._tag === "Open") {
    return Option.none();
  }

  return state._tag === "Refused"
    ? Option.some({
        _tag: "Held",
        workspaces: state.workspaceIds.map((workspaceId) => ({
          name: names[workspaceId] ?? workspaceId,
          workspaceId,
        })),
      })
    : Option.some({ _tag: "Closing" });
};
