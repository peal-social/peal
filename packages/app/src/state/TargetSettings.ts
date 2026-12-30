import type { SocialPlatform } from "@peal/shared/Platforms";
import { validateTargetOptions } from "@peal/shared/PostText";
import type { TargetOptions } from "@peal/shared/TargetOptions";
import { TargetOptionsSchema } from "@peal/shared/TargetOptions";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type {
  ComposerThreadsOptions,
  ComposerTikTokOptions,
  ComposerYouTubeOptions,
} from "./WorkspaceData.ts";

/** Network settings of a post's accounts, by `platform:accountId`. */
export const TargetOptionsByKey = Schema.Record(Schema.String, TargetOptionsSchema);
export type TargetOptionsByKey = typeof TargetOptionsByKey.Type;

/**
 * What a post was saved with when the composer opened it. Saving starts from here, so an account
 * only loses a setting that someone changed in the composer.
 */
export const LoadedSettings = Schema.Struct({
  optionsByKey: TargetOptionsByKey,
  /** The post's title, which YouTube videos without a title of their own take. */
  title: Schema.String,
});
export type LoadedSettings = typeof LoadedSettings.Type;

/** The network settings a person can change in the composer. Every account of a network shares them. */
interface ComposerSettings {
  readonly instagramFormat: "feed" | "reel" | "story";
  readonly threadsOptions?: ComposerThreadsOptions | undefined;
  readonly tiktokMode: "directPost" | "draftInbox";
  readonly tiktokOptions?: ComposerTikTokOptions | undefined;
  readonly title?: string | undefined;
  readonly youtubeOptions?: ComposerYouTubeOptions | undefined;
}

const tikTokOptionsOf = ({ tiktokMode, tiktokOptions }: ComposerSettings): TargetOptions => {
  if (tiktokMode === "draftInbox") {
    return { deliveryMode: "draftInbox", platform: "tiktok" };
  }

  const privacyLevel =
    tiktokOptions?.privacyLevel !== undefined && tiktokOptions.privacyLevel !== ""
      ? tiktokOptions.privacyLevel
      : undefined;
  const photoTitle = tiktokOptions?.photoTitle?.trim() ?? "";

  return {
    ...(tiktokOptions?.brandContent !== undefined
      ? { brandContent: tiktokOptions.brandContent }
      : {}),
    ...(tiktokOptions?.brandOrganic !== undefined
      ? { brandOrganic: tiktokOptions.brandOrganic }
      : {}),
    ...(tiktokOptions?.commercialContent !== undefined
      ? { commercialContent: tiktokOptions.commercialContent }
      : {}),
    deliveryMode: "directPost",
    disableComment: tiktokOptions?.allowComment !== true,
    disableDuet: tiktokOptions?.allowDuet !== true,
    disableStitch: tiktokOptions?.allowStitch !== true,
    ...(photoTitle.length > 0 ? { photoTitle } : {}),
    platform: "tiktok",
    ...(privacyLevel !== undefined ? { privacyLevel } : {}),
  };
};

const youTubeOptionsOf = ({ title, youtubeOptions }: ComposerSettings): TargetOptions => {
  const trimmedTitle = title?.trim() ?? "";

  return {
    ...(youtubeOptions?.madeForKids !== undefined
      ? { madeForKids: youtubeOptions.madeForKids }
      : {}),
    platform: "youtube",
    ...(youtubeOptions?.privacy !== undefined ? { privacy: youtubeOptions.privacy } : {}),
    ...(trimmedTitle.length > 0 ? { title: trimmedTitle } : {}),
  };
};

const threadsOptionsOf = ({ threadsOptions }: ComposerSettings): TargetOptions | undefined =>
  threadsOptions?.locationId === undefined
    ? undefined
    : { locationId: threadsOptions.locationId, platform: "threads" };

