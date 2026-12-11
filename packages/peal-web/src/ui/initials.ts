/**
 * Up to two letters of a name, for an avatar without a picture: the first
 * letter of its first two words, a handle's leading "@" left out.
 */
export const initialsOf = (name: string): string =>
  name
    .replace(/^@+/u, "")
    .split(/\s+/u)
    .filter((word) => word !== "")
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");
