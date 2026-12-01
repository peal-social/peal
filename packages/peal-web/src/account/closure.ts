import { Effect, Option, Schedule } from "effect";
import type { ClosureState } from "peal-domain-access/Account/Closure.view";
import { UserId } from "peal-domain-shared/User.id";

import { domainRuntime, sendOnce } from "#api/atoms.ts";
import { AccessApi } from "#api/domain.ts";

// Closing one's own account, as the access model does it: `CloseAccount`
// starts it and answers at once; the account is then forgotten in every
// model, or the closing is refused while the person is the only owner of
// a workspace others use. The model's `Closure` view says how it ended,
// and which workspaces held it: the page reads it after sending.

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
  names: Readonly<Record<string, string>>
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

/** How long the page waits for the model to say how the closing went: the refusal comes within a moment. */
const waitFor = Schedule.spaced("250 millis");

/**
 * Closes the person's account, sent once, then reads how it went: refused
 * with the workspaces that hold it, or under way (the person is signed
 * out then). A closing the model has not taken up after a few seconds is
 * taken as under way.
 */
export const closeAccount = domainRuntime.fn((userId: string) =>
  AccessApi.Client.pipe(
    Effect.flatMap((access) =>
      sendOnce((commandId) =>
        access.CloseAccount({ userId: UserId.make(userId) }, { commandId })
      ).pipe(
        Effect.andThen(
          access.Closure.get(UserId.make(userId)).pipe(
            Effect.repeat({
              schedule: waitFor,
              times: 24,
              until: (state) => Option.isSome(closingOf(state, {})),
            })
          )
        ),
        Effect.flatMap((state) =>
          state?._tag === "Refused"
            ? access.Workspaces({}).pipe(
                Effect.map(({ workspaces }) =>
                  Object.fromEntries(
                    workspaces.map(({ name, workspaceId }) => [
                      workspaceId,
                      name,
                    ])
                  )
                ),
                Effect.orElseSucceed(() => ({})),
                Effect.map((names) => closingOf(state, names))
              )
            : Effect.succeed(closingOf(state, {}))
        ),
        Effect.map(Option.getOrElse((): Closing => ({ _tag: "Closing" })))
      )
    )
  )
);
