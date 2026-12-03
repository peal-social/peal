import { Story } from "@alchemy.run/domain/Story";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { member, type Actor } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Agent, AgentHandlers } from "../src/Agent.model.ts";
import { applicationLive } from "../src/Approval/Application.policy.ts";
import { Changes } from "../src/Approval/Changes.external.ts";
import { Conversation } from "../src/Conversation/Conversation.aggregate.ts";
import { ConversationId } from "../src/Conversation/Conversation.id.ts";
import { ConversationStarted } from "../src/Conversation/StartConversation.command.ts";
import { deskId } from "../src/Desk.id.ts";
import { Sessions } from "../src/Sessions.external.ts";
import { Catalogue } from "../src/Skill/Catalogue.aggregate.ts";
import { Shelf } from "../src/Skill/Shelf.aggregate.ts";

// Synthetic ids only.
export const ws = WorkspaceId.make("ws-1");
export const alice = UserId.make("user-alice");
export const bob = UserId.make("user-bob");
export const c1 = ConversationId.make("conversation-1");
export const conversation = Conversation.ref(c1);
export const aliceDesk = deskId(ws, alice);
export const shelf = Shelf.ref(aliceDesk);
export const catalogue = Catalogue.ref(ws);
export const morning = "2026-11-30T09:00:00Z";

/** The sessions and the other models' changes are faked: each story answers their calls. */
export const story = Story.make(Agent, { layer: AgentHandlers, stub: [Sessions, Changes] });

/**
 * The same, with a run of `Application` that stops on a defect run again at
 * once, as the platform redelivers a run that crashed before its inbox row
 * was deleted (the in-memory host never redelivers).
 */
export const redelivering = Story.make(Agent, {
  layer: Layer.merge(AgentHandlers, applicationLive({ retry: Schedule.recurs(1) })),
  stub: [Sessions, Changes],
});

export const user = ["assistant:use"];
export const manager = ["assistant:use", "assistant:configure"];

/** Alice in her own session. */
export const alicePerson = (permissions: ReadonlyArray<string> = user): Actor =>
  member(ws, permissions, alice, { _tag: "Session", secondFactor: false });

/** Alice's agent: her session acts as her, but not in person. */
export const aliceAgent: Actor = member(ws, user, alice, { _tag: "OAuth", clientId: "peal-agent" });

export const as = (actor: Actor = alicePerson()) => Story.provide(CurrentActor, actor);
export const asBob = Story.provide(
  CurrentActor,
  member(ws, manager, bob, { _tag: "Session", secondFactor: false }),
);
export const asKey = Story.provide(
  CurrentActor,
  member(ws, manager, alice, { _tag: "ApiKey", keyId: "key-1" }),
);

export const started = ConversationStarted.make({ workspaceId: ws, userId: alice });
export const aliceAs = { workspaceId: ws, userId: alice };
