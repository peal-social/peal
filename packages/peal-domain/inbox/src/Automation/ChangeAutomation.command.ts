import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { ReplyEmpty } from "../Comment/ReplyEmpty.rejection.ts";
import { ReplyTooLong } from "../Comment/ReplyTooLong.rejection.ts";
import { AutomationId } from "./Automation.id.ts";
import { AutomationNotFound } from "./AutomationNotFound.rejection.ts";
import { AutomationOver } from "./AutomationOver.rejection.ts";
import { InvalidKeywords } from "./StartAutomation.command.ts";

/** An automation's keywords or reply changed; it answers with them from now on. */
export class AutomationChanged extends Domain.Event("AutomationChanged", {
  keywords: Schema.Array(Schema.String),
  reply: Schema.String,
}) {}

/** Change an automation's keywords or its reply. Each left out stays as it is. */
export class ChangeAutomation extends Domain.Command(
  "ChangeAutomation",
  {
    middleware: [Session, Audited],
    input: {
      automationId: AutomationId,
      keywords: Schema.String.pipe(Schema.Array, Schema.optionalKey),
      reply: Schema.optionalKey(Schema.String),
    },
    events: [AutomationChanged],
    rejects: [
      MissingPermission,
      AutomationNotFound,
      AutomationOver,
      InvalidKeywords,
      ReplyEmpty,
      ReplyTooLong,
    ],
  },
  { description: "Changes an automation's keywords or reply. Needs inbox:reply." },
) {}
