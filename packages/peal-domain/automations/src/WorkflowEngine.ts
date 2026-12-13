import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationId } from "./Automation/Automation.id.ts";
import { initialControls } from "./Controls/Controls.aggregate.ts";
import {
  evaluateCondition,
  type FactRecord,
  isFactRecord,
  renderTemplate,
  resolvePath,
} from "./Evaluator.ts";
import { InternalApi } from "./InternalApi.api.ts";
import { Actions } from "./Ports/Actions.ts";
import { Announcements } from "./Ports/Announcements.ts";
import { Contacts } from "./Ports/Contacts.ts";
import { Metering } from "./Ports/Metering.ts";
import { Triggers } from "./Ports/Triggers.ts";
import { type ConditionOperator, parseDurationMs } from "./RuleSpec.ts";
import { RunId } from "./Run/Run.id.ts";
import { RunStore } from "./Run/RunStore.ts";
import { SequenceId } from "./Sequence/Sequence.id.ts";
import { enrollContactFromAutomation } from "./SequenceEngine.ts";
import { ExecutionId } from "./Workflow/Workflow.id.ts";
import type {
  WorkflowEdge,
  WorkflowNode,
  WorkflowSpec,
  WorkflowTriggerConfig,
  WorkflowTriggerType,
} from "./Workflow/WorkflowGraph.ts";
import {
  type WorkflowExecutionRow,
  type WorkflowRow,
  WorkflowStore,
} from "./Workflow/WorkflowStore.ts";

const maxNodeTransitions = 50;
const referralDedupeMs = 60_000;
const window24hMs = 24 * 60 * 60_000;

const asString = <T>(value: T, fallback: string): string => {
  if (Predicate.isString(value)) return value;
  if (Predicate.isNumber(value) || Predicate.isBoolean(value)) return String(value);
  return fallback;
};

/** Deterministic hash (0..99) for `a_b_split` routing by `(workflowId, contactId)`. */
const deterministicBucket = (workflowId: string, seed: string): number => {
  let hash = 2166136261;
  const input = `${workflowId}:${seed}`;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % 100;
};

/** Inbound trigger payload for dispatching chat workflows. */
export interface WorkflowTriggerEvent {
  readonly eventId: string;
  readonly workspaceId: WorkspaceId;
  readonly triggerType: WorkflowTriggerType;
  readonly occurredAt: DateTime.Utc;
  readonly contactId: string | null;
  readonly socialAccountId?: string | null;
  readonly conversationId?: string | null;
  readonly platform?: string | null;
  readonly text?: string | null;
  readonly isFirstMessage?: boolean;
  readonly comment?: FactRecord;
  readonly postback?: FactRecord;
  readonly referral?: FactRecord;
  readonly variables?: FactRecord;
  readonly automated?: boolean;
}

/** Check whether a workflow's trigger config matches an inbound trigger event. */
export const matchesWorkflowTrigger = (
  trigger: WorkflowTriggerConfig,
  event: WorkflowTriggerEvent,
): boolean => {
  if (trigger.type !== event.triggerType) return false;
  if (
    trigger.platforms !== undefined &&
    trigger.platforms.length > 0 &&
    (event.platform == null || !trigger.platforms.includes(event.platform))
  ) {
    return false;
  }
  if (
    trigger.socialAccountIds !== undefined &&
    trigger.socialAccountIds.length > 0 &&
    (event.socialAccountId == null || !trigger.socialAccountIds.includes(event.socialAccountId))
  ) {
    return false;
  }
  if (trigger.type === "inbound_message" && trigger.onlyFirstMessage === true) {
    if (event.isFirstMessage !== true) return false;
  }
  if (trigger.type === "referral" && trigger.referralRef !== undefined) {
    const ref = event.referral?.["ref"];
    if (!Predicate.isString(ref) || ref !== trigger.referralRef) return false;
  }
  if (trigger.keywords !== undefined && trigger.keywords.length > 0) {
    const text = (event.text ?? "").toLowerCase();
    const mode = trigger.matchMode ?? "contains";
    const matched = trigger.keywords.some((kw) => {
      const needle = kw.toLowerCase();
      return Match.value(mode).pipe(
        Match.literalsExhaustive({
          exact: () => text.trim() === needle,
          starts_with: () => text.trim().startsWith(needle),
          regex: () => {
            try {
              return new RegExp(kw, "iu").test(event.text ?? "");
            } catch {
              return false;
            }
          },
          contains: () => text.includes(needle),
        }),
      );
    });
    if (!matched) return false;
  }
  return true;
};

const nextEdgeOf = (
  edges: ReadonlyArray<WorkflowEdge>,
  sourceId: string,
  branch?: string,
): WorkflowEdge | undefined => {
  if (branch !== undefined) {
    const exact = edges.find((e) => e.source === sourceId && e.branch === branch);
    if (exact !== undefined) return exact;
  }
  return edges.find((e) => e.source === sourceId && (e.branch === null || e.branch === undefined));
};

