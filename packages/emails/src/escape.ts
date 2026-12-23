const htmlEscapeMap = {
  '"': "&quot;",
  "&": "&amp;",
  "'": "&#39;",
  "<": "&lt;",
  ">": "&gt;",
} as const satisfies Record<string, string>;

type EscapableChar = keyof typeof htmlEscapeMap;

const isEscapableChar = (value: string): value is EscapableChar =>
  Object.hasOwn(htmlEscapeMap, value);

/** Escapes arbitrary user or platform text before interpolating into HTML email markup. */
export const escapeHtml = (input: string): string =>
  input.replaceAll(/["&'<>]/gu, (char) =>
    isEscapableChar(char) ? htmlEscapeMap[char] : char
  );

/** Ensures links embedded in plain-text emails use explicit https/http schemes only. */
export const safePlainHttpUrl = (rawUrl: string): string => {
  const parsed = URL.parse(rawUrl);

  if (
    parsed === null ||
    (parsed.protocol !== "https:" && parsed.protocol !== "http:")
  ) {
    return "https://app.peal.social";
  }

  return parsed.href;
};

/** Ensures links embedded in HTML emails use explicit https/http schemes and are HTML-escaped. */
export const safeHttpUrl = (rawUrl: string): string =>
  escapeHtml(safePlainHttpUrl(rawUrl));

/** What replaces a web or email address found in text a user wrote. */
const removedAddress = "[address removed]";

const addressPatterns = [
  /[a-z][a-z0-9+.-]*:\/\/\S*/giu,
  /[^\s@]+@[^\s@]+/gu,
  // Marks and symbols too: domain names in many scripts, and emoji ones, are made of them.
  /(?:[\p{L}\p{M}\p{N}\p{S}_-]+\.)+[\p{L}\p{M}]{2,}(?:[/:?#]\S*)?/gu,
  /(?:\d{1,3}\.){3}\d{1,3}(?:[/:?#]\S*)?/gu,
];

/**
 * Text a user wrote, made safe for mail sent from Peal's address: one line, at most `maxLength`
 * characters, and no address a mail app could turn into a link.
 *
 * Only the start of the text is read. The address patterns take quadratic time, so they must never
 * see text whose length a user chose. Normalizing can make text longer, so it is cut twice.
 */
export const plainMailText = (value: string, maxLength: number): string => {
  const readLength = maxLength * 4;

  const visible = value
    .slice(0, readLength)
    .normalize("NFKC")
    // Characters that show nothing would hide an address from the patterns below.
    .replaceAll(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "")
    .replaceAll(/[\p{Cc}\s]+/gu, " ")
    .replaceAll(/[\u3002\uFF0E\uFF61]/gu, ".")
    .slice(0, readLength)
    // A cut can split one character in two.
    .replaceAll(/\p{Cs}/gu, "");

  let text = visible;

  for (const pattern of addressPatterns) {
    text = text.replaceAll(pattern, removedAddress);
  }

  const characters = Array.from(
    new Intl.Segmenter("en").segment(text.trim()),
    ({ segment }) => segment
  );

  return characters.length > maxLength
    ? `${characters
        .slice(0, maxLength - 1)
        .join("")
        .trimEnd()}…`
    : characters.join("");
};

/** Strips CR/LF characters to prevent SMTP header injection in email subjects. */
export const sanitizeEmailHeader = (value: string): string =>
  value.replaceAll(/[\r\n]+/gu, " ").trim();
