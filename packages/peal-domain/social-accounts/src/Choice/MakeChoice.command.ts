import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { Session } from "peal-domain-shared/Session.middleware";
import { InvalidConnectState } from "../Attempt/InvalidConnectState.rejection.ts";
import { Platform } from "../Platform.ts";
import { ChoiceId } from "./Choice.id.ts";
import { Option } from "./Option.ts";

/** A pick names an account the sign-in did not reach. */
export class NotOffered extends Domain.Rejection(
  "NotOffered",
  { platformAccountId: Schema.String },
  {
    httpApiStatus: 400,
    description: "The sign-in did not reach this account: pick among those offered.",
  },
) {}

/** The member picked the accounts to connect: the choice is used, and removed. */
export class ChoiceMade extends Domain.Event("ChoiceMade", {
  picked: Schema.Array(Schema.String),
}) {}

/**
 * Pick the accounts to connect among those a sign-in reached: only the
 * member it was offered to, in their workspace, for its platform, before
 * it ran out, and once. The server then connects each one it answers, or
 * connects it again where the workspace has it.
 */
export class MakeChoice extends Domain.Command(
  "MakeChoice",
  {
    middleware: [Session, Audited],
    input: {
      choiceId: ChoiceId,
      platform: Platform,
      picked: Schema.NonEmptyArray(Schema.NonEmptyString),
    },
    events: [ChoiceMade],
    rejects: [InvalidConnectState, NotOffered],
    reply: { picked: Schema.Array(Option) },
  },
  {
    description:
      "Picks the accounts to connect among those a sign-in reached, once, within 15 minutes. Answers the accounts picked.",
  },
) {}