const runFromNode = (args: {
  readonly spec: WorkflowSpec;
  readonly execution: WorkflowExecutionRow;
  readonly startNodeId: string;
  readonly startBranch?: string;
  readonly advanceFromStartNode?: boolean;
  readonly now: DateTime.Utc;
}) =>
  Effect.gen(function* () {
    const wfStore = yield* WorkflowStore;
    const runStore = yield* RunStore;
    const actions = yield* Actions;
    const contacts = yield* Contacts;
    const announcements = yield* Announcements;

    const nodesById = new Map<string, WorkflowNode>(
      args.spec.graph.nodes.map((node) => [node.id, node]),
    );
    const { edges } = args.spec.graph;
    const vars = { ...args.execution.variables };
    let seq = args.execution.stepsExecuted;
    let stepsExecuted = args.execution.stepsExecuted;
    let currentId: string | null = args.startNodeId;
    let forcedBranch = args.startBranch;
    let transitions = 0;

    const recordEvent = (ev: {
      readonly nodeId: string;
      readonly nodeType: string;
      readonly status: "entered" | "succeeded" | "waiting" | "skipped" | "failed";
      readonly branch?: string | null;
      readonly detail?: string | null;
    }) => {
      seq += 1;
      return wfStore.appendExecutionEvent({
        eventId: `${args.execution.executionId}:ev:${seq}`,
        executionId: args.execution.executionId,
        workspaceId: args.execution.workspaceId,
        workflowId: args.execution.workflowId,
        seq,
        nodeId: ev.nodeId,
        nodeType: ev.nodeType,
        status: ev.status,
        branch: ev.branch ?? null,
        detail: ev.detail ?? null,
        at: args.now,
      });
    };

    // If resuming from a paused node (`wait_for_reply` via `reply`/`timeout`, or `delay` via default edge), step straight across its outgoing edge
    if (args.advanceFromStartNode === true || forcedBranch !== undefined) {
      const edge = nextEdgeOf(edges, args.startNodeId, forcedBranch);
      currentId = edge?.target ?? null;
      forcedBranch = undefined;
    }

    type StepOutcome =
      | { readonly _tag: "Next"; readonly branch?: string }
      | { readonly _tag: "Stop" }
      | { readonly _tag: "Return"; readonly execution: WorkflowExecutionRow };

    const nextStep: StepOutcome = { _tag: "Next" };

    const failNode = (node: WorkflowNode, errorCode: string) => {
      const failed: WorkflowExecutionRow = {
        ...args.execution,
        status: "failed",
        currentNodeId: node.id,
        waitingKind: null,
        waitingSaveAs: null,
        resumeAt: null,
        variables: vars,
        stepsExecuted,
        errorCode,
        finishedAt: args.now,
      };
      return recordEvent({
        nodeId: node.id,
        nodeType: node.type,
        status: "failed",
        detail: errorCode,
      }).pipe(
        Effect.andThen(wfStore.putExecution(failed)),
        Effect.andThen(
          announcements.announce({
            _tag: "WorkflowRunFailed",
            eventId: `wf-fail:${failed.executionId}`,
            workspaceId: failed.workspaceId,
            workflowId: failed.workflowId,
            executionId: failed.executionId,
            triggerType: failed.triggerType,
            errorCode,
            occurredAt: args.now,
          }),
        ),
        Effect.as<StepOutcome>({ _tag: "Return", execution: failed }),
      );
    };

    const stepNode = (node: WorkflowNode) => {
      const cfg = node.config ?? {};
      return Match.value(node.type).pipe(
        Match.literalsExhaustive({
          trigger: () => {
            stepsExecuted += 1;
            return recordEvent({
              nodeId: node.id,
              nodeType: node.type,
              status: "succeeded",
              detail: args.execution.triggerType,
            }).pipe(Effect.as(nextStep));
          },
          end: () => {
            stepsExecuted += 1;
            return recordEvent({ nodeId: node.id, nodeType: node.type, status: "succeeded" }).pipe(
              Effect.as<StepOutcome>({ _tag: "Stop" }),
            );
          },
          set_variable: () => {
            const rawName = cfg["variable"];
            const name = Predicate.isString(rawName) ? rawName : "";
            const rawVal = cfg["value"];
            const resolved = Predicate.isString(rawVal)
              ? renderTemplate(rawVal, vars)
              : (rawVal ?? null);
            if (name.length > 0) {
              vars[name] = resolved;
            }
            stepsExecuted += 1;
            return recordEvent({
              nodeId: node.id,
              nodeType: node.type,
              status: "succeeded",
              detail: name,
            }).pipe(Effect.as(nextStep));
          },
          set_field: () => {
            const rawField = cfg["field"];
            const field = Predicate.isString(rawField) ? rawField : "";
            const rawVal = cfg["value"];
            let resolved: string | number | boolean | null = null;
            if (Predicate.isString(rawVal)) {
              resolved = renderTemplate(rawVal, vars);
            } else if (Predicate.isNumber(rawVal) || Predicate.isBoolean(rawVal)) {
              resolved = rawVal;
            }
            const persist =
              !args.execution.testMode && args.execution.contactId !== null && field.length > 0
                ? contacts.setField(
                    args.execution.workspaceId,
                    args.execution.contactId,
                    field,
                    resolved,
                  )
                : Effect.void;
            return persist.pipe(
              Effect.flatMap(() => {
                const contactBag: FactRecord = isFactRecord(vars["contact"]) ? vars["contact"] : {};
                const contactFields: FactRecord = isFactRecord(contactBag["fields"])
                  ? contactBag["fields"]
                  : {};
                vars["contact"] = {
                  ...contactBag,
                  fields: { ...contactFields, [field]: resolved },
                };
                stepsExecuted += 1;
                return recordEvent({
                  nodeId: node.id,
                  nodeType: node.type,
                  status: "succeeded",
                  detail: field,
                });
              }),
              Effect.as(nextStep),
            );
          },
          add_tag: () => {
            const rawTag = cfg["tag"];
            const tag = Predicate.isString(rawTag) ? rawTag : "";
            const persist =
              !args.execution.testMode && args.execution.contactId !== null && tag.length > 0
                ? contacts.addTag(args.execution.workspaceId, args.execution.contactId, tag)
                : Effect.void;
            return persist.pipe(
              Effect.flatMap(() => {
                const contactBag: FactRecord = isFactRecord(vars["contact"]) ? vars["contact"] : {};
                const existingTags = Array.isArray(contactBag["tags"])
                  ? contactBag["tags"].filter((entry): entry is string => typeof entry === "string")
                  : [];
                if (tag.length > 0 && !existingTags.includes(tag)) {
                  vars["contact"] = { ...contactBag, tags: [...existingTags, tag] };
                }
                stepsExecuted += 1;
                return recordEvent({
                  nodeId: node.id,
                  nodeType: node.type,
                  status: "succeeded",
                  detail: tag,
                });
              }),
              Effect.as(nextStep),
            );
          },
          remove_tag: () => {
            const rawTag = cfg["tag"];
            const tag = Predicate.isString(rawTag) ? rawTag : "";
            const persist =
              !args.execution.testMode && args.execution.contactId !== null && tag.length > 0
                ? contacts.removeTag(args.execution.workspaceId, args.execution.contactId, tag)
                : Effect.void;
            return persist.pipe(
              Effect.flatMap(() => {
                const contactBag: FactRecord = isFactRecord(vars["contact"]) ? vars["contact"] : {};
                const existingTags = Array.isArray(contactBag["tags"])
                  ? contactBag["tags"].filter((entry): entry is string => typeof entry === "string")
                  : [];
                vars["contact"] = { ...contactBag, tags: existingTags.filter((t) => t !== tag) };
                stepsExecuted += 1;
                return recordEvent({
                  nodeId: node.id,
                  nodeType: node.type,
                  status: "succeeded",
                  detail: tag,
                });
              }),
              Effect.as(nextStep),
            );
          },
          condition: () => {
            const rawFact = cfg["fact"];
            const fact = Predicate.isString(rawFact) ? rawFact : "lastMessage";
            const rawOperator = cfg["operator"];
            const operator = (
              Predicate.isString(rawOperator) ? rawOperator : "eq"
            ) as ConditionOperator;
            const value = cfg["value"];
            const passed = evaluateCondition(
              { fact, operator, ...(value === undefined ? {} : { value: value as never }) },
              vars,
            );
            const branch = passed ? "true" : "false";
            stepsExecuted += 1;
            return recordEvent({
              nodeId: node.id,
              nodeType: node.type,
              status: "succeeded",
              branch,
            }).pipe(Effect.as<StepOutcome>({ _tag: "Next", branch }));
          },
          a_b_split: () => {
            const rawPercentA = cfg["percentA"];
            const percentA = Predicate.isNumber(rawPercentA) ? rawPercentA : 50;
            const bucket = deterministicBucket(
              args.execution.workflowId,
              args.execution.contactId ?? args.execution.executionId,
            );
            const branch = bucket < percentA ? "a" : "b";
            stepsExecuted += 1;
            return recordEvent({
              nodeId: node.id,
              nodeType: node.type,
              status: "succeeded",
              branch,
              detail: `bucket=${bucket}`,
            }).pipe(Effect.as<StepOutcome>({ _tag: "Next", branch }));
          },
          delay: () => {
            const rawDuration = cfg["duration"];
            const duration = Predicate.isString(rawDuration) ? rawDuration : "5m";
            const ms = parseDurationMs(duration) ?? 300_000;
            stepsExecuted += 1;
            if (args.execution.testMode) {
              return recordEvent({
                nodeId: node.id,
                nodeType: node.type,
                status: "succeeded",
                detail: `simulated_delay:${duration}`,
              }).pipe(Effect.as(nextStep));
            }
            const resumeAt = DateTime.add(args.now, { milliseconds: ms });
            const waiting: WorkflowExecutionRow = {
              ...args.execution,
              status: "waiting",
              currentNodeId: node.id,
              waitingKind: "delay",
              waitingSaveAs: null,
              resumeAt,
              variables: vars,
              stepsExecuted,
            };
            return recordEvent({
              nodeId: node.id,
              nodeType: node.type,
              status: "waiting",
              detail: `delay:${duration}`,
            }).pipe(
              Effect.andThen(wfStore.putExecution(waiting)),
              Effect.as<StepOutcome>({ _tag: "Return", execution: waiting }),
            );
          },
          wait_for_reply: () => {
            const rawSaveAs = cfg["saveAs"];
            const saveAs = Predicate.isString(rawSaveAs) ? rawSaveAs : "lastMessage";
            const rawTimeout = cfg["timeout"];
            const timeoutStr = Predicate.isString(rawTimeout) ? rawTimeout : "24h";
            const timeoutMs = parseDurationMs(timeoutStr) ?? window24hMs;
            stepsExecuted += 1;
            if (args.execution.testMode) {
              const branch = "reply";
              return recordEvent({
                nodeId: node.id,
                nodeType: node.type,
                status: "succeeded",
                branch,
                detail: `simulated_wait:${saveAs}`,
              }).pipe(Effect.as<StepOutcome>({ _tag: "Next", branch }));
            }
            const resumeAt = DateTime.add(args.now, { milliseconds: timeoutMs });
            const waiting: WorkflowExecutionRow = {
              ...args.execution,
              status: "waiting",
              currentNodeId: node.id,
              waitingKind: "wait_for_reply",
              waitingSaveAs: saveAs,
              resumeAt,
              variables: vars,
              stepsExecuted,
            };
            return recordEvent({
              nodeId: node.id,
              nodeType: node.type,
              status: "waiting",
              detail: `wait_for_reply:${saveAs}`,
            }).pipe(
              Effect.andThen(wfStore.putExecution(waiting)),
              Effect.as<StepOutcome>({ _tag: "Return", execution: waiting }),
            );
          },
          send_message: () => {
            const tag = cfg["tag"];
            if (Predicate.isString(tag) && tag.toUpperCase() === "HUMAN_AGENT") {
              return failNode(node, "human_agent_forbidden");
            }
            const textVal = cfg["text"];
            const rawText = Predicate.isString(textVal) ? textVal : "";
            const rendered = renderTemplate(rawText, vars);
            const hasTemplate = cfg["template"] !== undefined && cfg["template"] !== null;
            const sendAndRecord = () => {
              if (args.execution.testMode) {
                stepsExecuted += 1;
                return recordEvent({
                  nodeId: node.id,
                  nodeType: node.type,
                  status: "succeeded",
                  detail: "simulated_send",
                }).pipe(Effect.as(nextStep));
              }
              const socialAccountId = asString(
                resolvePath(vars, "contact.socialAccountId") ??
                  resolvePath(vars, "message.socialAccountId"),
                "default",
              );
              const conversationId = asString(
                resolvePath(vars, "contact.conversationId") ??
                  resolvePath(vars, "message.conversationId") ??
                  args.execution.contactId,
                "default",
              );
              return actions
                .sendMessage({
                  workspaceId: args.execution.workspaceId,
                  automationId: args.execution.workflowId,
                  runId: `${args.execution.executionId}:${node.id}`,
                  socialAccountId,
                  conversationId,
                  text: rendered,
                  automated: true,
                  humanAgent: false,
                  ...(hasTemplate ? { template: cfg["template"] as never } : {}),
                  ...(Array.isArray(cfg["buttons"]) ? { buttons: cfg["buttons"] as never } : {}),
                  ...(Array.isArray(cfg["quickReplies"])
                    ? { quickReplies: cfg["quickReplies"] as never }
                    : {}),
                  ...(Array.isArray(cfg["cards"]) ? { cards: cfg["cards"] as never } : {}),
                })
                .pipe(
                  Effect.map((ok) => ({ ok: true as const, messageId: ok.messageId })),
                  Effect.catchTag("ActionFailed", (err) =>
                    Effect.succeed({ ok: false as const, code: err.code }),
                  ),
                  Effect.flatMap((sent) => {
                    if (!sent.ok) {
                      return failNode(node, sent.code);
                    }
                    return runStore
                      .markAutomatedOutput({
                        workspaceId: args.execution.workspaceId,
                        outputId: sent.messageId,
                        at: args.now,
                      })
                      .pipe(
                        Effect.flatMap(() => {
                          stepsExecuted += 1;
                          return recordEvent({
                            nodeId: node.id,
                            nodeType: node.type,
                            status: "succeeded",
                            detail: "sent",
                          });
                        }),
                        Effect.as(nextStep),
                      );
                  }),
                );
            };
            // 24h window guard unless WhatsApp template or test mode
            if (!args.execution.testMode && !hasTemplate && args.execution.contactId !== null) {
              return contacts.getContact(args.execution.workspaceId, args.execution.contactId).pipe(
                Effect.flatMap((contact) => {
                  if (contact?.lastInboundAt != null) {
                    const lastMs = DateTime.toEpochMillis(
                      DateTime.makeUnsafe(contact.lastInboundAt),
                    );
                    if (DateTime.toEpochMillis(args.now) - lastMs > window24hMs) {
                      return recordEvent({
                        nodeId: node.id,
                        nodeType: node.type,
                        status: "skipped",
                        detail: "outside_24h_window",
                      }).pipe(
                        Effect.map(() => {
                          stepsExecuted += 1;
                          return nextStep;
                        }),
                      );
                    }
                  }
                  return sendAndRecord();
                }),
              );
            }
            return sendAndRecord();
          },
          reply_to_comment: () => {
            const rawText = cfg["text"];
            const text = renderTemplate(Predicate.isString(rawText) ? rawText : "", vars);
            if (args.execution.testMode) {
              stepsExecuted += 1;
              return recordEvent({
                nodeId: node.id,
                nodeType: node.type,
                status: "succeeded",
              }).pipe(Effect.as(nextStep));
            }
            const commentId = asString(resolvePath(vars, "comment.id"), "");
            const threadId = asString(resolvePath(vars, "comment.threadId"), "");
            return actions
              .replyToComment({
                workspaceId: args.execution.workspaceId,
                automationId: args.execution.workflowId,
                runId: `${args.execution.executionId}:${node.id}`,
                commentId,
                threadId,
                text,
                automated: true,
              })
              .pipe(
                Effect.map((ok) => ({ ok: true as const, replyId: ok.replyId })),
                Effect.catchTag("ActionFailed", (err) =>
                  Effect.succeed({ ok: false as const, code: err.code }),
                ),
                Effect.flatMap((res) => {
                  if (!res.ok) {
                    return failNode(node, res.code);
                  }
                  return runStore
                    .markAutomatedOutput({
                      workspaceId: args.execution.workspaceId,
                      outputId: res.replyId,
                      at: args.now,
                    })
                    .pipe(
                      Effect.flatMap(() => {
                        stepsExecuted += 1;
                        return recordEvent({
                          nodeId: node.id,
                          nodeType: node.type,
                          status: "succeeded",
                        });
                      }),
                      Effect.as(nextStep),
                    );
                }),
              );
          },
          enroll_sequence: () => {
            const rawSequenceId = cfg["sequenceId"];
            const sequenceId = Predicate.isString(rawSequenceId) ? rawSequenceId : "";
            const enroll =
              !args.execution.testMode && args.execution.contactId !== null && sequenceId.length > 0
                ? enrollContactFromAutomation({
                    workspaceId: args.execution.workspaceId,
                    sequenceId: SequenceId.make(sequenceId),
                    contactId: args.execution.contactId,
                    now: args.now,
                  }).pipe(Effect.asVoid)
                : Effect.void;
            return enroll.pipe(
              Effect.flatMap(() => {
                stepsExecuted += 1;
                return recordEvent({
                  nodeId: node.id,
                  nodeType: node.type,
                  status: "succeeded",
                  detail: sequenceId,
                });
              }),
              Effect.as(nextStep),
            );
          },
          webhook: () => {
            const rawUrl = cfg["url"];
            const url = Predicate.isString(rawUrl) ? rawUrl : "";
            const method = cfg["method"] === "PUT" ? ("PUT" as const) : ("POST" as const);
            if (!args.execution.testMode && url.startsWith("https://")) {
              return actions
                .callWebhook({
                  workspaceId: args.execution.workspaceId,
                  automationId: args.execution.workflowId,
                  runId: `${args.execution.executionId}:${node.id}`,
                  url,
                  method,
                  ...(isFactRecord(cfg["body"]) ? { body: cfg["body"] } : {}),
                })
                .pipe(
                  Effect.map(() => ({ ok: true as const })),
                  Effect.catchTag("ActionFailed", (err) =>
                    Effect.succeed({ ok: false as const, code: err.code }),
                  ),
                  Effect.flatMap((res) => {
                    if (!res.ok) {
                      return failNode(node, res.code);
                    }
                    stepsExecuted += 1;
                    return recordEvent({
                      nodeId: node.id,
                      nodeType: node.type,
                      status: "succeeded",
                    }).pipe(Effect.as(nextStep));
                  }),
                );
            }
            stepsExecuted += 1;
            return recordEvent({ nodeId: node.id, nodeType: node.type, status: "succeeded" }).pipe(
              Effect.as(nextStep),
            );
          },
          ai: () => {
            const rawProvider = cfg["provider"];
            const provider = Predicate.isString(rawProvider) ? rawProvider : "openai";
            const rawModel = cfg["model"];
            const model = Predicate.isString(rawModel) ? rawModel : "gpt-4o-mini";
            const rawPrompt = cfg["prompt"];
            const prompt = renderTemplate(Predicate.isString(rawPrompt) ? rawPrompt : "", vars);
            const rawSaveAs = cfg["saveAs"];
            const saveAs = Predicate.isString(rawSaveAs) ? rawSaveAs : "aiOutput";
            const systemPrompt = cfg["systemPrompt"];
            const getOutput = args.execution.testMode
              ? Effect.succeed(`simulated_ai:${prompt.slice(0, 64)}`)
              : actions
                  .runAiStep({
                    workspaceId: args.execution.workspaceId,
                    provider,
                    model,
                    prompt,
                    ...(Predicate.isString(systemPrompt) ? { systemPrompt } : {}),
                  })
                  .pipe(
                    Effect.map((r) => r.output),
                    Effect.catchTag("ActionFailed", () => Effect.succeed("")),
                  );
            return getOutput.pipe(
              Effect.flatMap((output) => {
                vars[saveAs] = output;
                stepsExecuted += 1;
                return recordEvent({
                  nodeId: node.id,
                  nodeType: node.type,
                  status: "succeeded",
                  detail: saveAs,
                });
              }),
              Effect.as(nextStep),
            );
          },
          handoff: () => {
            const doHandoff = args.execution.testMode
              ? Effect.void
              : (() => {
                  const conversationId = asString(
                    resolvePath(vars, "contact.conversationId") ??
                      resolvePath(vars, "message.conversationId") ??
                      args.execution.contactId,
                    "default",
                  );
                  const assigneeId = cfg["assigneeId"];
                  const note = cfg["note"];
                  return actions
                    .handoffConversation({
                      workspaceId: args.execution.workspaceId,
                      conversationId,
                      ...(Predicate.isString(assigneeId) ? { assigneeId } : {}),
                      ...(Predicate.isString(note) ? { note: renderTemplate(note, vars) } : {}),
                    })
                    .pipe(Effect.ignore);
                })();
            return doHandoff.pipe(
              Effect.flatMap(() => {
                stepsExecuted += 1;
                return recordEvent({ nodeId: node.id, nodeType: node.type, status: "succeeded" });
              }),
              Effect.as(nextStep),
            );
          },
        }),
      );
    };

    while (currentId !== null && transitions < maxNodeTransitions) {
      transitions += 1;
      const node = nodesById.get(currentId);
      if (node === undefined) break;
      const outcome = yield* stepNode(node);
      if (outcome._tag === "Return") {
        return outcome.execution;
      }
      if (outcome._tag === "Stop") {
        currentId = null;
        continue;
      }

      const nextEdge = nextEdgeOf(edges, node.id, outcome.branch);
      currentId = nextEdge?.target ?? null;
    }

    const completed: WorkflowExecutionRow = {
      ...args.execution,
      status: "completed",
      currentNodeId: null,
      waitingKind: null,
      waitingSaveAs: null,
      resumeAt: null,
      variables: vars,
      stepsExecuted,
      errorCode: null,
      finishedAt: args.now,
    };
    yield* wfStore.putExecution(completed);
    if (!completed.testMode) {
      yield* announcements.announce({
        _tag: "WorkflowRunCompleted",
        eventId: `wf-done:${completed.executionId}`,
        workspaceId: completed.workspaceId,
        workflowId: completed.workflowId,
        executionId: completed.executionId,
        triggerType: completed.triggerType,
        stepsExecuted,
        occurredAt: args.now,
      });
    }

    return completed;
  });

