import * as GitHub from "@alchemy.run/github";
import type { Stage } from "alchemy/Stage";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  makeRecordingCollection,
  runRecordedStack,
  type Recorded,
  type RecordedProps,
} from "../../providers/src/Recording.ts";

export type { Recorded };

/** What a recorded resource answers with: its props and the outputs read. */
const attributesOf = (type: string, id: string, props: RecordedProps): RecordedProps =>
  type === "GitHub.Repository"
    ? {
        ...props,
        repoId: 1,
        fullName: `${String(props["owner"])}/${String(props["name"])}`,
        htmlUrl: `https://github.test/${String(props["owner"])}/${String(props["name"])}`,
      }
    : { ...props, id: `${id}-id` };

const recordingCollection = makeRecordingCollection({ reconcile: attributesOf });

/**
 * Plans and applies a program as `alchemy deploy` does, against recording
 * GitHub providers and a state in memory. Nothing leaves the process.
 */
export const recordStack = <A, E>(
  program: Effect.Effect<A, E, GitHub.Providers | Stage>,
  options: { readonly stack: string; readonly stage: string },
) =>
  runRecordedStack(program, {
    ...options,
    providers: Layer.succeed(GitHub.Providers, recordingCollection),
  });
