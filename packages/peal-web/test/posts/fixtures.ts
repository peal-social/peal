import type { Written } from "peal-domain-publishing/Post/PostState";
import type { Target } from "peal-domain-publishing/Post/Target";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Post, PostTarget } from "#posts/shapes.ts";

// Posts and targets as the composer and a post's page read them, for the
// tests: every field at its plainest, the model's own beside them.

/** A target of the model's, pending on `channelId`. */
export const modelTarget = (id: string, channelId: string): Target => ({
  calls: [],
  dueAt: null,
  liveParts: [],
  round: 1,
  socialAccountId: SocialAccountId.make(channelId),
  status: { _tag: "Pending" },
  targetId: PostTargetId.make(id),
});

/** A post's target on `channelId`, pending unless `fields` say otherwise. */
export const targetFixture = (
  id: string,
  channelId: string,
  fields: Partial<PostTarget> = {},
): PostTarget => ({
  channelId,
  dropped: false,
  editedAt: null,
  failureReason: null,
  id,
  keptPrivate: false,
  options: null,
  parts: { count: 1, live: [] },
  partsLeftOut: false,
  permalink: null,
  publishedAt: null,
  removedAt: null,
  round: 1,
  status: "pending",
  target: modelTarget(id, channelId),
  thumbnailNotSet: false,
  unconfirmedReason: null,
  ...fields,
});

/** The model's draft behind a fixture: its own fields are not read. */
export const writtenFixture: Written = {
  _tag: "Created",
  approvedSubject: null,
  authorId: null,
  content: { parts: [{ delaySeconds: 0, media: [], text: "" }] },
  requests: 0,
  revision: 0,
  status: { _tag: "Draft" },
  targets: [],
  workspaceId: WorkspaceId.make("00000000-0000-4000-8000-000000000001"),
};

/** A draft, unless `fields` say otherwise. */
export const postFixture = (fields: Partial<Post> = {}): Post => ({
  authorId: null,
  content: { media: [], overrides: [], text: "A synthetic post." },
  id: "00000000-0000-7000-8000-000000000001",
  origin: { createdVia: null, scheduledBy: null, scheduledVia: null },
  outcome: null,
  shortenLinks: false,
  queueId: null,
  schedule: null,
  status: "draft",
  targets: [],
  written: writtenFixture,
  ...fields,
});