/** Execute a specific workflow directly (manual test run `POST /executions` or API trigger `POST /trigger`). */
export const executeWorkflowDirectly = <
  V extends Readonly<Record<string, unknown>> = FactRecord,
>(args: {
  readonly workflow: WorkflowRow;
  readonly executionId: ExecutionId;
  readonly contactId: string | null;
  readonly testMode: boolean;
  readonly now: DateTime.Utc;
  readonly variables?: V;
}) =>
  Effect.gen(function* () {
    const wfStore = yield* WorkflowStore;
    const contacts = yield* Contacts;
    const metering = yield* Metering;
    const internal = yield* InternalApi.Client;
    const announcements = yield* Announcements;

    if (!args.testMode) {
      const controls =
        (yield* internal.InternalControls.get(args.workflow.workspaceId, { atLeast: [] }).pipe(
          Effect.orDie,
        )) ?? initialControls;
      if (controls.paused || controls.allowancePaused) {
        const skipped: WorkflowExecutionRow = {
          executionId: args.executionId,
          workspaceId: args.workflow.workspaceId,
          workflowId: args.workflow.workflowId,
          workflowVersion: args.workflow.version,
          triggerType: args.workflow.triggerType,
          contactId: args.contactId,
          status: "skipped",
          testMode: false,
          currentNodeId: null,
          waitingKind: null,
          waitingSaveAs: null,
          resumeAt: null,
          variables: args.variables ?? {},
          stepsExecuted: 0,
          errorCode: controls.paused ? "workspace_paused" : "allowance_paused",
          startedAt: args.now,
          finishedAt: args.now,
        };
        yield* wfStore.putExecution(skipped);
        return skipped;
      }

      const claim = yield* metering.claimRun({
        workspaceId: args.workflow.workspaceId,
        runId: RunId.make(`wf:${args.executionId}`),
        at: args.now,
      });
      if (claim._tag === "Paused") {
        yield* internal
          .SetAllowancePause(
            { workspaceId: args.workflow.workspaceId, paused: true, reason: claim.reason },
            {
              commandId: `pause-allowance:${args.workflow.workspaceId}:${args.executionId}`,
              consistency: "strong",
            },
          )
          .pipe(Effect.orDie);
        const skipped: WorkflowExecutionRow = {
          executionId: args.executionId,
          workspaceId: args.workflow.workspaceId,
          workflowId: args.workflow.workflowId,
          workflowVersion: args.workflow.version,
          triggerType: args.workflow.triggerType,
          contactId: args.contactId,
          status: "skipped",
          testMode: false,
          currentNodeId: null,
          waitingKind: null,
          waitingSaveAs: null,
          resumeAt: null,
          variables: args.variables ?? {},
          stepsExecuted: 0,
          errorCode: claim.reason,
          startedAt: args.now,
          finishedAt: args.now,
        };
        yield* wfStore.putExecution(skipped);
        return skipped;
      }
    }

    const triggerNode = args.workflow.spec.graph.nodes.find((n) => n.type === "trigger");
    const contactRecord =
      args.contactId !== null
        ? yield* contacts.getContact(args.workflow.workspaceId, args.contactId)
        : null;

    const initialVars = {
      ...args.variables,
      contact: {
        id: args.contactId,
        tags: contactRecord?.tags ?? [],
        fields: contactRecord?.fields ?? {},
        socialAccountId: contactRecord?.socialAccountId ?? null,
        conversationId: contactRecord?.conversationId ?? null,
        platform: contactRecord?.platform ?? null,
      },
    };

    const execution: WorkflowExecutionRow = {
      executionId: args.executionId,
      workspaceId: args.workflow.workspaceId,
      workflowId: args.workflow.workflowId,
      workflowVersion: args.workflow.version,
      triggerType: args.workflow.triggerType,
      contactId: args.contactId,
      status: "running",
      testMode: args.testMode,
      currentNodeId: triggerNode?.id ?? null,
      waitingKind: null,
      waitingSaveAs: null,
      resumeAt: null,
      variables: initialVars,
      stepsExecuted: 0,
      errorCode: null,
      startedAt: args.now,
      finishedAt: null,
    };
    yield* wfStore.putExecution(execution);

    if (!args.testMode) {
      yield* announcements.announce({
        _tag: "WorkflowRunStarted",
        eventId: `wf-start:${execution.executionId}`,
        workspaceId: execution.workspaceId,
        workflowId: execution.workflowId,
        executionId: execution.executionId,
        triggerType: execution.triggerType,
        occurredAt: args.now,
      });
    }

    if (triggerNode === undefined) {
      return execution;
    }

    return yield* runFromNode({
      spec: args.workflow.spec,
      execution,
      startNodeId: triggerNode.id,
      now: args.now,
    });
  });

