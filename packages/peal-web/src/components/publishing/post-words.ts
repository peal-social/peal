"use client";

import { Cause, Exit, Match, Option, Schema } from "effect";
import { useTranslations } from "next-intl";
import { Violation } from "peal-domain-publishing/Rules/Violation";
import type { Violation as ViolationType } from "peal-domain-publishing/Rules/Violation";

import { refusalOf } from "#api/refusals.ts";

// The words of the posts' screens for what the publishing model refuses:
// each refusal of a post's command by the composer's catalogue
// (`Posts.Composer.errors`), the session's and the others' by `Refusals`,
// and each rule a post breaks on a platform by `Posts.Composer.violation`.

const Rejected = Schema.Struct({
  _tag: Schema.Literal("ContentRejected"),
  violations: Schema.Array(Violation),
});

const Tagged = Schema.Struct({ _tag: Schema.String });

const InvalidTransition = Schema.Struct({
  _tag: Schema.Literal("InvalidTransition"),
  status: Schema.String,
});

const decodeRejected = Schema.decodeUnknownOption(Rejected);
const decodeTagged = Schema.decodeUnknownOption(Tagged);
const decodeTransition = Schema.decodeUnknownOption(InvalidTransition);

/** The rules a failed command's content broke, if it broke any. */
export const violationsOfExit = (
  exit: Exit.Exit<unknown, unknown>
): readonly ViolationType[] =>
  Exit.isFailure(exit)
    ? Option.match(
        decodeRejected(
          Option.getOrUndefined(Cause.findErrorOption(exit.cause))
        ),
        { onNone: () => [], onSome: ({ violations }) => violations }
      )
    : [];

// The model's statuses by the catalogue's words.
const statusWords = new Map([
  ["Cancelled", "cancelled"],
  ["Draft", "draft"],
  ["Finished", "finished"],
  ["PendingApproval", "awaitingApproval"],
  ["Publishing", "publishing"],
  ["Scheduled", "scheduled"],
]);

// The publishing model's refusals the composer's catalogue words alike,
// whatever they carry.
const errorWords = new Map<
  string,
  | "forbidden"
  | "notFound"
  | "inPast"
  | "unknownChannels"
  | "unknownMedia"
  | "queueNotFound"
  | "content"
  | "duplicate"
  | "planLimit"
  | "emptyPart"
>([
  ["MissingPermission", "forbidden"],
  ["PostNotFound", "notFound"],
  ["ScheduleInPast", "inPast"],
  ["UnknownSocialAccounts", "unknownChannels"],
  ["UnknownMedia", "unknownMedia"],
  ["QueueNotFound", "queueNotFound"],
  ["ContentRejected", "content"],
  ["DuplicatePost", "duplicate"],
  ["PlanLimitReached", "planLimit"],
  ["EmptyPart", "emptyPart"],
]);

/**
 * What a failed command on a post says: the composer's words for the
 * publishing model's refusals, else the app's for the session's and an
 * answer lost on the way.
 */
export const usePostFailureText = (): ((
  exit: Exit.Exit<unknown, unknown>
) => string) => {
  const t = useTranslations("Posts.Composer.errors");
  const tRefusals = useTranslations("Refusals");
  const tList = useTranslations("Posts.List");

  return (exit) => {
    if (!Exit.isFailure(exit)) {
      return "";
    }

    const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));

    const tag = Option.match(decodeTagged(failure), {
      onNone: () => "",
      onSome: ({ _tag }) => _tag,
    });

    const worded = errorWords.get(tag);

    if (worded !== undefined) {
      return t(worded);
    }

    if (tag === "InvalidTransition") {
      return t("conflict", {
        status: Option.match(decodeTransition(failure), {
          onNone: () => "other",
          onSome: ({ status }) => statusWords.get(status) ?? status,
        }),
      });
    }

    if (tag === "ApprovalChanged") {
      return tList("approvalChanged");
    }

    const refusal = refusalOf(exit.cause);

    if (refusal._tag === "Unknown") {
      return tRefusals("unknown");
    }

    return refusal.key === "generic" ? t("generic") : tRefusals(refusal.key);
  };
};

