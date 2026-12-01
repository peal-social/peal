import type { Content, Part } from "peal-domain-publishing/Post/Content";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";

// Putting a signature under one of a post's texts, as the composer holds
// them, and as the publishing model keeps them (`Content`): the model
// never signs a post itself, so what the composer shows is what goes out.

// What a signature's text is compared by: composed alike, whatever the
// spaces a text ends with.
const settled = (text: string): string => text.normalize("NFC").trimEnd();

/**
 * The text with the signature under it, after a blank line; the text as
 * it is when it already ends with it, the signature alone under no text.
 */
export const signedText = (text: string, signature: string): string => {
  if (settled(text).endsWith(settled(signature))) {
    return text;
  }

  const body = text.trimEnd();

  return body === "" ? signature : `${body}\n\n${signature}`;
};

/** A post's text, and the text it has instead on some channels. */
export interface PostTexts {
  readonly overrides: Readonly<Record<string, string>>;
  readonly text: string;
}

/**
 * The texts with the signature under one of them: the text for all
 * channels, or the text of `channelId`. A channel without a text of its
 * own gets one, the common text signed. A text that already ends with the
 * signature stays as it is.
 */
export const withSignature = (
  { overrides, text }: PostTexts,
  channelId: string | undefined,
  signature: string
): PostTexts => {
  if (channelId === undefined) {
    return { overrides, text: signedText(text, signature) };
  }

  const own = overrides[channelId] ?? "";

  return {
    overrides: {
      ...overrides,
      [channelId]: signedText(own.trim() === "" ? text : own, signature),
    },
    text,
  };
};

/** A part of a post as the composer holds it: its text and its own texts. */
export interface PartTexts {
  readonly overrides: readonly {
    readonly channelId: string;
    readonly text: string;
  }[];
  readonly text: string;
}

/** A post's texts, and the parts that follow it. */
export interface ThreadTexts<
  P extends PartTexts = PartTexts,
> extends PostTexts {
  readonly parts: readonly P[];
}

/**
 * The texts with the signature under the last part, as a post of several
 * parts is signed: the post itself when no part follows it.
 */
export const withSignatureUnderLastPart = <P extends PartTexts>(
  texts: ThreadTexts<P>,
  channelId: string | undefined,
  signature: string
): ThreadTexts<P> => {
  const last = texts.parts.at(-1);

  if (last === undefined) {
    return { ...texts, ...withSignature(texts, channelId, signature) };
  }

  const signed = withSignature(
    {
      overrides: Object.fromEntries(
        last.overrides.map(({ channelId: id, text }) => [id, text])
      ),
      text: last.text,
    },
    channelId,
    signature
  );

  return {
    ...texts,
    parts: [
      ...texts.parts.slice(0, -1),
      {
        ...last,
        overrides: Object.entries(signed.overrides)
          .map(([id, text]) => ({ channelId: id, text }))
          .toSorted((a, b) => a.channelId.localeCompare(b.channelId)),
        text: signed.text,
      },
    ],
  };
};

// One part of the model's content with the signature under its text, or
// under one social account's own text there.
const signedPart = (
  part: Part,
  socialAccountId: string | undefined,
  signature: string
): Part => {
  const overrides = part.overrides ?? [];

  const signed = withSignature(
    {
      overrides: Object.fromEntries(
        overrides.map((each) => [each.socialAccountId, each.text])
      ),
      text: part.text,
    },
    socialAccountId,
    signature
  );

  const kept = overrides.map((each) => ({
    ...each,
    text: signed.overrides[each.socialAccountId] ?? each.text,
  }));

  const added =
    socialAccountId === undefined ||
    overrides.some((each) => each.socialAccountId === socialAccountId)
      ? []
      : [
          {
            socialAccountId: SocialAccountId.make(socialAccountId),
            text: signed.overrides[socialAccountId] ?? part.text,
          },
        ];

  const all = [...kept, ...added];
  const { overrides: _left, ...rest } = part;

  return all.length === 0
    ? { ...rest, text: signed.text }
    : { ...rest, overrides: all, text: signed.text };
};

/**
 * The model's content with the signature under its last part: under the
 * text for every social account, or under `socialAccountId`'s own (which
 * it gets from the common text when it had none).
 */
export const signedContent = (
  content: Content,
  socialAccountId: string | undefined,
  signature: string
): Content => ({
  ...content,
  parts: content.parts.map((part, index) =>
    index === content.parts.length - 1
      ? signedPart(part, socialAccountId, signature)
      : part
  ),
});
