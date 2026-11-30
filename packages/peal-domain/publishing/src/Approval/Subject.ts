import type { Content } from "../Post/Content.ts";
import { sha256 } from "../Post/Sha256.ts";
import type { Destination } from "../Post/Target.ts";

/**
 * What an approval covers, as a SHA-256: every part's text, files and
 * wait, in order, and the accounts the post goes to. Changing any of them
 * makes another subject, which the approval no longer covers. The post's
 * time is not part of it: an approved post may be moved.
 */
export const subjectOf = (content: Content, targets: ReadonlyArray<Destination>): string =>
  sha256(
    JSON.stringify({
      parts: content.parts.map((part) => ({ text: part.text, media: part.media, delaySeconds: part.delaySeconds })),
      accounts: targets.map((target) => target.accountId).toSorted(),
    }),
  );
