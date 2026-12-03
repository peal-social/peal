import * as Schema from "effect/Schema";

// What people write about a file: its description (alt text) and the name it
// came with. Both are member-written text, kept only in the asset's own
// history, never in logs, webhook events or what goes to a platform but the
// description.

/**
 * The most characters Peal keeps in a description: more than any platform
 * shows, so none is cut here. Each platform's own limit is checked when a
 * post is scheduled.
 */
export const maxAltTextLength = 2000;

/** The most characters of a file's name. */
export const maxFileNameLength = 255;

/** What a file shows, for people who cannot see it. Never empty, never padded. */
export const AltText = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(maxAltTextLength),
);

/** What a file was called on the device it came from, cleaned: one line, no folder. */
export const FileName = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(maxFileNameLength),
);

// Characters that show nothing: zero-width spaces and joiners, the byte-order
// mark, the bidirectional marks and the tag characters.
const invisible = /[​-‏‪-‮⁠-⁤﻿]|[\u{E0000}-\u{E007F}]/gu;
const controls = /\p{Cc}+/gu;

/** A description as a person typed it: composed, trimmed, and null when nothing is left. */
export const altTextOf = (typed: string): string | null => {
  const text = typed.toWellFormed().normalize("NFC").trim();
  return text === "" ? null : text;
};

/**
 * The name to keep from what a client says a file is called: the last
 * segment of a path (never a folder), composed, without the characters that
 * show nothing, on one line, cut at the limit. Null when nothing is left:
 * outside text never makes a command fail.
 */
export const fileNameOf = (given: string): string | null => {
  const segment = given.split(/[/\\]/u).at(-1) ?? "";
  const name = segment
    .toWellFormed()
    .normalize("NFC")
    .replace(invisible, "")
    .replace(controls, " ")
    .trim()
    .slice(0, maxFileNameLength)
    .trim();
  return name === "" || name === "." || name === ".." ? null : name;
};