/** The options of a new target, or `undefined` for a network the composer has no settings for. */
const composerOptionsOf = (
  platform: SocialPlatform,
  settings: ComposerSettings,
): TargetOptions | undefined => {
  if (platform === "instagram") {
    return { format: settings.instagramFormat === "story" ? "story" : "feed", platform };
  }
  if (platform === "tiktok") {
    return tikTokOptionsOf(settings);
  }
  if (platform === "threads") {
    return threadsOptionsOf(settings);
  }

  return platform === "youtube" ? youTubeOptionsOf(settings) : undefined;
};

/** The part of an account's options the composer can change, with what applies when one is missing. */
const editableOptions = (
  options: TargetOptions | undefined,
  postTitle: string,
): Readonly<Record<string, boolean | string | undefined>> => {
  if (options?.platform === "instagram") {
    return { format: options.format ?? "feed" };
  }
  if (options?.platform === "threads") {
    return { locationId: options.locationId };
  }
  if (options?.platform === "youtube") {
    return {
      madeForKids: options.madeForKids ?? false,
      privacy: options.privacy ?? "public",
      title: options.title ?? postTitle,
    };
  }
  if (options?.platform !== "tiktok") {
    return {};
  }

  return options.deliveryMode === "draftInbox"
    ? { deliveryMode: "draftInbox" }
    : {
        brandContent: options.brandContent ?? false,
        brandOrganic: options.brandOrganic ?? false,
        commercialContent: options.commercialContent ?? false,
        deliveryMode: "directPost",
        disableComment: options.disableComment ?? true,
        disableDuet: options.disableDuet ?? true,
        disableStitch: options.disableStitch ?? true,
        photoTitle: options.photoTitle,
        privacyLevel: options.privacyLevel,
      };
};

/** The composer opens with the settings of the first account of a network. */
export const firstLoadedOptions = (
  platform: SocialPlatform,
  loaded: LoadedSettings,
): TargetOptions | undefined =>
  Object.values(loaded.optionsByKey).find((options) => options.platform === platform);

/**
 * The settings of the first account a post had on a network. When none of its accounts is
 * connected any more, the new account takes them.
 */
export const replacedOptions = (
  platform: SocialPlatform,
  loaded: LoadedSettings,
  targetedIds: readonly string[],
): TargetOptions | undefined =>
  targetedIds
    .map((accountId) => loaded.optionsByKey[`${platform}:${accountId}`])
    .find((options) => options !== undefined) ?? firstLoadedOptions(platform, loaded);

const openedOptions = (platform: SocialPlatform, loaded: LoadedSettings) => {
  const title = loaded.title.trim();

  return {
    ...editableOptions(firstLoadedOptions(platform, loaded), title),
    ...(platform === "youtube" ? { title } : {}),
  };
};

const decodeTargetOptions = Schema.decodeUnknownOption(TargetOptionsSchema);

const hasSettings = (options: TargetOptions): boolean => Object.keys(options).length > 1;

/**
 * Leaves out what an account's new format can't have. A trial Reel that becomes a story, for example,
 * has nothing to try out, and the composer has no control to take that option away.
 */
const fittingOptions = (options: TargetOptions): TargetOptions => {
  const chosenHere = editableOptions(options, "");
  let fitting = options;
  for (const name of Object.keys(options)) {
    if (name === "platform" || name in chosenHere) {
      continue;
    }
    const current: Readonly<Record<string, unknown>> = { ...fitting };
    const without = decodeTargetOptions(Record.filter(current, (_value, key) => key !== name));
    if (
      Option.isSome(without) &&
      validateTargetOptions(without.value).length < validateTargetOptions(fitting).length
    ) {
      fitting = without.value;
    }
  }

  return fitting;
};

/**
 * The options to save for one account. An edit in the composer applies to the accounts that had the
 * value it showed. An account with a value of its own keeps it, so a private video stays private
 * when the composer was showing another channel's setting.
 *
 * On a fallback connection (none of the post's accounts is connected any more), the new account
 * takes the settings of the first account the post had there.
 */
