import * as Duration from "effect/Duration";

/** The longest message a person sends. */
export const maxMessageLength = 8000;
/** The most files a message attaches. */
export const maxFiles = 10;
/** The most skills a message picks. */
export const maxPicked = 3;
/** The most skills a person sees in a workspace, theirs and the workspace's. */
export const maxSkills = 100;
/** The longest skill name, and its instructions. */
export const maxSkillName = 60;
export const maxInstructions = 8000;
/** The longest title, and how much of a first message names a conversation. */
export const maxTitle = 120;
export const fallbackTitle = 60;
/** A conversation is kept 90 days after its last message, and one nobody wrote in a day after it started. */
export const retention = Duration.days(90);
export const emptyRetention = Duration.hours(24);
/** How long a change waits for the person once it is shown: past it, it expires and the person asks again. */
export const approvalLifetime = Duration.hours(24);