/**
 * What one broken rule says, naming the account with `nameOf` and the
 * part, from the second on, before it. The rules on files and the options
 * a platform refuses are worded alike.
 */
export const useViolationText = (): ((
  violation: ViolationType,
  nameOf: (socialAccountId: string) => string
) => string) => {
  const t = useTranslations("Posts.Composer.violation");
  const tPosts = useTranslations("Posts");

  return (violation, nameOf) => {
    const channelOf = (on: { readonly socialAccountId: string }) =>
      nameOf(on.socialAccountId);

    const counted = (on: {
      readonly _tag:
        | "tooManyMedia"
        | "tooManyParts"
        | "tooManyHashtags"
        | "tooManyMentions"
        | "tooManyLinks";
      readonly socialAccountId: string;
      readonly count: number;
      readonly maximum: number;
    }) =>
      t(on._tag, {
        channel: channelOf(on),
        count: on.count,
        maximum: on.maximum,
      });

    const plain = (on: {
      readonly _tag:
        | "empty"
        | "mediaRequired"
        | "pollNotSupported"
        | "pollMultipleChoice"
        | "pollWithMedia"
        | "commentsTurnedOff";
      readonly socialAccountId: string;
    }) => t(on._tag, { channel: channelOf(on) });

    const media = (on: { readonly socialAccountId: string }) =>
      t("media", { channel: channelOf(on) });

    const text = Match.valueTags(violation, {
      altTextTooLong: media,
      aspectRatioUnsupported: media,
      commentsTurnedOff: plain,
      empty: plain,
      forbiddenCharacters: (on) =>
        t("forbiddenCharacters", {
          channel: channelOf(on),
          characters: on.characters.join(" "),
        }),
      mediaRequired: plain,
      mediaTooLarge: media,
      mediaTooSmall: media,
      mediaTotalTooLarge: media,
      mediaTypeUnsupported: media,
      mixedMedia: media,
      optionInvalid: media,
      optionMissing: (on) =>
        t("optionMissing", { channel: channelOf(on), field: on.field }),
      optionTooLong: (on) =>
        t("optionTooLong", {
          channel: channelOf(on),
          field: on.field,
          length: on.length,
          maximum: on.maximum,
        }),
      optionsForOtherPlatform: (on) =>
        t("optionsForOtherPlatform", {
          channel: channelOf(on),
          platform: tPosts("platform", { platform: on.optionsPlatform }),
        }),
      overrideWithoutSocialAccount: () => t("overrideWithoutChannel"),
      pollChoiceCount: (on) =>
        t("pollChoiceCount", {
          channel: channelOf(on),
          count: on.count,
          maximum: on.maximum,
          minimum: on.minimum,
        }),
      pollChoiceLength: (on) =>
        t("pollChoiceLength", {
          channel: channelOf(on),
          choice: on.choice,
          length: on.length,
          maximum: on.maximum,
        }),
      pollChoiceRepeated: media,
      pollDurationOutOfRange: media,
      pollMultipleChoice: plain,
      pollNotSupported: plain,
      pollWithMedia: plain,
      sideOutOfRange: media,
      sideSumTooLarge: media,
      textTooLong: (on) =>
        t("textTooLong", {
          channel: channelOf(on),
          length: on.length,
          maximum: on.maximum,
          unit: on.unit,
        }),
      tooManyHashtags: counted,
      tooManyLinks: counted,
      tooManyMedia: counted,
      tooManyMentions: counted,
      tooManyParts: counted,
      tooManyPixels: media,
      tooManyVideos: media,
      videoTooLong: media,
      videoTooShort: media,
    });

    return "part" in violation && violation.part !== undefined
      ? t("inPart", { part: violation.part + 1, text })
      : text;
  };
};
