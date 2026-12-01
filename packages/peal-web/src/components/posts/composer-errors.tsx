"use client";

import { Cause, Exit, Option, Schema } from "effect";
import { useTranslations } from "next-intl";
import { horizonDays } from "peal-domain-publishing/Queue/Queue.aggregate";
import type { Violation } from "peal-domain-publishing/Rules/Violation";
import { Alert, AlertDescription, AlertTitle } from "peal-ui/components/alert";

import { channelName as nameOfChannel } from "#channels/channel-name.ts";
import { useMediaViolationText } from "#components/posts/media-text.ts";
import {
  usePostFailureText,
  useViolationText,
  violationsOfExit,
} from "#components/publishing/post-words.ts";
import type { ComposerFailure } from "#posts/composer-failure.ts";
import type { AttachedMedia } from "#posts/media-fit.ts";
import type { SocialChannel } from "#posts/shapes.ts";

/**
 * What tells a violation from the others in the list: its kind, account,
 * file, field and part, and for a text too long the unit, since a platform
 * with two limits, such as Bluesky's graphemes and bytes, can see both
 * broken at once.
 */
export const violationKey = (violation: Violation): string =>
  [
    violation._tag,
    violation.socialAccountId,
    "unit" in violation ? violation.unit : "",
    "assetId" in violation ? violation.assetId : "",
    "field" in violation ? violation.field : "",
    "part" in violation && violation.part !== undefined
      ? `part${String(violation.part)}`
      : "",
  ].join("-");

const QueueFull = Schema.Struct({
  _tag: Schema.Literal("QueueHasNoRoom"),
  reason: Schema.Literals(["noSlots", "full"]),
});

const decodeQueueFull = Schema.decodeUnknownOption(QueueFull);

const Tagged = Schema.Struct({ _tag: Schema.String });

const decodeTagged = Schema.decodeUnknownOption(Tagged);

const tagOf = (exit: Exit.Exit<unknown, unknown>): string =>
  Exit.isFailure(exit)
    ? Option.match(
        decodeTagged(Option.getOrUndefined(Cause.findErrorOption(exit.cause))),
        { onNone: () => "", onSome: ({ _tag }) => _tag }
      )
    : "";

/** The words for a failure of the composer, its violations listed apart. */
export const useComposerFailureText = (): ((
  failure: ComposerFailure
) => string) => {
  const t = useTranslations("Posts.Composer");
  const failureText = usePostFailureText();

  return (failure) => {
    if (failure._tag === "InvalidTime") {
      return t("invalidTime");
    }

    if (failure._tag === "NoChannels") {
      return t("violation.noChannels");
    }

    if (failure._tag === "NoQueue") {
      return t("queueNone");
    }

    const { exit } = failure;

    const full = Exit.isFailure(exit)
      ? decodeQueueFull(
          Option.getOrUndefined(Cause.findErrorOption(exit.cause))
        )
      : Option.none();

    if (Option.isSome(full)) {
      return t("errors.queueNoRoom", {
        days: horizonDays,
        reason: full.value.reason,
      });
    }

    if (tagOf(exit) === "SlotTaken") {
      return t("errors.slotTaken");
    }

    return failureText(exit);
  };
};

/** The rules a failure says the content broke; none for any other. */
export const violationsOfFailure = (
  failure: ComposerFailure | null
): readonly Violation[] =>
  failure?._tag === "Refused" ? violationsOfExit(failure.exit) : [];

interface ComposerErrorsProps {
  readonly channels: readonly SocialChannel[];
  readonly failure: ComposerFailure | null;
  /** The post's images and videos, to tell which one a violation is about. */
  readonly media?: readonly AttachedMedia[];
}

const noMedia: readonly AttachedMedia[] = [];

// Why the last save or schedule failed, with each of the platforms' rules
// the content breaks, channel by channel, and file by file.
export const ComposerErrors = ({
  channels,
  failure,
  media = noMedia,
}: ComposerErrorsProps) => {
  const tPosts = useTranslations("Posts");
  const t = useTranslations("Posts.Composer");
  const message = useComposerFailureText();
  const violationText = useViolationText();

  const nameOf = (socialAccountId: string) => {
    const channel = channels.find(({ id }) => id === socialAccountId);

    return channel === undefined
      ? tPosts("disconnectedChannel")
      : t("channelDetail", {
          handle: nameOfChannel(channel),
          platform: tPosts("platform", { platform: channel.platform }),
        });
  };

  const mediaText = useMediaViolationText(media, nameOf);

  if (failure === null) {
    return null;
  }

  const violations =
    failure._tag === "Refused" ? violationsOfExit(failure.exit) : [];

  // A file's violation names the file; the others, what the platform refuses.
  const textOf = (violation: Violation): string => {
    const aboutFile = mediaText(violation);

    if (aboutFile === null) {
      return violationText(violation, nameOf);
    }

    return !("part" in violation) || violation.part === undefined
      ? aboutFile
      : t("violation.inPart", { part: violation.part + 1, text: aboutFile });
  };

  return (
    <Alert variant="destructive" aria-live="assertive">
      <AlertTitle>{message(failure)}</AlertTitle>
      {violations.length > 0 ? (
        <AlertDescription>
          <ul className="list-disc pl-4">
            {violations.map((violation) => (
              <li key={violationKey(violation)}>{textOf(violation)}</li>
            ))}
          </ul>
        </AlertDescription>
      ) : null}
    </Alert>
  );
};