/**
 * Resume any `wait_for_reply` workflow executions waiting on an inbound message from `(workspaceId, contactId)`.
 * Returns the resumed executions (so caller knows if the reply was consumed).
 */
export const resumeWaitingWorkflowsForReply = (args: {
  readonly workspaceId: WorkspaceId;
  readonly contactId: string;
  readonly text: string;
  readonly now: DateTime.Utc;
}) =>
  Effect.gen(function* () {
    const wfStore = yield* WorkflowStore;
    const internal = yield* InternalApi.Client;
    const controls =
      (yield* internal.InternalControls.get(args.workspaceId, { atLeast: [] }).pipe(
        Effect.orDie,
      )) ?? initialControls;
    if (controls.paused || controls.allowancePaused) {
      return [] as ReadonlyArray<WorkflowExecutionRow>;
    }

    const waiting = yield* wfStore.listWaitingForReply(args.workspaceId, args.contactId);
    const resumed: Array<WorkflowExecutionRow> = [];

    for (const exec of waiting) {
      if (exec.currentNodeId === null) continue;
      const wf = yield* wfStore.getWorkflow(exec.workflowId);
      if (wf === null) continue;
      const claimed = yield* wfStore.claimWaitingExecution(exec.executionId, "wait_for_reply", {
        currentNodeId: exec.currentNodeId,
        stepsExecuted: exec.stepsExecuted,
      });
      if (claimed === null) continue;
      const saveAs = exec.waitingSaveAs ?? "lastMessage";
      const updatedVars = {
        ...claimed.variables,
        lastMessage: args.text,
        [saveAs]: args.text,
      };
      const result = yield* runFromNode({
        spec: wf.spec,
        execution: {
          ...claimed,
          variables: updatedVars,
        },
        startNodeId: exec.currentNodeId,
        startBranch: "reply",
        advanceFromStartNode: true,
        now: args.now,
      });
      resumed.push(result);
    }

    return resumed;
  });

