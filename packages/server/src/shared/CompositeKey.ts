/**
 * Joins values into one key that two different lists can never share. Ids may contain `_` and `-`,
 * so joining them with either lets two different pairs give the same text. Here `:` only ever
 * separates parts: one inside a value is escaped.
 */
export const compositeKey = (...parts: readonly string[]): string =>
  parts.map((part) => part.replaceAll("%", "%25").replaceAll(":", "%3A")).join(":");
