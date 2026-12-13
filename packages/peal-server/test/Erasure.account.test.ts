import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { browser, join, origin, secretOf, signUp } from "./accounts.ts";
import {
  Connected,
  databaseMissing,
  databaseUrl,
  post,
  scan,
  served,
  waitFor,
} from "./erasure-support.ts";

describe.skipIf(databaseUrl === "")(
  `account erasure, on Postgres${databaseUrl === "" ? ` (${databaseMissing})` : ""}`,
  () => {
    it.live(
      "a person who closes their account in a workspace that stays: their name and address are gone, their post stays",
      () =>
        Effect.gen(function* () {
          const tag = Math.random().toString(36).slice(2, 10);
          const owner = yield* signUp(`owner-${tag}`);
          const workspaceId = WorkspaceId.make(`ws-close-${tag}`);
          const access = yield* AccessApi.Client;
          yield* access
            .CreateWorkspace(
              { workspaceId, name: "Synthetic workspace", slug: Slug.make(`close-${tag}`) },
              { headers: browser(owner), consistency: "strong" },
            )
            .pipe(Effect.orDie);
          const leaver = `LeaverMarker${tag}`;
          const editor = yield* join(workspaceId, "editor", leaver);
          const key = yield* secretOf(owner, workspaceId, [
            "social-accounts:read",
            "social-accounts:connect",
          ]);
          const connected = yield* post(
            "/test/connect",
            { authorization: `Bearer ${key}`, "peal-workspace": workspaceId, origin },
            {
              workspaceId,
              platform: "mastodon",
              platformAccountId: `kept-${tag}`,
              handle: `@kept-${tag}@fake.invalid`,
            },
          );
          const connectedBody = yield* connected.json;
          const { socialAccountId } = yield* Schema.decodeUnknownEffect(Connected)(
            connectedBody,
          ).pipe(Effect.orDie);
          yield* waitFor(
            (yield* SocialAccountsInternalApi.Client).Access.get(socialAccountId),
            (state) => state?._tag === "Connected",
          );
          const publishing = yield* PublishingApi.Client;
          const postId = PostId.make(`post-${tag}`);
          yield* publishing.CreatePost(
            {
              postId,
              workspaceId,
              content: { parts: [{ text: "A synthetic draft", media: [], delaySeconds: 0 }] },
              targets: [{ targetId: PostTargetId.make(`target-${tag}`), socialAccountId }],
            },
            { headers: browser(editor, workspaceId), consistency: "strong" },
          );
          assert.isAbove((yield* scan([leaver])).length, 0, "the name and address were stored");

          yield* access.CloseAccount(
            { userId: UserId.make(editor.userId) },
            { headers: browser(editor), consistency: "strong" },
          );
          const left = yield* waitFor(scan([leaver]), (found) => found.length === 0, 120).pipe(
            Effect.catchDefect(() => scan([leaver])),
          );
          assert.strictEqual(left.join("\n"), "");
          // The workspace keeps the post; the person is no longer a member.
          const kept = yield* publishing.Details.get(postId, {
            headers: browser(owner, workspaceId),
          });
          assert.strictEqual(kept?._tag, "Created");
          const internal = yield* AccessInternalApi.Client;
          const roster = yield* internal.Standing.get(workspaceId, { atLeast: [] });
          assert.notProperty(roster?.members ?? {}, editor.userId);
        }).pipe(Effect.provide(served)),
      240_000,
    );
  },
);
