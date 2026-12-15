/** Joins optional class tokens cleanly without external runtime dependencies. */
export type ClassValue = string | false | null | undefined;

export const cx = (...tokens: readonly ClassValue[]): string => {
  const classes: string[] = [];

  for (const token of tokens) {
    if (token !== false && token !== null && token !== undefined) {
      const trimmed = token.trim();

      if (trimmed.length > 0) {
        classes.push(trimmed);
      }
    }
  }

  return classes.join(" ");
};
