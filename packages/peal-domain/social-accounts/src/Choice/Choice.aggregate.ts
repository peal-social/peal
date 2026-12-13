import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { memberWith } from "peal-domain-shared/Permission";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InvalidConnectState } from "../Attempt/InvalidConnectState.rejection.ts";
import { connectSocialAccounts } from "../Permissions.ts";
import { Login, Platform } from "../Platform.ts";
import { ChoiceId } from "./Choice.id.ts";
import { ChoiceExpired, ExpireChoice } from "./ExpireChoice.command.ts";
import { ChoiceMade, MakeChoice, NotOffered } from "./MakeChoice.command.ts";
import { ChoiceOffered, choiceLifetime, OfferChoice } from "./OfferChoice.command.ts";
import { Option } from "./Option.ts";

const fields = {
  workspaceId: WorkspaceId,
  platform: Platform,
  login: Schema.NullOr(Login),
  offeredTo: UserId,
  expiresAt: Schema.DateTimeUtc,
  options: Schema.Array(Option),
};

export const ChoiceState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Offered", fields),
  // Made or expired: kept only until `ChoiceLifetime` removes it.
  Schema.TaggedStruct("Ended", { ...fields, picked: Schema.Array(Schema.String) }),
]);
export type ChoiceState = typeof ChoiceState.Type;

/**
 * The accounts a sign-in reached, waiting for the member who signed in to
 * pick those to connect: the Pages a Facebook user manages, the locations
 * of a Business Profile. Bound to that member and workspace, it lasts 15
 * minutes and is made once; then it is removed (`ChoiceLifetime`).
 */
export class Choice extends Domain.Aggregate(
  "Choice",
  {
    id: ChoiceId,
    state: ChoiceState,
    initial: { _tag: "Absent" },
    commands: [OfferChoice, MakeChoice, ExpireChoice],
    keyOf: (command) => command.choiceId,
    decide: {
      OfferChoice: Effect.fn(function* (s, cmd, { now }) {
        const actor = yield* memberWith(connectSocialAccounts, cmd.workspaceId);
        if (s._tag !== "Absent") return yield* InvalidConnectState.make();

        return [
          ChoiceOffered.make({
            workspaceId: cmd.workspaceId,
            platform: cmd.platform,
            login: cmd.login,
            offeredTo: actor.userId,
            expiresAt: DateTime.makeUnsafe(DateTime.toEpochMillis(now) + choiceLifetime),
            options: cmd.options,
          }),
        ];
      }),
      MakeChoice: Effect.fn(function* (s, cmd, { now }) {
        const actor = yield* CurrentActor;
        if (
          s._tag !== "Offered" ||
          actor._tag !== "Member" ||
          actor.userId !== s.offeredTo ||
          actor.workspaceId !== s.workspaceId ||
          cmd.platform !== s.platform ||
          !DateTime.isLessThan(now, s.expiresAt)
        ) {
          return yield* InvalidConnectState.make();
        }
        for (const id of cmd.picked) {
          if (!s.options.some((option) => option.platformAccountId === id)) {
            return yield* NotOffered.make({ platformAccountId: id });
          }
        }

        return [ChoiceMade.make({ picked: cmd.picked })];
      }),
      ExpireChoice: (s) => (s._tag === "Offered" ? [ChoiceExpired.make()] : []),
    },
    evolve: {
      ChoiceOffered: (_, e) => ({
        _tag: "Offered" as const,
        workspaceId: e.workspaceId,
        platform: e.platform,
        login: e.login,
        offeredTo: e.offeredTo,
        expiresAt: e.expiresAt,
        options: e.options,
      }),
      ChoiceMade: (s, e) =>
        s._tag === "Offered" ? { ...s, _tag: "Ended" as const, picked: e.picked } : s,
      ChoiceExpired: (s) =>
        s._tag === "Offered" ? { ...s, _tag: "Ended" as const, picked: [] } : s,
    },
    reply: {
      OfferChoice: (s) => ({
        expiresAt: s._tag === "Absent" ? DateTime.makeUnsafe(0) : s.expiresAt,
      }),
      MakeChoice: (s) => ({
        picked:
          s._tag === "Ended"
            ? s.options.filter((option) => s.picked.includes(option.platformAccountId))
            : [],
      }),
    },
    transitions: {
      /** A choice is made once: an ended one never opens again. */
      EndedStaysEnded: ({ before, after }) => before._tag !== "Ended" || after._tag === "Ended",
    },
  },
  { description: "The accounts a sign-in reached, waiting for the member who signed in to pick." },
) {}
