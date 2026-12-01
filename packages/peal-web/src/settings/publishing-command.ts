import { Effect } from "effect";
import { Reactivity } from "effect/reactivity";

import { domainRuntime, sendOnce } from "#api/atoms.ts";
import { inWorkspace, PublishingApi } from "#api/domain.ts";

// A command of the publishing model sent from a settings page: once, under
// its own command id (the same again when the answer was lost), answering
// once the views hold it, then the `keys` it names read again.

/** What every command of a settings page takes. */
export interface Sent {
  readonly workspaceId: string;
  /** The id of an earlier try whose answer was lost; a new one otherwise. */
  readonly commandId?: string;
}

/** The publishing model's client. */
export type Publishing = typeof PublishingApi.Client.Service;

/** What a command is sent with. */
export interface SendOptions {
  readonly headers: Readonly<Record<string, string>>;
  readonly consistency: "strong";
  readonly commandId: string;
}

/**
 * A command as an atom function: `send` names the call, `keys` what it
 * reads again once it lands.
 */
export const publishingCommand =
  (keys: (workspaceId: string) => readonly string[]) =>
  <I extends Sent, A, E>(
    send: (
      publishing: Publishing,
      input: I,
      options: SendOptions
    ) => Effect.Effect<A, E>
  ) =>
    domainRuntime.fn((input: I) =>
      PublishingApi.Client.pipe(
        Effect.flatMap((publishing) =>
          sendOnce(
            (commandId) =>
              send(publishing, input, {
                ...inWorkspace(input.workspaceId),
                commandId,
                consistency: "strong",
              }),
            input.commandId
          )
        )
      ).pipe(Reactivity.mutation(keys(input.workspaceId)))
    );
