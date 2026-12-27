import { afterAll, assert, beforeAll, describe, it } from "@effect/vitest";
import { maxReviewCommentLength, maxReviewerNameLength, maxWebhookUrlLength } from "@peal/domain";
import {
  maxAltTextLength,
  maxFollowUps,
  maxMediaPerPost,
  maxPostTextLength,
} from "@peal/shared/PostText";
import * as Effect from "effect/Effect";
import { Router } from "effect/ui";
import { Story } from "effect/ui/testing";
import {
  registerWebhookEndpointRpc,
  renameWorkspaceRpc,
  rotateWebhookEndpointRpc,
  savePostRpc,
} from "../src/api/DomainRpcClient.ts";
import { postLimitError } from "../src/api/InputLimits.ts";
import {
  resetRuntimeConfig,
  submitPublicReviewDecisionRemote,
} from "../src/api/PealBackendClient.ts";
import { App, AppMessage } from "../src/App.ts";
import { LoadBrowserSessionCommand, SavePostCommand } from "../src/app/AppCommands.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import type { SampleConnection } from "../src/state/WorkspaceData.ts";
import {
  makeEmptyWorkspaceRecord,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";

const connections: readonly SampleConnection[] = [
  {
    expiresInDays: 45,
    handle: "@northstar",
    health: "connected",
    id: "conn_li_1",
    name: "Northstar LinkedIn",
    platform: "linkedin",
    xAnalyticsOptIn: false,
  },
];

const draftInput = {
  connections,
  editingPostId: null,
  instagramFormat: "feed",
  mediaIds: [],
  mode: "draft",
  platforms: ["linkedin"],
  scheduledAt: null,
  text: "Short draft",
  threadFollowUp: "",
  tiktokMode: "directPost",
  timeZone: "UTC",
  workspaceId: "ws_live",
  xOverrideText: "",
  xThreadFollowUpOverride: null,
} satisfies Parameters<typeof savePostRpc>[0];

const mediaIds = (count: number): readonly string[] =>
  Array.from({ length: count }, (_, index) => `media_${String(index)}`);

const memoryStorage = () => {
  const backing = new Map<string, string>();

  return {
    clear: () => {
      backing.clear();
    },
    getItem: (key: string) => backing.get(key) ?? null,
    key: (index: number) => [...backing.keys()][index] ?? null,
    get length() {
      return backing.size;
    },
    removeItem: (key: string) => {
      backing.delete(key);
    },
    setItem: (key: string, value: string) => {
      backing.set(key, value);
    },
  };
};

const stubbed = ["window", "location", "localStorage", "sessionStorage", "fetch"] as const;
const originals = stubbed.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
let requests = 0;

beforeAll(() => {
  const location = {
    assign: () => undefined,
    href: "https://app.peal.example/northstar/publish",
    origin: "https://app.peal.example",
    pathname: "/northstar/publish",
    protocol: "https:",
    search: "",
  };
  const localStorage = memoryStorage();
  const sessionStorage = memoryStorage();
  const values = {
    fetch: () => {
      requests += 1;

      return Promise.resolve(new Response("", { status: 500 }));
    },
    localStorage,
    location,
    sessionStorage,
    window: { localStorage, location, sessionStorage },
  };
  for (const name of stubbed) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value: values[name],
      writable: true,
    });
  }
  resetRuntimeConfig();
});

afterAll(() => {
  stubbed.forEach((name, index) => {
    Object.defineProperty(
      globalThis,
      name,
      originals[index] ?? { configurable: true, value: undefined, writable: true },
    );
  });
  resetRuntimeConfig();
});

/** Expects an error to read, and no request sent. */
const expectRefused = async (
  action: () => Promise<{ readonly error?: string; readonly ok: boolean }>,
  error: string,
) => {
  const before = requests;
  const result = await action();

  assert.isFalse(result.ok);
  assert.strictEqual(result.error, error);
  assert.strictEqual(requests, before);
};