export const targetOptionsToSave = (input: {
  readonly accountId: string;
  readonly loaded: LoadedSettings | undefined;
  readonly platform: SocialPlatform;
  readonly settings: ComposerSettings;
  /** The accounts the post had on this network. */
  readonly targetedIds?: readonly string[];
  readonly usedFallbackConnection: boolean;
}): TargetOptions | undefined => {
  const { accountId, loaded, platform, settings, targetedIds, usedFallbackConnection } = input;
  const composed = composerOptionsOf(platform, settings);
  const stored =
    loaded?.optionsByKey[`${platform}:${accountId}`] ??
    (loaded !== undefined && usedFallbackConnection
      ? replacedOptions(platform, loaded, targetedIds ?? [])
      : undefined);
  if (loaded === undefined || stored === undefined) {
    return composed;
  }

  const title = loaded.title.trim();
  const opened: Readonly<Record<string, boolean | string | undefined>> = openedOptions(
    platform,
    loaded,
  );
  const own = editableOptions(stored, title);
  const edited = editableOptions(composed, "");
  const changes = Record.filter(
    { ...Record.map(opened, () => undefined), ...edited },
    (value, key) => value !== opened[key] && own[key] === opened[key],
  );
  const merged: Readonly<Record<string, unknown>> = { ...stored, ...changes };
  const decoded = decodeTargetOptions(
    Record.filter(merged, (value) => value !== undefined && value !== ""),
  ).pipe(Option.getOrElse(() => stored));
  const next = Object.keys(changes).length > 0 ? fittingOptions(decoded) : decoded;

  return hasSettings(next) ? next : undefined;
};

/** What stops an account's saved options from going out with the post as it is in the composer. */
export const savedOptionIssues = (
  platform: SocialPlatform,
  settings: ComposerSettings,
  loaded: LoadedSettings,
  post: {
    readonly mediaTypes: readonly string[];
    readonly partCount: number;
    readonly text: string;
  },
) =>
  Object.entries(loaded.optionsByKey)
    .filter(([, options]) => options.platform === platform)
    .flatMap(([key]) =>
      validateTargetOptions(
        targetOptionsToSave({
          accountId: key.slice(platform.length + 1),
          loaded,
          platform,
          settings,
          usedFallbackConnection: false,
        }),
        post,
      ),
    );

/**
 * What an account publishes that differs from what the composer shows. `chosen` was set for the
 * account and stays. `defaults` applies because nothing was set, until the network's settings are
 * changed in the composer (`adoptShownSettings`).
 */
export const keptOptions = (key: string, loaded: LoadedSettings) => {
  const options = loaded.optionsByKey[key];
  if (options === undefined) {
    return { chosen: {}, defaults: {} };
  }

  const chosen: Readonly<Record<string, unknown>> = { ...options };
  const own = editableOptions(options, loaded.title.trim());
  const opened: Readonly<Record<string, boolean | string | undefined>> = openedOptions(
    options.platform,
    loaded,
  );

  return {
    chosen: Record.filter(
      chosen,
      (value, name) =>
        name !== "platform" && value !== undefined && !(name in own && own[name] === opened[name]),
    ),
    defaults: Record.filter(
      own,
      (value, name) => !(name in chosen) && name in opened && value !== opened[name],
    ),
  };
};

/**
 * Gives the accounts of a network the settings on screen wherever nothing was set for them. From
 * then on they follow the composer like the account it shows.
 */
export const adoptShownSettings = (
  platform: SocialPlatform,
  loaded: LoadedSettings,
): LoadedSettings => {
  const opened: Readonly<Record<string, boolean | string | undefined>> = openedOptions(
    platform,
    loaded,
  );

  return {
    ...loaded,
    optionsByKey: Record.map(loaded.optionsByKey, (options, key) =>
      options.platform === platform
        ? decodeTargetOptions({
            ...options,
            ...Record.map(keptOptions(key, loaded).defaults, (_value, name) => opened[name]),
          }).pipe(Option.getOrElse(() => options))
        : options,
    ),
  };
};
