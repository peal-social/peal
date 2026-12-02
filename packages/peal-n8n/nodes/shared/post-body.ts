import type { IDataObject } from "n8n-workflow";

import { booleanIn, numberIn, rowsIn, textIn } from "./parse";
import { isTimeZone, readMoment } from "./time";

// The Create and Schedule operations' fields, turned into the bodies of
// `POST /api/v1/posts` and `POST /api/v1/posts/{postId}/schedule`. Plain data
// in, plain data out, so tests check it without n8n.

export type When = "at" | "draft" | "now" | "queue";

export interface MediaAttachment {
  readonly altText: string;
  readonly mediaId: string;
}

export interface TextOverride {
  readonly socialAccountId: string;
  readonly text: string;
}

export interface FollowUp {
  readonly delaySeconds: number;
  readonly text: string;
}

/** When a post goes out, as Peal's `schedule` says it. */
export type Schedule =
  | { at: string; timeZone: string; type: "at" }
  | { date: string; time: string; timeZone: string; type: "wallClock" }
  | { queueId: string; type: "nextSlot" }
  | { timeZone: string; type: "now" };

/** One part of a post: the first is the post, the others follow it. */
export interface PostPart {
  altTexts?: { mediaId: string; text: string }[];
  delaySeconds?: number;
  media?: string[];
  overrides?: { socialAccountId: string; text: string }[];
  text: string;
}

export interface PostBody {
  allowDuplicate?: boolean;
  content: { parts: PostPart[] };
  schedule?: Schedule;
  targets: { socialAccountId: string }[];
}

/** What the Additional Fields collection holds, read from n8n's values. */
export interface AdditionalFields {
  readonly allowDuplicate: boolean | undefined;
  readonly followUps: readonly FollowUp[];
  readonly media: readonly MediaAttachment[];
  readonly overrides: readonly TextOverride[];
}

/** The fields that say when a post goes out. */
export interface TimingFields {
  readonly queueId: string;
  readonly scheduledAt: string;
  readonly timeZone: string;
  readonly when: When;
}

export interface PostFields extends TimingFields {
  readonly additional: AdditionalFields;
  readonly socialAccountIds: readonly string[];
  readonly text: string;
}

export type BodyResult<Body> =
  | { readonly body: Body; readonly ok: true }
  | { readonly message: string; readonly ok: false };

/** Splits a comma-separated field into its trimmed, non-empty values. */
export const listOf = (value: string | undefined): string[] =>
  (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

const longestDelay = 86_400;

const delayOf = (seconds: number | undefined): number =>
  Math.max(0, Math.min(longestDelay, Math.trunc(seconds ?? 0)));

/** Reads the Additional Fields collection of the Create operation. */
export const additionalFieldsOf = (fields: IDataObject): AdditionalFields => ({
  allowDuplicate: booleanIn(fields, "allowDuplicate"),
  followUps: rowsIn(fields.followUps, "followUp").flatMap((row) => {
    const text = textIn(row, "text") ?? "";

    return text.length === 0
      ? []
      : [{ delaySeconds: delayOf(numberIn(row, "delaySeconds")), text }];
  }),
  media: rowsIn(fields.media, "item").flatMap((row) => {
    const mediaId = (textIn(row, "mediaId") ?? "").trim();

    return mediaId.length === 0
      ? []
      : [{ altText: textIn(row, "altText") ?? "", mediaId }];
  }),
  overrides: rowsIn(fields.textPerSocialAccount, "override").flatMap((row) => {
    const socialAccountId = textIn(row, "socialAccountId") ?? "";
    const text = textIn(row, "text") ?? "";

    return socialAccountId.length === 0 || text.length === 0
      ? []
      : [{ socialAccountId, text }];
  }),
});

/** The time zone a post is scheduled in: the field's, else the workflow's. */
export const timeZoneOf = (field: string, workflowTimeZone: string): string => {
  const chosen = field.trim();

  return chosen.length > 0 ? chosen : workflowTimeZone;
};

const notTimeZone = (timeZone: string): string =>
  `"${timeZone}" is not a time zone, such as Europe/Paris`;

const notDateTime = (value: string): string =>
  `"${value}" is not a date and time, such as 2026-12-01T09:30`;

/** The schedule the timing fields describe; a draft has none. */
export const scheduleOf = (
  fields: TimingFields
): BodyResult<Schedule | undefined> => {
  if (fields.when === "draft") {
    return { body: undefined, ok: true };
  }

  if (fields.when === "queue") {
    const queueId = fields.queueId.trim();

    return queueId.length > 0
      ? { body: { queueId, type: "nextSlot" }, ok: true }
      : {
          message: "Choose the queue whose next free time the post takes",
          ok: false,
        };
  }

  if (!isTimeZone(fields.timeZone)) {
    return { message: notTimeZone(fields.timeZone), ok: false };
  }

  if (fields.when === "now") {
    return { body: { timeZone: fields.timeZone, type: "now" }, ok: true };
  }

  const moment = readMoment(fields.scheduledAt);

  if (moment === undefined) {
    return { message: notDateTime(fields.scheduledAt), ok: false };
  }

  return moment.type === "instant"
    ? {
        body: { at: moment.at, timeZone: fields.timeZone, type: "at" },
        ok: true,
      }
    : {
        body: {
          date: moment.date,
          time: moment.time,
          timeZone: fields.timeZone,
          type: "wallClock",
        },
        ok: true,
      };
};

/** The post's first part: its text, media, alt texts and texts per account. */
const firstPart = (text: string, additional: AdditionalFields): PostPart => {
  const part: PostPart = { text };
  const described = additional.media.filter((item) => item.altText.length > 0);

  if (described.length > 0) {
    part.altTexts = described.map((item) => ({
      mediaId: item.mediaId,
      text: item.altText,
    }));
  }

  if (additional.media.length > 0) {
    part.media = additional.media.map((item) => item.mediaId);
  }

  if (additional.overrides.length > 0) {
    part.overrides = additional.overrides.map((override) => ({
      ...override,
    }));
  }

  return part;
};

/** The request body for the post or draft the fields describe. */
export const postBody = (fields: PostFields): BodyResult<PostBody> => {
  if (fields.socialAccountIds.length === 0) {
    return {
      message: "Choose at least one social account to post to",
      ok: false,
    };
  }

  const schedule = scheduleOf(fields);

  if (!schedule.ok) {
    return schedule;
  }

  const { additional } = fields;

  const body: PostBody = {
    content: {
      parts: [
        firstPart(fields.text, additional),
        ...additional.followUps.map((followUp) => ({ ...followUp })),
      ],
    },
    targets: fields.socialAccountIds.map((socialAccountId) => ({
      socialAccountId,
    })),
  };

  // A draft has no schedule, and Peal checks duplicates only when a post goes out.
  if (schedule.body !== undefined) {
    body.schedule = schedule.body;

    if (additional.allowDuplicate !== undefined) {
      body.allowDuplicate = additional.allowDuplicate;
    }
  }

  return { body, ok: true };
};
