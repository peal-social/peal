import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { Application, ApplicationLive } from "./Approval/Application.policy.ts";
import { Presentation, PresentationLive } from "./Approval/Presentation.policy.ts";
import { Report, ReportLive } from "./Approval/Report.policy.ts";
import { Conversation } from "./Conversation/Conversation.aggregate.ts";
import { Delivery, DeliveryLive } from "./Conversation/Delivery.policy.ts";
import { Details, DetailsLive } from "./Conversation/Details.view.ts";
import { DropConversation } from "./Conversation/DropConversation.rewrite.ts";
import { History, HistoryLive } from "./Conversation/History.view.ts";
import { Messaging } from "./Conversation/Messaging.decision.ts";
import { Removal, RemovalLive } from "./Conversation/Removal.policy.ts";
import { Retention, RetentionLive } from "./Conversation/Retention.policy.ts";
import { Desks } from "./Desks.view.ts";
import { Catalogue } from "./Skill/Catalogue.aggregate.ts";
import { Clearing, ClearingLive } from "./Skill/Clearing.policy.ts";
import { Creation } from "./Skill/Creation.decision.ts";
import { Deletion } from "./Skill/Deletion.decision.ts";
import { DropAuthor } from "./Skill/DropAuthor.rewrite.ts";
import { DropCatalogue } from "./Skill/DropCatalogue.rewrite.ts";
import { DropShelf } from "./Skill/DropShelf.rewrite.ts";
import { Editing } from "./Skill/Editing.decision.ts";
import { Emptying, EmptyingLive } from "./Skill/Emptying.policy.ts";
import { PersonalSkills, PersonalSkillsLive } from "./Skill/PersonalSkills.view.ts";
import { Sharing } from "./Skill/Sharing.decision.ts";
import { Shelf } from "./Skill/Shelf.aggregate.ts";
import { Unsharing } from "./Skill/Unsharing.decision.ts";
import { WorkspaceSkills, WorkspaceSkillsLive } from "./Skill/WorkspaceSkills.view.ts";

/**
 * The web app's agent, as state Peal decides and keeps: each person's
 * conversations and the messages they write, the skills they save, and
 * every change a conversation asks them to approve, from asked to shown,
 * approved or refused in person, made, or expired. The agent's own work
 * (reading the workspace, drafting, asking) is an AI process beside the
 * models, one session per conversation, which keeps its transcript; this
 * model tells it each message and what became of each change.
 */
export class Agent extends Domain.Model(
  "Agent",
  {
    aggregates: [Conversation, Shelf, Catalogue],
    decisions: [Messaging, Creation, Editing, Sharing, Unsharing, Deletion],
    views: [Details, History, PersonalSkills, WorkspaceSkills, Desks],
    policies: [Retention, Removal, Delivery, Presentation, Application, Report, Clearing, Emptying],
    rewrites: [DropConversation, DropShelf, DropCatalogue, DropAuthor],
  },
  {
    description:
      "Each person's conversations with the agent, their skills, and the changes the agent asks them to approve.",
  },
) {}

/** The guarded views and the policies. They require the `Sessions` and `Changes` external systems. */
export const AgentHandlers = Layer.mergeAll(
  DetailsLive,
  HistoryLive,
  PersonalSkillsLive,
  WorkspaceSkillsLive,
  RetentionLive,
  RemovalLive,
  DeliveryLive,
  PresentationLive,
  ApplicationLive,
  ReportLive,
  ClearingLive,
  EmptyingLive,
);
