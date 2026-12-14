import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { requiresHumanConsent } from "peal-domain-shared/PlatformConsent";
import { parseDurationMs } from "../RuleSpec.ts";

/** All 8 supported chat workflow trigger types. */
export const WorkflowTriggerType = Schema.Literals([
  "inbound_message",
  "referral",
  "story_mention",
  "comment",
  "reaction",
  "whatsapp_event",
  "api_call",
  "lead_received",
]);
export type WorkflowTriggerType = typeof WorkflowTriggerType.Type;

/** All 16 supported chat workflow node types. */
export const WorkflowNodeType = Schema.Literals([
  "trigger",
  "send_message",
  "reply_to_comment",
  "condition",
  "delay",
  "wait_for_reply",
  "a_b_split",
  "set_variable",
  "set_field",
  "add_tag",
  "remove_tag",
  "enroll_sequence",
  "webhook",
  "ai",
  "handoff",
  "end",
]);
export type WorkflowNodeType = typeof WorkflowNodeType.Type;

/** Trigger matching configuration on a workflow's entry node. */
export const WorkflowTriggerConfig = Schema.Struct({
  type: WorkflowTriggerType,
  /** Keywords matched for `inbound_message` or `comment` triggers (case-insensitive). */
  keywords: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120))).check(
      Schema.isMaxLength(50),
    ),
  ),
  matchMode: Schema.optionalKey(Schema.Literals(["contains", "exact", "starts_with", "regex"])),
  /** Only fire on the contact's first inbound message in the conversation (`inbound_message`). */
  onlyFirstMessage: Schema.optionalKey(Schema.Boolean),
  /** Referral ref parameter for `referral` triggers (ig.me / m.me / click-to-message ad). */
  referralRef: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  /** Optional platform filter restricting which connected channels can trigger this workflow. */
  platforms: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(20))),
  /** Optional social account ID filter. */
  socialAccountIds: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(50))),
  /** Optional WhatsApp event subtype (`whatsapp_event`). */
  whatsappEventType: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(64))),
});
export type WorkflowTriggerConfig = typeof WorkflowTriggerConfig.Type;

/** One node in a chat workflow directed graph. */
export const WorkflowNode = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  type: WorkflowNodeType,
  label: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(120))),
  /** Node-type-specific configuration object (validated statically by `validateWorkflowGraph`). */
  config: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
});
export type WorkflowNode = typeof WorkflowNode.Type;

/** Directed edge connecting `source` node to `target` node, optionally on a named branch. */
export const WorkflowEdge = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  source: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  target: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  /** Branch label such as `true`, `false`, `reply`, `timeout`, `a`, `b`, or `null` for default. */
  branch: Schema.String.check(Schema.isMaxLength(64)).pipe(Schema.NullOr, Schema.optionalKey),
});
export type WorkflowEdge = typeof WorkflowEdge.Type;

/** Complete workflow graph definition. */
export const WorkflowGraph = Schema.Struct({
  trigger: WorkflowTriggerConfig,
  nodes: Schema.Array(WorkflowNode).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  edges: Schema.Array(WorkflowEdge).check(Schema.isMaxLength(200)),
  /** Optional per-contact cooldown in hours (0-720). */
  cooldownHours: Schema.optionalKey(
    Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 720 })),
  ),
});
export type WorkflowGraph = typeof WorkflowGraph.Type;

/** Full workflow specification (no end-user PII). */
export const WorkflowSpec = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  description: Schema.String.check(Schema.isMaxLength(500)).pipe(Schema.NullOr, Schema.optionalKey),
  graph: WorkflowGraph,
});
export type WorkflowSpec = typeof WorkflowSpec.Type;

/** Platforms that support `reply_to_comment` nodes (filtered by `requiresHumanConsent` at validation time). */
const commentPlatforms = new Set(["instagram", "facebook", "youtube", "tiktok", "x", "linkedin"]);

/**
 * Static graph validator enforcing:
 * - Unique node IDs and unique edge IDs
 * - Valid edge endpoints (and no self-loops)
 * - Exactly one `trigger` node
 * - Reachability of every node from the `trigger` node
 * - Node-type config & platform-specific compliance guards (including strict `HUMAN_AGENT` ban)
 */
