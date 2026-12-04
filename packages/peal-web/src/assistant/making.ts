import type { RouteRefused } from "#api/server-route.ts";

/** A key of `Assistant.making.errors`. */
export type MakingKey =
  | "busy"
  | "forbidden"
  | "generic"
  | "keyUnreadable"
  | "notAudio"
  | "notFound"
  | "ownLimit"
  | "provider"
  | "quota"
  | "settings"
  | "storage"
  | "tooLong"
  | "unavailable"
  | "voiceNotOffered";

// The routes' refusals, by kind.
const byKind = new Map<string, MakingKey>([
  ["AssistantUnavailable", "unavailable"],
  ["Busy", "busy"],
  ["ImpersonationRefused", "forbidden"],
  ["MediaNotFound", "notFound"],
  ["MissingPermission", "forbidden"],
  ["NotTranscribable", "notAudio"],
  ["OwnLimitReached", "ownLimit"],
  ["QuotaReached", "quota"],
  ["UsageRefused", "quota"],
]);

// Why a provider or the library made nothing, by reason.
const byReason = new Map<string, MakingKey>([
  ["addressRefused", "settings"],
  ["keyUnreadable", "keyUnreadable"],
  ["notOffered", "unavailable"],
  ["redirected", "settings"],
  ["settingsRefused", "settings"],
  ["storageFull", "storage"],
]);

/**
 * The words of a refusal of the routes, as a key of
 * `Assistant.making.errors`: what the server answered (its kind, and the
 * reason a provider failed or an ask was refused), else the generic one.
 */
export const makingErrorKey = (refused: RouteRefused): MakingKey => {
  if (refused.kind === "AskRejected") {
    return refused.reason === "voiceNotOffered" ? "voiceNotOffered" : "tooLong";
  }

  if (refused.kind === "MakingFailed") {
    return byReason.get(refused.reason ?? "") ?? "provider";
  }

  return byKind.get(refused.kind) ?? "generic";
};
