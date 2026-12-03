import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { NotSignedIn } from "peal-domain-shared/NotSignedIn.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { DigestTurnedOff } from "../Digest/DigestTurnedOff.event.ts";
import { NotYours } from "../NotYours.rejection.ts";
import { Email, EmailChange } from "./Email.ts";

/** A person's choices: which notices they also get by email, and whether they hear of every post. */
export const Choice = Schema.Struct({ email: Email, everyPost: Schema.Boolean });
export type Choice = typeof Choice.Type;

/** The person's choices, whole, as they now stand. */
export class PreferencesChosen extends Domain.Event("PreferencesChosen", {
  email: Email,
  everyPost: Schema.Boolean,
}) {}

/**
 * The person now gets the weekly digest. `generation` counts the times it
 * was turned on: an unsubscribe link carries the one it was made under, so
 * a link from before stops nothing.
 */
export class DigestTurnedOn extends Domain.Event("DigestTurnedOn", { generation: Schema.Int }) {}

/**
 * Change one's own choices: each email category, the weekly digest, and
 * whether to hear of every post of one's workspaces (for those who may
 * schedule posts) or only one's own. Only what it names changes. The
 * person themself only: not an API key, nor staff acting as them.
 */
export class ChoosePreferences extends Domain.Command(
  "ChoosePreferences",
  {
    middleware: [Session, Audited],
    input: {
      userId: UserId,
      email: Schema.optionalKey(EmailChange),
      everyPost: Schema.optionalKey(Schema.Boolean),
    },
    events: [PreferencesChosen, DigestTurnedOn, DigestTurnedOff],
    rejects: [NotSignedIn, PersonRequired, NotYours],
    reply: Choice.fields,
  },
  {
    description:
      "Changes your own notification choices: which notices you also get by email, the weekly digest, and whether you hear of every post or only your own. Only what you name changes. Replies your choices as they now stand.",
  },
) {}
