import { predict } from "@alchemy.run/domain/Aggregate";
import { describe, expect, it } from "@effect/vitest";
import type { Actor } from "@peal/domain";
import { apiKeyMember, CurrentActor, Peal } from "@peal/domain";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";

const now = DateTime.makeUnsafe("2027-01-01T00:00:00.000Z");

const as = (actor: Actor) => ({ context: Context.make(CurrentActor, actor), now });

/** A state no decision may look at. */
const untouchable = new Proxy(
  {},
  {
    get: (_, property) => {
      throw new Error(`the decision read state.${String(property)} before authorizing`);
    },
  },
);

describe("authorization in the aggregates", () => {
  // A resend is authorized by running the decision again on the current state. That only works
  // when the caller is judged before the state is, or "already done" would hide a refusal.
  // Recording a review is a decision across aggregates: the batch itself says who may review it.
  const outsider = apiKeyMember(
    WorkspaceId.make("ws_other"),
    UserId.make("usr_other"),
    "owner",
    ApiKeyId.make("key_other"),
    ["workspace:read"],
  );
  const commands = Peal.aggregates.flatMap((aggregate) =>
    aggregate.definition.commands.map((command) => [command.tag, aggregate] as const),
  );

  it.each(commands)("%s refuses an outsider before it reads any state", (tag, aggregate) => {
    const command = { _tag: tag, row: {}, workspaceId: "ws_mine" };
    const outcome = predict(aggregate, untouchable, command, as(outsider));

    expect(outcome._tag).toBe("Rejected");
    if (outcome._tag === "Rejected") {
      expect(["Forbidden", "HumanSessionRequired"]).toContain(outcome.rejection._tag);
    }
  });
});
