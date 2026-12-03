import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { DataSubject } from "peal-domain-shared/DataSubject";
import { Row } from "./Inbox/NoticeIndex.ts";
import { Choice } from "./Preferences/ChoosePreferences.command.ts";

/**
 * What the notifications keep of a person, for a copy of their data: their
 * notices, across their workspaces, each with whether they read it, and
 * their choices of what to be emailed. A notice holds ids, counts and
 * reasons, never what anyone wrote.
 */
export const Section = Schema.Struct({ notices: Schema.Array(Row), preferences: Choice });
export type Section = typeof Section.Type;

/** The notifications' part of a person's copy of their data. The server implements it, reading as the person. */
export class PersonalData extends Context.Service<
  PersonalData,
  { readonly of: (subject: DataSubject) => Effect.Effect<Section> }
>()("Peal/Notifications/PersonalData") {}

/** Over each person's section held in memory, for stories and tests; a person it holds nothing of has `none`. */
export const memoryPersonalData = (sections: Readonly<Record<string, Section>>, none: Choice) =>
  Layer.succeed(
    PersonalData,
    PersonalData.of({
      of: (subject) =>
        Effect.succeed(sections[subject.userId] ?? { notices: [], preferences: none }),
    }),
  );