describe("saving input that is over a server limit", () => {
  it("says which limit a draft is over", async () => {
    await expectRefused(
      () => savePostRpc({ ...draftInput, text: "a".repeat(maxPostTextLength + 1) }),
      "The post text is too long: 65,537 characters. The limit is 65,536.",
    );
    await expectRefused(
      () => savePostRpc({ ...draftInput, mediaIds: mediaIds(maxMediaPerPost + 1) }),
      "The post has too many files: 36 files. The limit is 35.",
    );
    await expectRefused(
      () =>
        savePostRpc({
          ...draftInput,
          altTextByMediaId: { media_0: "a".repeat(maxAltTextLength + 1) },
          editingPostId: "post_1",
          mediaIds: mediaIds(1),
        }),
      "An alt text is too long: 5,001 characters. The limit is 5,000.",
    );
    await expectRefused(
      () =>
        savePostRpc({
          ...draftInput,
          preservedParts: {
            tail: Array.from({ length: maxFollowUps + 1 }, () => ({ mediaIds: [], text: "More" })),
          },
          threadFollowUp: "More",
        }),
      "The post has too many parts: 26 parts. The limit is 25.",
    );
    await expectRefused(
      () => savePostRpc({ ...draftInput, firstComment: "a".repeat(maxPostTextLength + 1) }),
      "The first comment is too long: 65,537 characters. The limit is 65,536.",
    );
  });

  it("checks the version of each network and the number of accounts", () => {
    const part = { mediaIds: [], text: "Short" };

    assert.isUndefined(postLimitError({ parts: [part], targets: [{ overrideParts: [part] }] }));
    assert.strictEqual(
      postLimitError({
        parts: [part],
        targets: [{}, { overrideParts: [{ ...part, text: "a".repeat(maxPostTextLength + 1) }] }],
      }),
      "The post text is too long: 65,537 characters. The limit is 65,536.",
    );
    assert.strictEqual(
      postLimitError({ parts: [part], targets: Array.from({ length: 101 }, () => ({})) }),
      "The post goes to too many accounts: 101 accounts. The limit is 100.",
    );
  });

  it("sends a draft that is exactly at the limits", async () => {
    const before = requests;
    const result = await savePostRpc({
      ...draftInput,
      mediaIds: mediaIds(maxMediaPerPost),
      text: "a".repeat(maxPostTextLength),
    });

    assert.strictEqual(requests, before + 1);
    // The stubbed server answers every request with an error.
    assert.isFalse(result.ok);
  });

  it("says when a webhook URL is too long, for a new webhook and for a new secret", async () => {
    const start = "https://hooks.example.com/";
    const url = start + "a".repeat(maxWebhookUrlLength + 1 - start.length);
    const error = "The webhook URL is too long: 2,049 characters. The limit is 2,048.";

    await expectRefused(
      () => registerWebhookEndpointRpc({ events: ["post.published"], url, workspaceId: "ws_live" }),
      error,
    );
    await expectRefused(
      () =>
        rotateWebhookEndpointRpc({
          events: ["post.published"],
          oldEndpointId: "wh_1",
          url,
          workspaceId: "ws_live",
        }),
      error,
    );
  });

  it("says when a client's name or comment on a review is too long", async () => {
    const answer = {
      comment: "a".repeat(maxReviewCommentLength),
      contentDigest: "digest",
      decision: "changesRequested" as const,
      postId: "post_1",
      reviewerName: "a".repeat(maxReviewerNameLength),
    };
    const before = requests;
    await submitPublicReviewDecisionRemote("rev_token", answer);
    assert.strictEqual(requests, before + 1);

    await expectRefused(
      () =>
        submitPublicReviewDecisionRemote("rev_token", { ...answer, comment: `${answer.comment}a` }),
      "Your comment is too long: 5,001 characters. The limit is 5,000.",
    );
    await expectRefused(
      () =>
        submitPublicReviewDecisionRemote("rev_token", {
          ...answer,
          reviewerName: `${answer.reviewerName}a`,
        }),
      "Your name is too long: 321 characters. The limit is 320.",
    );
  });

  it("returns an error for any other command the schema refuses", async () => {
    await expectRefused(
      () => renameWorkspaceRpc("ws_live", { name: "a".repeat(200), timeZone: "UTC" }),
      "Something went wrong. Check what you entered, then try again.",
    );
  });

  it.effect("keeps the draft in the composer and shows the reason", () =>
    Effect.gen(function* () {
      const text = "a".repeat(maxPostTextLength + 1);
      const workspace = {
        ...makeEmptyWorkspaceRecord({ id: "ws_live", name: "Northstar", slug: "northstar" }),
        connections: [...connections],
      };
      const story = yield* Story.make(App, {
        route: AppRoute.PublishNew({ params: { workspace: "northstar" } }),
      }).pipe(
        Effect.provide([
          Router.memory({ routes: AppRoute, url: "/northstar/publish/new" }),
          makeAppPersistenceLayer({ userId: "usr_limits", workspaceId: "ws_live" }),
          WorkspaceSnapshotQuery.layerSample,
        ]),
      );
      story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
      story.resolve(LoadBrowserSessionCommand.make({}), {
        billingEnabled: false,
        oauthProviders: null,
        runtimeConfig: null,
        session: {
          authenticated: true,
          user: {
            email: "maya@northstar.example",
            id: "user_1",
            name: "Maya Chen",
            twoFactorEnabled: false,
          },
          workspaces: [{ id: "ws_live", role: "owner" }],
        },
        sessionError: null,
        sessions: [],
        workspaces: [workspace],
      });
      story.loaded("persistedWorkspace", story.model.snapshot);

      story.send(AppMessage.ChangedComposerText({ value: text }));
      story.send(AppMessage.SavedComposerPost({ status: "draft" }));
      const result = yield* Effect.promise(() => savePostRpc({ ...draftInput, text }));
      story.resolve(SavePostCommand, result);

      assert.strictEqual(story.model.composerDraft.text, text);
      assert.isNull(story.model.savingComposerWorkspaceId);
      const toast = story.model.toasts.at(-1);
      assert.strictEqual(toast?.title, "Could not save post");
      assert.strictEqual(
        toast?.description,
        "The post text is too long: 65,537 characters. The limit is 65,536.",
      );
    }),
  );
});
