import type { Content, Part } from "peal-domain-publishing/Post/Content";

// Whether scheduling stops for the person to read what they are about to
// schedule: the publishing model signs a new post with the workspace's
// default signatures when its first save asks (`CreatePost`'s
// `defaultSignatures`), answers `signed` when that changed a text, and the
// counters never counted a signature the person has not seen.

/** What the composer knows once the save of a schedule action answered. */
export interface SignedSave {
  /** Whether the save created the post, rather than saving one. */
  readonly created: boolean;
  /** Whether the model's default signatures changed a text as it created the post. */
  readonly signed: boolean;
}

// A part's text on each social account that has one of its own.
const ownTexts = (part: Part) =>
  new Map(
    (part.overrides ?? []).map(({ socialAccountId, text }) => [
      socialAccountId,
      text,
    ])
  );

// Whether one part's texts differ.
const partChanged = (sent: Part, saved: Part): boolean => {
  const before = ownTexts(sent);
  const after = ownTexts(saved);

  return (
    sent.text !== saved.text ||
    before.size !== after.size ||
    [...after].some(([account, text]) => before.get(account) !== text)
  );
};

/** Whether the saved post has other texts than those shown, in any part. */
export const textsChanged = (sent: Content, saved: Content): boolean =>
  sent.parts.length !== saved.parts.length ||
  saved.parts.some((part, index) => {
    const own = sent.parts[index];

    return own === undefined || partChanged(own, part);
  });

/**
 * Whether scheduling stops after its save: only when that save created
 * the post with the default signatures, and they changed a text. The next
 * Schedule saves a post that exists, adds no signature, and goes on.
 */
export const pausesToCheck = ({ created, signed }: SignedSave): boolean =>
  created && signed;