/**
 * Dispatch an inbound trigger event against all matching active workflows in the workspace.
 * Enforces:
 * - Loop prevention (`automated: true` dropped)
 * - Comment-to-DM priority check when `triggerType === "comment"`
 * - Referral 60-second deduplication
 * - Per-contact `cooldownHours`
 * - `wait_for_reply` resume on `inbound_message`
 */
export const dispatchWorkflowTrigger = (event: WorkflowTriggerEvent) =>
  Effect.gen(function* () {
    if (event.automated === true) return [] as ReadonlyArray<WorkflowExecutionRow>;

    const wfStore = yield* WorkflowStore;
    const runStore = yield* RunStore;
    const triggers = yield* Triggers;

    // 1. If this is an inbound message from a contact currently inside `wait_for_reply`, resume those executions first!
    if (event.triggerType === "inbound_message" && event.contactId !== null) {
      const resumed = yield* resumeWaitingWorkflowsForReply({
        workspaceId: event.workspaceId,
        contactId: event.contactId,
        text: event.text ?? "",
        now: event.occurredAt,
      });
      if (resumed.length > 0) {
        return resumed;
      }
    }

    // 2. Comment-to-DM priority: when both comment-to-DM and a comment workflow match, comment-to-DM wins!
    if (event.triggerType === "comment") {
      const socialAccountId = event.socialAccountId ?? "";
      const text = event.text ?? "";
      const postIdRaw = event.comment?.["postId"];
      const priority = yield* triggers.hasCommentAutomationPriority({
        workspaceId: event.workspaceId,
        socialAccountId,
        postId: Predicate.isString(postIdRaw) ? postIdRaw : null,
        text,
      });
      if (priority) return [] as ReadonlyArray<WorkflowExecutionRow>;
    }

    const active = yield* wfStore.listActiveByTrigger(event.workspaceId, event.triggerType);
    const executed: Array<WorkflowExecutionRow> = [];

    for (const wf of active) {
      if (!matchesWorkflowTrigger(wf.spec.graph.trigger, event)) continue;

      // Referral 60s deduplication
      if (event.triggerType === "referral" && event.contactId !== null) {
        const referralKey = asString(event.referral?.["ref"], "default");
        const lastRef = yield* wfStore.lastReferralAt({
          workflowId: wf.workflowId,
          contactId: event.contactId,
          referralKey,
        });
        if (
          lastRef !== null &&
          DateTime.toEpochMillis(event.occurredAt) - DateTime.toEpochMillis(lastRef) <
            referralDedupeMs
        ) {
          continue;
        }
        yield* wfStore.markReferral({
          workspaceId: event.workspaceId,
          workflowId: wf.workflowId,
          contactId: event.contactId,
          referralKey,
          at: event.occurredAt,
        });
      }

      // Per-contact cooldownHours
      const cooldownHours = wf.spec.graph.cooldownHours ?? 0;
      if (cooldownHours > 0 && event.contactId !== null) {
        const lastCd = yield* runStore.lastCooldownAt({
          automationId: AutomationId.make(wf.workflowId),
          subjectKey: `contact:${event.contactId}`,
        });
        if (
          lastCd !== null &&
          DateTime.toEpochMillis(event.occurredAt) - DateTime.toEpochMillis(lastCd) <
            cooldownHours * 3_600_000
        ) {
          continue;
        }
      }

      const executionId = ExecutionId.make(`exec:${wf.workflowId}:${event.eventId}`);
      const existing = yield* wfStore.getExecution(executionId);
      if (existing !== null) continue; // Deterministic event dedupe!

      const res = yield* executeWorkflowDirectly({
        workflow: wf,
        executionId,
        contactId: event.contactId,
        testMode: false,
        now: event.occurredAt,
        variables: {
          ...event.variables,
          lastMessage: event.text ?? "",
          ...(event.comment !== undefined ? { comment: event.comment } : {}),
          ...(event.postback !== undefined ? { postback: event.postback } : {}),
          ...(event.referral !== undefined ? { referral: event.referral } : {}),
          message: {
            socialAccountId: event.socialAccountId ?? null,
            conversationId: event.conversationId ?? null,
            platform: event.platform ?? null,
          },
        },
      });

      if (cooldownHours > 0 && event.contactId !== null && res.status !== "skipped") {
        yield* runStore.markCooldown({
          workspaceId: event.workspaceId,
          automationId: AutomationId.make(wf.workflowId),
          subjectKey: `contact:${event.contactId}`,
          at: event.occurredAt,
        });
      }
      executed.push(res);
    }

    return executed;
  });

