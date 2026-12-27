/** What to tell a guest whose link failed: a dead link needs a new one, anything else says why. */
export const deadLinkCopy = (error: string): string =>
  /invalid|revoked|expired/iu.test(error)
    ? "It expired or was turned off. Ask the person who sent it for a new one."
    : error;
