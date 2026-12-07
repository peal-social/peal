import * as Axiom from "@alchemy.run/axiom";
import type { Stage } from "alchemy/Stage";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as PostHog from "peal-stacks-providers/PostHog/Providers";
import {
  makeRecordingCollection,
  runRecordedStack,
  type Recorded,
  type RecordedProps,
} from "peal-stacks-providers/Recording";

export type { Recorded };

/** The edge a recorded dataset answers it is on; a test may move it. */
interface RecordingOptions {
  readonly edgeUrl: string;
}

/** What a recorded resource answers with: its props and the outputs the program reads. */
const attributesOf = (
  options: RecordingOptions,
  type: string,
  id: string,
  props: RecordedProps,
): RecordedProps => {
  if (type === "Axiom.Dataset")
    return { ...props, id: String(props["name"]), edgeDeploymentUrl: options.edgeUrl };
  if (type === "Axiom.ApiToken")
    return { ...props, id: `${id}-id`, token: Redacted.make(`synthetic-${id}-token`) };
  if (type === "Axiom.Dashboard")
    return {
      ...props,
      id: `${id}-id`,
      uid: `${id}-uid`,
      createdAt: undefined,
      createdBy: undefined,
      updatedAt: undefined,
      updatedBy: undefined,
      dashboard: props["dashboard"],
    };
  if (type === "PostHog.ProjectSettings") return { ...props, name: `Peal ${id}`, initial: {} };
  if (type === "PostHog.Cohort" || type === "PostHog.Dashboard")
    return { ...props, id: id.length * 100 + 1 };
  if (type === "PostHog.Insight")
    return { ...props, id: id.length * 100 + 2, shortId: `${id}-short` };
  return { ...props, id: `${id}-id` };
};

/**
 * Plans and applies a program as `alchemy deploy` does, against recording
 * Axiom providers and a state in memory. Nothing leaves the process.
 */
export const recordStack = <A, E>(
  program: Effect.Effect<A, E, Axiom.Providers | PostHog.Providers | Stage>,
  options: { readonly stack: string; readonly stage: string; readonly edgeUrl: string },
) => {
  const collection = makeRecordingCollection({
    reconcile: (type, id, props) => attributesOf(options, type, id, props),
  });

  return runRecordedStack(program, {
    stack: options.stack,
    stage: options.stage,
    providers: Layer.mergeAll(
      Layer.succeed(Axiom.Providers, collection),
      Layer.succeed(PostHog.Providers, collection),
    ),
  });
};
