// Where a connect link's page sends its holder back once done: the
// address its maker gave, which the server checks against the origins its
// partner registered. The page follows it only when it is a web address,
// so a link the server accepted before that check, or one it ever lets
// through, never runs a script on this origin.

/** The link's return address when it is an http or https one, else null. */
export const returnAddressOf = (address: string | null): string | null => {
  if (address === null || !URL.canParse(address)) {
    return null;
  }

  const { protocol } = new URL(address);

  return protocol === "https:" || protocol === "http:" ? address : null;
};