export const validateWorkflowGraph = (spec: WorkflowSpec): ReadonlyArray<string> => {
  const violations: Array<string> = [];
  const { graph } = spec;

  // 1. Unique node IDs & single trigger check
  const nodeMap = new Map<string, WorkflowNode>();
  const triggers: Array<WorkflowNode> = [];
  for (const node of graph.nodes) {
    if (nodeMap.has(node.id)) {
      violations.push(`Duplicate node id '${node.id}'.`);
    } else {
      nodeMap.set(node.id, node);
    }
    if (node.type === "trigger") {
      triggers.push(node);
    }
  }
  if (triggers.length === 0) {
    violations.push("Workflow graph must contain exactly one trigger node (found 0).");
  } else if (triggers.length > 1) {
    violations.push(
      `Workflow graph must contain exactly one trigger node (found ${triggers.length}).`,
    );
  }

  // 2. Unique edge IDs & valid endpoints
  const edgeIds = new Set<string>();
  const adjacency = new Map<string, Array<string>>();
  for (const edge of graph.edges) {
    if (edgeIds.has(edge.id)) {
      violations.push(`Duplicate edge id '${edge.id}'.`);
    } else {
      edgeIds.add(edge.id);
    }
    if (!nodeMap.has(edge.source)) {
      violations.push(`Edge '${edge.id}' references missing source node '${edge.source}'.`);
    }
    if (!nodeMap.has(edge.target)) {
      violations.push(`Edge '${edge.id}' references missing target node '${edge.target}'.`);
    }
    if (edge.source === edge.target) {
      violations.push(`Edge '${edge.id}' cannot form a self-loop on '${edge.source}'.`);
    }
    const list = adjacency.get(edge.source) ?? [];
    list.push(edge.target);
    adjacency.set(edge.source, list);
  }

  // 3. Reachability from trigger node
  if (triggers.length === 1 && triggers[0] !== undefined) {
    const visited = new Set<string>();
    const queue: Array<string> = [triggers[0].id];
    visited.add(triggers[0].id);
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const next of adjacency.get(current) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    for (const node of graph.nodes) {
      if (!visited.has(node.id)) {
        violations.push(`Node '${node.id}' (${node.type}) is unreachable from the trigger node.`);
      }
    }
  }

  // 4. Platform-specific & per-node config guards
  const platforms = graph.trigger.platforms ?? [];
  for (const node of graph.nodes) {
    const cfg = node.config ?? {};
    Match.value(node.type).pipe(
      Match.literalsExhaustive({
        send_message: () => {
          const tag = cfg["tag"];
          if (Predicate.isString(tag) && tag.toUpperCase() === "HUMAN_AGENT") {
            violations.push(
              `Node '${node.id}': HUMAN_AGENT message tag is strictly forbidden for automated sends.`,
            );
          }
          const text = cfg["text"];
          const hasContent =
            (Predicate.isString(text) && text.trim().length > 0) ||
            cfg["template"] !== undefined ||
            (Array.isArray(cfg["cards"]) && cfg["cards"].length > 0) ||
            (Array.isArray(cfg["mediaUrls"]) && cfg["mediaUrls"].length > 0);
          if (!hasContent) {
            violations.push(
              `Node '${node.id}': send_message requires text, mediaUrls, cards, or a WhatsApp template.`,
            );
          }
          if (
            cfg["template"] !== undefined &&
            platforms.length > 0 &&
            !platforms.includes("whatsapp")
          ) {
            violations.push(
              `Node '${node.id}': WhatsApp template payload is only valid on whatsapp workflows.`,
            );
          }
          if (
            Array.isArray(cfg["cards"]) &&
            cfg["cards"].length > 0 &&
            platforms.length > 0 &&
            platforms.every((p) => p === "whatsapp" || p === "telegram")
          ) {
            violations.push(
              `Node '${node.id}': carousel cards are not supported on platforms [${platforms.join(", ")}].`,
            );
          }
        },
        reply_to_comment: () => {
          if (
            platforms.length > 0 &&
            (!platforms.some((p) => commentPlatforms.has(p)) ||
              platforms.some(requiresHumanConsent))
          ) {
            violations.push(
              `Node '${node.id}': reply_to_comment is not supported on platforms [${platforms.join(", ")}].`,
            );
          }
          const text = cfg["text"];
          if (!Predicate.isString(text) || text.trim().length === 0) {
            violations.push(`Node '${node.id}': reply_to_comment requires non-empty text.`);
          }
        },
        delay: () => {
          const dur = cfg["duration"];
          if (!Predicate.isString(dur) || parseDurationMs(dur) === null) {
            violations.push(
              `Node '${node.id}': delay requires a valid duration (e.g. '5m', '1h', '1d').`,
            );
          }
        },
        wait_for_reply: () => {
          const timeout = cfg["timeout"];
          if (
            timeout !== undefined &&
            (!Predicate.isString(timeout) || parseDurationMs(timeout) === null)
          ) {
            violations.push(`Node '${node.id}': wait_for_reply timeout must be a valid duration.`);
          }
        },
        a_b_split: () => {
          const pct = cfg["percentA"];
          if (!Predicate.isNumber(pct) || pct < 0 || pct > 100) {
            violations.push(`Node '${node.id}': a_b_split requires percentA between 0 and 100.`);
          }
        },
        webhook: () => {
          const url = cfg["url"];
          if (!Predicate.isString(url) || !url.startsWith("https://")) {
            violations.push(`Node '${node.id}': webhook node requires an HTTPS url.`);
          }
        },
        ai: () => {
          if (
            !Predicate.isString(cfg["provider"]) ||
            !Predicate.isString(cfg["model"]) ||
            !Predicate.isString(cfg["prompt"])
          ) {
            violations.push(`Node '${node.id}': ai node requires provider, model, and prompt.`);
          }
        },
        enroll_sequence: () => {
          const sequenceId = cfg["sequenceId"];
          if (!Predicate.isString(sequenceId) || sequenceId.length === 0) {
            violations.push(`Node '${node.id}': enroll_sequence requires sequenceId.`);
          }
        },
        set_variable: () => {
          const key = cfg["variable"];
          if (!Predicate.isString(key) || key.length === 0) {
            violations.push(`Node '${node.id}': set_variable requires a non-empty variable name.`);
          }
        },
        set_field: () => {
          const key = cfg["field"];
          if (!Predicate.isString(key) || key.length === 0) {
            violations.push(`Node '${node.id}': set_field requires a non-empty field name.`);
          }
        },
        add_tag: () => {
          const tag = cfg["tag"];
          if (!Predicate.isString(tag) || tag.length === 0) {
            violations.push(`Node '${node.id}': add_tag requires a non-empty tag.`);
          }
        },
        remove_tag: () => {
          const tag = cfg["tag"];
          if (!Predicate.isString(tag) || tag.length === 0) {
            violations.push(`Node '${node.id}': remove_tag requires a non-empty tag.`);
          }
        },
        trigger: () => undefined,
        condition: () => undefined,
        handoff: () => undefined,
        end: () => undefined,
      }),
    );
  }

  return violations;
};
