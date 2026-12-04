/** The refusals both generation dialogs word. */
type CommonKey = "allowance" | "busy" | "forbidden" | "generic" | "tooLong" | "unavailable";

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
  problem?: string,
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
export const videoErrorKey = (key: ReturnType<typeof generationErrorKey>): CommonKey | "empty" =>
  key === "payment" || isEditKey(key) ? "generic" : key;
