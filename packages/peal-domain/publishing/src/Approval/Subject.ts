import type { Content } from "../Post/Content.ts";
import { sha256 } from "../Post/Sha256.ts";
import type { Destination } from "../Post/Target.ts";

/**
 * What an approval covers, as a SHA-256: every part's text, files and
 * wait, in order, with what it has instead on some social accounts and the alt
 * text of its files, the poll, the social accounts the post goes to and the
 * options it has on each. Changing any of them makes another subject,
 * which the approval no longer covers. The post's time is not part of it:
 * an approved post may be moved.
 */
export const subjectOf = (content: Content, targets: ReadonlyArray<Destination>): string =>
  sha256(
    JSON.stringify({
      parts: content.parts.map((part) => ({
        text: part.text,
        media: part.media,
        delaySeconds: part.delaySeconds,
        ...(part.overrides === undefined || part.overrides.length === 0
          ? {}
          : { overrides: part.overrides }),
        ...(part.altTexts === undefined || part.altTexts.length === 0
          ? {}
          : { altTexts: part.altTexts }),
      })),
      ...(content.poll === undefined ? {} : { poll: content.poll }),
      socialAccounts: targets.map((target) => target.socialAccountId).toSorted(),
      ...(targets.some((target) => target.options !== undefined)
        ? {
            options: targets
              .values()
              .filter((target) => target.options !== undefined)
              .map((target) => ({
                socialAccountId: target.socialAccountId,
                options: target.options,
              }))
              .toArray()
              .toSorted((a, b) =>
                a.socialAccountId < b.socialAccountId
                  ? -1
                  : a.socialAccountId > b.socialAccountId
                    ? 1
                    : 0,
              ),
          }
        : {}),
    }),
  );
