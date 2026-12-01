import { Effect, Stream } from "effect";
import { Atom } from "effect/reactivity";
import type { Brief } from "peal-domain-assistant/Generation/Brief";
import { GenerationId } from "peal-domain-assistant/Generation/Generation.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime, liveView, sendOnce } from "#api/atoms.ts";
import { AssistantApi, inWorkspace } from "#api/domain.ts";

// Videos and slideshows, which the workspace's own provider makes in a job
// of the assistant model's: `RequestGeneration` answers at once, and its
// `Progress` view says where the job stands, followed live, until it
// ends with the file it made or why it failed. The model lists no
// workspace's generations: the jobs this tab asked for are kept while it
// lives (`askedGenerations`), so the library shows them on their way.

/** One generation this tab asked for. */
export interface Asked {
  readonly generationId: string;
  readonly kind: "slideshow" | "video";
}

/** The generations this tab asked for in a workspace, newest first, while the tab lives. */
export const askedGenerations = Atom.family((_workspaceId: string) =>
  Atom.make<readonly Asked[]>([]).pipe(Atom.keepAlive)
);

/** Asks for a video or a slideshow under an id of this ask's own; a lost answer is sent again with it. */
export const requestGeneration = domainRuntime.fn(
  (input: {
    readonly brief: Brief;
    readonly generationId: string;
    readonly workspaceId: string;
  }) =>
    AssistantApi.Client.pipe(
      Effect.flatMap((assistant) =>
        sendOnce((commandId) =>
          assistant.RequestGeneration(
            {
              brief: input.brief,
              generationId: GenerationId.make(input.generationId),
              workspaceId: WorkspaceId.make(input.workspaceId),
            },
            { ...inWorkspace(input.workspaceId), commandId }
          )
        )
      )
    )
);

/** Where one generation stands, read once then followed live (`workspaceId generationId`). */
export const generationProgress = Atom.family((key: string) => {
  const [workspaceId = "", generationId = ""] = key.split(" ");
  const id = GenerationId.make(generationId);

  return liveView({
    follow: Stream.unwrap(
      AssistantApi.Client.pipe(
        Effect.map((assistant) =>
          assistant.Progress.watch(id, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: [`generation:${generationId}`],
    read: AssistantApi.Client.pipe(
      Effect.flatMap((assistant) =>
        assistant.Progress.get(id, inWorkspace(workspaceId))
      )
    ),
  });
});

/** The key of one generation's progress. */
export const progressKey = (workspaceId: string, generationId: string) =>
  `${workspaceId} ${generationId}`;

/** The refusals both generation dialogs word. */
type CommonKey =
  | "allowance"
  | "busy"
  | "forbidden"
  | "generic"
  | "tooLong"
  | "unavailable";

/** A whole edit's problems, which only the slideshows' words name. */
export type EditKey =
  | "editInvalid"
  | "mediaNotSupported"
  | "outputNotSupported"
  | "editTooLarge"
  | "editTooLong";

const editKeys: ReadonlySet<string> = new Set([
  "editInvalid",
  "mediaNotSupported",
  "outputNotSupported",
  "editTooLarge",
  "editTooLong",
]);

/** Whether a key names a whole edit's problem. */
export const isEditKey = (key: string): key is EditKey => editKeys.has(key);

// `RequestGeneration`'s refusals, by tag.
const byTag = new Map<string, CommonKey | "payment">([
  ["GenerationBusy", "busy"],
  ["GenerationUnavailable", "unavailable"],
  ["GenerationsExhausted", "allowance"],
  ["ImpersonationRefused", "forbidden"],
  ["MissingPermission", "forbidden"],
  ["PaymentMethodRequired", "payment"],
]);

/**
 * A refusal of `RequestGeneration`, as a key of the generation dialogs'
 * `errors` (`Assistant.videos.errors`, `Assistant.slideshows.errors`):
 * the model's tag, and a brief's problem.
 */
export const generationErrorKey = (
  tag: string,
  problem?: string
): CommonKey | EditKey | "empty" | "payment" => {
  if (tag !== "BriefRejected") {
    return byTag.get(tag) ?? "generic";
  }

  if (problem === "prompt") {
    return "empty";
  }

  return problem !== undefined && isEditKey(problem) ? problem : "tooLong";
};

/** A refusal's key as the videos' words name it: a slideshow's own reads as the generic one. */
export const videoErrorKey = (
  key: ReturnType<typeof generationErrorKey>
): CommonKey | "empty" =>
  key === "payment" || isEditKey(key) ? "generic" : key;
