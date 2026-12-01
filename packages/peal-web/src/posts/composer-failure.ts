import type { Exit } from "effect";

/** Why a request of the composer failed. */
export type ComposerFailure =
  // The publishing model, the session or the way there refused a command:
  // its exit, which `post-words.ts` words and reads the violations of.
  | {
      readonly _tag: "Refused";
      readonly exit: Exit.Exit<unknown, unknown>;
    }
  // The date and time picked name no instant.
  | { readonly _tag: "InvalidTime" }
  // Saving a post that goes nowhere: the model keeps none.
  | { readonly _tag: "NoChannels" }
  // Putting a post on a queue while the workspace has none.
  | { readonly _tag: "NoQueue" };
