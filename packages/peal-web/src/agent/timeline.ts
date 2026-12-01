import { DateTime } from "effect";
import type { Approval, Change } from "peal-domain-agent/Approval/Change";
import type { DetailsState } from "peal-domain-agent/Conversation/Details.view";

import type { Transcript } from "#agent/transcript.ts";

// A conversation as its page shows it: the person's messages (the agent
// model's `Details`) and the agent's answers (its session's transcript),
// in the order they were written, and each change the agent asked for,
// with where it stands. The model answers at once and the agent writes
// later: the conversation works while its session says so, or while the
// person's last message has no answer after it.

/** A skill a message picked, as it was named then. */
export interface PickedSkill {
  readonly skillId: string;
  readonly name: string;
}

/** One message of the conversation, the person's or the agent's. */
export type Entry =
  | {
      readonly _tag: "person";
      readonly key: string;
      readonly text: string;
      readonly skills: readonly PickedSkill[];
      readonly files: number;
      readonly at: DateTime.Utc;
    }
  | {
      readonly _tag: "agent";
      readonly key: string;
      readonly text: string;
      readonly at: DateTime.Utc;
    };

/**
 * Where a change stands for the person:
 *
 * - `preparing`: asked for, not shown yet (the server reads it first);
 * - `waiting`: shown, for the person to approve or decline until `until`;
 * - `expired`: past its time, or expired by a later message;
 * - `approved`: approved, not made yet;
 * - `applied`, `changed` (what it acts on changed since), `refused` (the
 *   model it reached refused it, `reason` its words);
 * - `declined`, `withdrawn`.
 */
export type ApprovalState =
  | "applied"
  | "approved"
  | "changed"
  | "declined"
  | "expired"
  | "preparing"
  | "refused"
  | "waiting"
  | "withdrawn";

/** One change the agent asked for, as the person sees it. */
export interface ApprovalEntry {
  readonly approvalId: string;
  readonly change: Change;
  readonly summary: string | null;
  readonly digest: string | null;
  readonly until: DateTime.Utc | null;
  readonly state: ApprovalState;
  /** The refusing model's reason, for `refused`. */
  readonly reason: string | null;
}

/** The conversation, its messages in order, and its changes. */
export interface Timeline {
  readonly entries: readonly Entry[];
  readonly approvals: readonly ApprovalEntry[];
  /** Whether the agent is still answering. */
  readonly working: boolean;
}

// Where a change stands, by its status, for those whose status says it.
const plainStates = {
  approved: "approved",
  expired: "expired",
  rejected: "declined",
  requested: "preparing",
  withdrawn: "withdrawn",
} as const;

/** Where a change stands now. */
export const approvalStateOf = (
  approval: Approval,
  now: DateTime.Utc
): ApprovalState => {
  const { outcome, status, until } = approval;

  if (status === "asked") {
    return until !== null &&
      DateTime.toEpochMillis(until) <= DateTime.toEpochMillis(now)
      ? "expired"
      : "waiting";
  }

  if (status !== "settled") {
    return plainStates[status];
  }

  if (outcome?._tag === "Changed") {
    return "changed";
  }

  return outcome?._tag === "Refused" ? "refused" : "applied";
};

// The changes that wait first, then the rest as they were asked.
const order: Readonly<Record<ApprovalState, number>> = {
  applied: 2,
  approved: 1,
  changed: 2,
  declined: 2,
  expired: 2,
  preparing: 1,
  refused: 2,
  waiting: 0,
  withdrawn: 2,
};

/** One of the agent's answers, after how many of the person's messages. */
interface Answer {
  readonly seq: number;
  readonly text: string;
  readonly after: number;
}

/** The agent's answers in the session's order, each after the person's messages that came before it. */
export const answersOf = (transcript: Transcript): readonly Answer[] => {
  let after = 0;
  const answers: Answer[] = [];

  for (const message of transcript.messages.toSorted((a, b) => a.seq - b.seq)) {
    if (message.role === "person") {
      after += 1;
    } else {
      answers.push({ after, seq: message.seq, text: message.text });
    }
  }

  return answers;
};

/** The conversation as its page shows it. */
export const timelineOf = (
  details: DetailsState | null,
  transcript: Transcript,
  now: DateTime.Utc
): Timeline => {
  const person: Entry[] = (details?.messages ?? []).map((message) => ({
    _tag: "person",
    at: message.at,
    files: message.files.length,
    key: message.messageId,
    skills: message.skills,
    text: message.text,
  }));

  // Each answer follows the person's message it came after: the session
  // marks each message it received, and keeps no time.
  const answers = answersOf(transcript);

  const agentAt = (index: number) => person[index - 1]?.at ?? now;

  const entries: Entry[] = [];

  for (let index = 0; index <= person.length; index += 1) {
    if (index > 0) {
      const message = person[index - 1];

      if (message !== undefined) {
        entries.push(message);
      }
    }

    for (const answer of answers) {
      if (
        answer.after === index ||
        (index === person.length && answer.after > person.length)
      ) {
        entries.push({
          _tag: "agent",
          at: agentAt(Math.min(answer.after, person.length)),
          key: `agent:${answer.seq}`,
          text: answer.text,
        });
      }
    }
  }

  const approvals = Object.entries(details?.approvals ?? {})
    .map(([approvalId, approval]): ApprovalEntry => ({
      approvalId,
      change: approval.change,
      digest: approval.digest,
      reason:
        approval.outcome?._tag === "Refused" ? approval.outcome.reason : null,
      state: approvalStateOf(approval, now),
      summary: approval.summary,
      until: approval.until,
    }))
    .toSorted((a, b) => order[a.state] - order[b.state]);

  const lastAnswer = answers.at(-1);

  const unanswered =
    person.length > 0 &&
    (lastAnswer === undefined || lastAnswer.after < person.length);

  return {
    approvals,
    entries,
    working: transcript.status === "working" || unanswered,
  };
};

/** What a transcript calls each side, in the reader's language. */
export interface TranscriptNames {
  readonly agent: string;
  readonly person: string;
  readonly title: string;
}

/**
 * The conversation as markdown, for **Copy as markdown**: its title, then
 * each message under who wrote it. The agent's text is markdown already;
 * the person's is copied as they wrote it.
 */
export const markdownOf = (
  entries: readonly Pick<Entry, "_tag" | "text">[],
  names: TranscriptNames
): string =>
  [
    `# ${names.title}`,
    ...entries.flatMap(({ _tag, text }) =>
      text.trim() === ""
        ? []
        : [
            `**${_tag === "person" ? names.person : names.agent}**\n\n${text.trim()}`,
          ]
    ),
  ].join("\n\n");
