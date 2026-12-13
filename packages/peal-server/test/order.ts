type Plain = string | number | boolean | null;

/**
 * The order `Array#sort` gives without a comparator: by each value's text,
 * code unit by code unit (a tuple's text is its values joined by commas).
 */
export const byText = (
  a: Plain | ReadonlyArray<Plain>,
  b: Plain | ReadonlyArray<Plain>,
): number => {
  const x = String(a);
  const y = String(b);
  if (x < y) return -1;
  if (x > y) return 1;
  return 0;
};
