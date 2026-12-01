import { maxPicked } from "peal-domain-agent/Limits";

import type { PickedSkill } from "#agent/timeline.ts";

/** A skill the menu offers: its id and its name. */
interface Offered {
  readonly skillId: string;
  readonly name: string;
}

// How the composer picks skills: the "/" menu, which lists the person's
// skills by what follows the "/", and the chips a message sends with it.
// The "/" itself is found in the text by ui-sdk's trigger menu; what it
// lists, and when it stays open, is decided here, so it is tested apart
// from the page.

/**
 * The skills a message may still pick: none once it holds the most a
 * message takes, and never one it holds already.
 */
export const offeredSkills = <S extends Offered>(
  skills: readonly S[],
  picked: readonly PickedSkill[]
): readonly S[] =>
  picked.length >= maxPicked
    ? []
    : skills.filter(
        ({ skillId }) => !picked.some((each) => each.skillId === skillId)
      );

/** The skills whose name holds the query, whatever its case. */
export const matchingSkills = <S extends Offered>(
  skills: readonly S[],
  query: string
): readonly S[] => {
  const wanted = query.toLocaleLowerCase();

  return skills.filter(({ name }) => name.toLocaleLowerCase().includes(wanted));
};

/**
 * What the "/" menu lists for what follows the "/" (then "Create
 * skill…"), or null when it stays closed: a query with a space in it
 * keeps it open only while a skill's name holds it, so a sentence that
 * starts with "/" goes on as text, and Enter sends it.
 */
export const slashSkillsOf = <S extends Offered>(
  query: string,
  offered: readonly S[]
): readonly S[] | null => {
  const listed = matchingSkills(offered, query);

  return listed.length === 0 && /\s/u.test(query) ? null : listed;
};

/** The skills picked once this one joins them, never twice, three at most. */
export const pickSkill = (
  picked: readonly PickedSkill[],
  skill: PickedSkill
): readonly PickedSkill[] =>
  picked.some(({ skillId }) => skillId === skill.skillId) ||
  picked.length >= maxPicked
    ? picked
    : [...picked, { name: skill.name, skillId: skill.skillId }];

/**
 * The text a message sends: what was written, or, with only skills
 * picked, their names, as a message needs text.
 */
export const sentTextOf = (
  text: string,
  picked: readonly PickedSkill[]
): string => {
  const written = text.trim();

  return written === "" ? picked.map(({ name }) => name).join(", ") : written;
};

/**
 * What the person wrote in a message they sent, or null when they wrote
 * nothing and its text is only the names of the skills it picked
 * (`sentTextOf`): the chips say it already.
 */
export const writtenTextOf = (message: {
  readonly skills: readonly PickedSkill[];
  readonly text: string;
}): string | null =>
  message.skills.length > 0 && message.text === sentTextOf("", message.skills)
    ? null
    : message.text;
