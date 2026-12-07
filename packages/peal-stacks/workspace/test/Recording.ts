import type { Stage } from "alchemy/Stage";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Providers } from "peal-stacks-providers/GoogleWorkspace/Providers";
import {
  makeRecordingCollection,
  runRecordedStack,
  type RecordedProps,
} from "peal-stacks-providers/Recording";

const identifiers: Readonly<Record<string, (id: string, props: RecordedProps) => RecordedProps>> = {
  "GoogleWorkspace.GmailForwarding": () => ({
    verificationStatus: "accepted",
    enabled: true,
  }),
  "GoogleWorkspace.GmailLabel": (id) => ({
    labelId: `${id}-id`,
  }),
  "GoogleWorkspace.GmailFilter": (id) => ({
    filterId: `${id}-id`,
  }),
};

const recordingCollection = makeRecordingCollection({
  reconcile: (type, id, props) => ({
    ...props,
    ...identifiers[type]?.(id, props),
  }),
});

export const recordStack = <A, E>(
  program: Effect.Effect<A, E, Providers | Stage>,
  options: { readonly stack: string; readonly stage: string },
) =>
  runRecordedStack(program, {
    ...options,
    providers: Layer.succeed(Providers, recordingCollection),
  });
