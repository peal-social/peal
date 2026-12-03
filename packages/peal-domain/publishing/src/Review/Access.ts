import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";

/**
 * What a link lets whoever opens it do: see the post (`view`); see it and
 * comment (`comment`); see it, comment, and approve it or ask for changes
 * (`approve`). Stored: add a level, never rename or remove one.
 */
export const Access = Schema.Literals(["view", "comment", "approve"]);
export type Access = typeof Access.Type;

const levels: Readonly<Record<Access, number>> = { view: 0, comment: 1, approve: 2 };

/** Whether a link of `access` lets its visitors do what `needed` takes. */
export const allows = (access: Access, needed: Access): boolean => levels[access] >= levels[needed];

/** How long a link works when nobody says: 14 days. */
export const defaultLifetimeHours = 14 * 24;

/** The shortest a link works: an hour. The longest: 90 days. */
export const minLifetimeHours = 1;
export const maxLifetimeHours = 90 * 24;

/** A link's lifetime, in whole hours, kept between the shortest and the longest. */
export const lifetimeOf = (hours: number | null): Duration.Duration =>
  Duration.hours(
    hours === null
      ? defaultLifetimeHours
      : Math.min(maxLifetimeHours, Math.max(minLifetimeHours, hours)),
  );

/** The most links a post has working at once. */
export const maxOpenLinksPerPost = 20;
