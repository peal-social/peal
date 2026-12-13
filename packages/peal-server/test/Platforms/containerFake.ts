import * as Predicate from "effect/Predicate";
import { textOf } from "./fakeText.ts";
import { type MetaParams, now } from "./metaFake.ts";

// Meta's container publishing, as Instagram's and Threads' APIs document
// it: a container per post (and per carousel item), `IN_PROGRESS` for
// `processingReads` status reads, then `FINISHED`; published once at most
// (`PUBLISHED`), a second publish refused; the account's media listed
// newest first; comments and replies under them. Synthetic data only.

export interface FakeMedia {
  readonly id: string;
  readonly containerId: string;
  readonly caption: string;
  readonly kind: string;
  readonly timestamp: string;
  readonly replyTo: string | null;
}

export interface FakeContainer {
  reads: number;
  status: string;
  readonly params: MetaParams;
  mediaId: string | null;
}

export interface FakeComment {
  readonly id: string;
  readonly on: string;
  readonly parent: string | null;
  readonly fromId: string;
  readonly username: string;
  readonly text: string;
  readonly timestamp: string;
  hidden: boolean;
}

export const containerStore = (options: { readonly processingReads?: number }) => {
  let counter = 0;
  const containers = new Map<string, FakeContainer>();
  const media: Array<FakeMedia> = [];
  const comments: Array<FakeComment> = [];
  return {
    containers,
    media,
    comments,
    make: (params: MetaParams) => {
      counter += 1;
      const id = `1788${String(counter).padStart(12, "0")}`;
      containers.set(id, { reads: 0, status: "IN_PROGRESS", params, mediaId: null });
      return id;
    },
    status: (id: string) => {
      const found = containers.get(id);
      if (found === undefined) return undefined;
      found.reads += 1;
      if (found.status === "IN_PROGRESS" && found.reads > (options.processingReads ?? 0))
        found.status = "FINISHED";
      return found.status;
    },
    publish: (id: string, caption: (params: MetaParams) => string) => {
      const found = containers.get(id);
      if (found === undefined || found.status !== "FINISHED") return undefined;
      found.status = "PUBLISHED";
      counter += 1;
      const mediaId = `1790${String(counter).padStart(12, "0")}`;
      found.mediaId = mediaId;
      const replyTo = found.params["reply_to_id"];
      media.unshift({
        id: mediaId,
        containerId: id,
        caption: caption(found.params),
        kind: textOf(found.params["media_type"], "IMAGE"),
        timestamp: now(),
        replyTo: Predicate.isString(replyTo) ? replyTo : null,
      });
      return mediaId;
    },
  };
};
