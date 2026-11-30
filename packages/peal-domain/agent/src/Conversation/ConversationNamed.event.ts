import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/**
 * A conversation got a title: from its first message's first words
 * (`named` false), or named by the person or their agent (`named` true),
 * which the first words never replace.
 */
export class ConversationNamed extends Domain.Event("ConversationNamed", {
  title: Schema.String,
  named: Schema.Boolean,
}) {}
