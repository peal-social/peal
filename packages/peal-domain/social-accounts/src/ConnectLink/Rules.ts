// From packages/peal-server/src/channels/domain/connect-link.ts on main.

/** How long a link works unless its maker says otherwise: a week. */
export const defaultHours = 168;

/** The shortest and the longest a link may be asked to work, in hours. */
export const minHours = 1;
export const maxHours = 720;

/**
 * How many times a link's sign-ins may be started, all platforms together:
 * enough for someone who turns back from a platform a few times, few
 * enough that a link passed around cannot hammer a platform.
 */
export const maxStarts = 20;

/** How many links of a workspace may wait to be used at once. */
export const maxPending = 100;

/** How long a link is kept once it is over, for its maker to read. */
export const retention = "30 days";

const hour = 60 * 60 * 1000;

/** A link's lifetime in milliseconds. */
export const lifetimeOf = (hours: number): number => hours * hour;

/**
 * Whether a link may send its holder back to `returnUrl`: an address whose
 * origin is one of those registered, exactly. A `javascript:` or `data:`
 * address has no origin (`null`), which no partner registers.
 */
export const allowsReturnTo = (registered: ReadonlyArray<string>, returnUrl: string): boolean =>
  URL.canParse(returnUrl) && registered.includes(new URL(returnUrl).origin);