/** Poll and resume due `delay` and timed-out `wait_for_reply` workflow executions on `AutomationsTick`. */
export const runDueWorkflowExecutions = (now: DateTime.Utc, limit = 100) =>
  Effect.gen(function* () {
    const wfStore = yield* WorkflowStore;
    const internal = yield* InternalApi.Client;
    const due = yield* wfStore.listDueExecutions(now, limit);
    const resumed: Array<WorkflowExecutionRow> = [];

    for (const exec of due) {
      if (exec.currentNodeId === null || exec.waitingKind === null) continue;
      if (!exec.testMode) {
        const controls =
          (yield* internal.InternalControls.get(exec.workspaceId, { atLeast: [] }).pipe(
            Effect.orDie,
          )) ?? initialControls;
        if (controls.paused || controls.allowancePaused) continue;
      }
      const wf = yield* wfStore.getWorkflow(exec.workflowId);
      if (wf === null) continue;
      const claimed = yield* wfStore.claimWaitingExecution(exec.executionId, exec.waitingKind, {
        currentNodeId: exec.currentNodeId,
        stepsExecuted: exec.stepsExecuted,
      });
      if (claimed === null) continue;
      const branch = exec.waitingKind === "wait_for_reply" ? "timeout" : undefined;
      const result = yield* runFromNode({
        spec: wf.spec,
        execution: claimed,
        startNodeId: exec.currentNodeId,
        advanceFromStartNode: true,
        ...(branch === undefined ? {} : { startBranch: branch }),
        now,
      });
      resumed.push(result);
    }

    return resumed;
  });
