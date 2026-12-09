import * as Schema from "effect/Schema";

/**
 * Each model a workspace's erasure reaches, in the order it is reached.
 * What sends anything outside goes first, so nothing can act for the
 * workspace half-way: posts and their rules, articles, boosts, the inbox's
 * replies and messages, the webhooks' deliveries; then the social
 * accounts, whose tokens are deleted and revoked at their platforms; then
 * what only keeps (files, figures, notices, the assistant, the agent, the
 * audit log, short links, the public API's idempotency records and the
 * answers they keep); billing last, which ends the subscription.
 * The legal model is never reached: what the law has it keep stays, under
 * its own keys. Persisted: add, never rename.
 */
export const WorkspaceStep = Schema.Literals([
  "automations",
  "publishing",
  "blogs",
  "ads",
  "inbox",
  "webhooks",
  "socialAccounts",
  "media",
  "analytics",
  "notifications",
  "assistant",
  "agent",
  "auditLogs",
  "shortLinks",
  "idempotency",
  "billing",
]);
export type WorkspaceStep = typeof WorkspaceStep.Type;

/** The order a workspace's erasure reaches the models in. */
export const workspaceSteps: ReadonlyArray<WorkspaceStep> = WorkspaceStep.literals;

/**
 * Each model that keeps something of a person in a workspace that stays,
 * in the order a closing account is forgotten: what they wrote stays with
 * the workspace, without them. Persisted: add, never rename.
 */
export const PersonStep = Schema.Literals([
  "publishing",
  "blogs",
  "ads",
  "inbox",
  "notifications",
  "agent",
  "auditLogs",
]);
export type PersonStep = typeof PersonStep.Type;

/** The order a closing account is forgotten in. */
export const personSteps: ReadonlyArray<PersonStep> = PersonStep.literals;

/** How a model answered: done, or not yet (a boost that may still spend, an article on its way), to ask again. */
export const Outcome = Schema.Literals(["done", "wait"]);
export type Outcome = typeof Outcome.Type;
