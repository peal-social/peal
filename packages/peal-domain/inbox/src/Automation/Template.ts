import type { Author } from "../Comment/CommentStore.ts";
import type { DmRichPayload } from "./Actions.ts";

const placeholderPattern = /\{\{\s*(first_name|name|username)\s*\}\}/giu;

const stripLeadingAt = (handle: string): string =>
  handle.startsWith("@") ? handle.slice(1).trim() : handle.trim();

const firstNameOf = (displayName: string | null, username: string): string => {
  const trimmed = displayName?.trim() ?? "";
  if (trimmed.length > 0) {
    const first = trimmed.split(/\s+/u)[0];
    if (first !== undefined && first.length > 0) return first;
  }
  return username;
};

/**
 * Renders an automation reply or DM template safely at send time using the
 * commenter's public profile from the comment store. Never persisted into
 * events: templates live in events, rendered strings live only in transit.
 *
 * Supported placeholders: `{{first_name}}`, `{{name}}`, `{{username}}`.
 * Unknown placeholders are left literal. When an author field is missing, the
 * placeholder expands to empty and collapses redundant horizontal whitespace
 * around punctuation without altering intentional line breaks.
 */
export const renderTemplate = (template: string, author: Author | null): string => {
  const username = author === null ? "" : stripLeadingAt(author.handle);
  const fullName = author?.displayName?.trim() || username;
  const firstName = firstNameOf(author?.displayName ?? null, username);

  const values = new Map<string, string>([
    ["first_name", firstName],
    ["name", fullName],
    ["username", username],
  ]);

  let hadEmptySubstitution = false;
  const rendered = template.replaceAll(placeholderPattern, (_match, rawKey: string) => {
    const value = values.get(rawKey.toLowerCase()) ?? "";
    if (value === "") hadEmptySubstitution = true;
    return value;
  });

  if (!hadEmptySubstitution) return rendered;

  return rendered
    .replaceAll(/[ \t]{2,}/gu, " ")
    .replaceAll(/[ \t]+([,!.?;:])/gu, "$1")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .trim();
};

/** Renders template placeholders inside rich DM card titles/subtitles and button/quick-reply titles at send time. */
export const renderDmRichPayload = (
  payload: DmRichPayload,
  author: Author | null,
): DmRichPayload => ({
  ...(payload.buttons === undefined
    ? {}
    : {
        buttons: payload.buttons.map((button) => ({
          ...button,
          title: renderTemplate(button.title, author),
        })),
      }),
  ...(payload.quickReplies === undefined
    ? {}
    : {
        quickReplies: payload.quickReplies.map((qr) => ({
          ...qr,
          title: renderTemplate(qr.title, author),
        })),
      }),
  ...(payload.cards === undefined
    ? {}
    : {
        cards: payload.cards.map((card) => ({
          ...card,
          title: renderTemplate(card.title, author),
          ...(card.subtitle === undefined || card.subtitle === null
            ? {}
            : { subtitle: renderTemplate(card.subtitle, author) }),
          ...(card.buttons === undefined
            ? {}
            : {
                buttons: card.buttons.map((button) => ({
                  ...button,
                  title: renderTemplate(button.title, author),
                })),
              }),
        })),
      }),
});

/**
 * Deterministically picks one variation from `variations` for `seed` (typically
 * `commentId`) using FNV-1a 32-bit hashing so retries and replays always choose
 * the same variation while spreading replies across commenters.
 */
export const pickVariation = (variations: ReadonlyArray<string>, seed: string): string => {
  if (variations.length <= 1) return variations[0] ?? "";
  let hash = 2_166_136_261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16_777_619);
  }
  const index = (hash >>> 0) % variations.length;
  return variations[index] ?? variations[0] ?? "";
};
