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

/** Ensures links embedded in emails use explicit https/http schemes only. */
export const safeHttpUrl = (rawUrl: string): string => {
  const parsed = URL.parse(rawUrl);

  if (
    parsed === null ||
    (parsed.protocol !== "https:" && parsed.protocol !== "http:")
  ) {
    return "https://app.peal.social";
  }

  return escapeHtml(parsed.href);
};
