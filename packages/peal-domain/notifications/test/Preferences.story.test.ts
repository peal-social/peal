import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { NotYours } from "../src/NotYours.rejection.ts";
import { Choices } from "../src/Preferences/Choices.view.ts";
import {
  ChoosePreferences,
  PreferencesChosen,
} from "../src/Preferences/ChoosePreferences.command.ts";
import { defaultEmail } from "../src/Preferences/Email.ts";
import { Preferences } from "../src/Preferences/Preferences.aggregate.ts";
import { as, asKey, author, scheduler, story } from "./fixtures.ts";

const preferences = Preferences.ref(author);

describe("a person's choices", () => {
  it.effect(
    "are the defaults until they choose: the view has none, and the aggregate decides from the defaults",
    () =>
      story(
        Story.view(Choices, preferences, Story.none),
        Story.state(preferences, { email: defaultEmail, everyPost: false, generation: 0 }),
      ),
  );

  it.effect("change only what is named", () =>
    story(
      as(author),
      Story.when(ChoosePreferences.make({ userId: author, email: { comments: true } })),
      Story.then(
        preferences,
        PreferencesChosen.make({ email: { ...defaultEmail, comments: true }, everyPost: false }),
      ),
      Story.replied({ email: { ...defaultEmail, comments: true }, everyPost: false }),
      Story.when(ChoosePreferences.make({ userId: author, everyPost: true })),
      Story.then(
        preferences,
        PreferencesChosen.make({ email: { ...defaultEmail, comments: true }, everyPost: true }),
      ),
      Story.replied({ email: { ...defaultEmail, comments: true }, everyPost: true }),
      Story.view(Choices, preferences, {
        email: { ...defaultEmail, comments: true },
        everyPost: true,
      }),
    ),
  );

  it.effect("chosen as they already are, record nothing", () =>
    story(
      as(author),
      Story.when(
        ChoosePreferences.make({ userId: author, email: { postFailed: true }, everyPost: false }),
      ),
      Story.then(preferences),
      Story.replied({ email: defaultEmail, everyPost: false }),
    ),
  );

  it.effect(
    "are the person's own: another person, an API key and staff acting as them are refused",
    () =>
      story(
        as(scheduler),
        Story.when(ChoosePreferences.make({ userId: author, everyPost: true })),
        Story.rejected(NotYours.make()),
        asKey(author),
        Story.when(ChoosePreferences.make({ userId: author, everyPost: true })),
        Story.rejected(PersonRequired.make()),
        as(author, { _tag: "Session", secondFactor: false, impersonatedBy: scheduler }),
        Story.when(ChoosePreferences.make({ userId: author, everyPost: true })),
        Story.rejected(PersonRequired.make()),
      ),
  );
});
