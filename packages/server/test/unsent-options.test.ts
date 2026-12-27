import { describe, expect, it } from "@effect/vitest";
import type { UnsentTargetOptions } from "@peal/shared/TargetOptions";
import { unsentOptionsIn } from "@peal/shared/TargetOptions";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { decodeJson, makeReviewServer, reviewWorkspaceId } from "./review-harness.ts";

const everythingSent: UnsentTargetOptions = {
  bluesky: [],
  facebook: [],
  instagram: [],
  linkedin: [],
  threads: [],
  tiktok: [],
  x: [],
  youtube: [],
};

const visibilityUnsent: UnsentTargetOptions = { ...everythingSent, linkedin: ["visibility"] };

const postWith = (
  options: Readonly<Record<string, Schema.Json>> | undefined,
  socialAccountId = "sa_li_1",
) => ({
  parts: [{ mediaIds: [], text: "Synthetic copy" }],
  postId: "post_options",
  targets: [
    {
      ...(options !== undefined ? { options: { platform: "linkedin", ...options } } : {}),
      platform: "linkedin",
      socialAccountId,
      targetId: "tgt_li",
    },
  ],
  workspaceId: reviewWorkspaceId,
});

const Refusal = Schema.Struct({
  _tag: Schema.String,
  option: Schema.String,
  platform: Schema.String,
  reason: Schema.String,
  targetId: Schema.String,
});

const Validation = Schema.Struct({
  data: Schema.Struct({
    issues: Schema.Array(Schema.Struct({ code: Schema.String, message: Schema.String })),
    valid: Schema.Boolean,
  }),
});

describe("post options Peal can't send yet", () => {
  it("are named one by one, and only when they are set", () => {
    expect(unsentOptionsIn(undefined, visibilityUnsent)).toEqual([]);
    expect(
      unsentOptionsIn({ disableReshare: true, platform: "linkedin" }, visibilityUnsent),
    ).toEqual([]);

    const found = unsentOptionsIn(
      { disableReshare: true, platform: "linkedin", visibility: "public" },
      visibilityUnsent,
    );
    expect(found.map(({ option }) => option)).toEqual(["visibility"]);
    expect(found[0]?.message).toContain("`visibility`");
  });

  it.live("are refused by name when a post is created, updated or validated", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer({ unsentOptions: visibilityUnsent });
      const create = (options: Readonly<Record<string, Schema.Json>>) =>
        server.v1("CreatePost", {
          input: {
            ...postWith(options),
            idempotencyKey: "idem_options",
          },
          token: "owner_token",
        });

      const refused = yield* create({ visibility: "connections" });
      expect(refused.status).toBe(422);
      const refusal = yield* decodeJson(Refusal, refused.text);
      expect(refusal).toMatchObject({
        _tag: "PostOptionNotSent",
        option: "visibility",
        platform: "linkedin",
        targetId: "tgt_li",
      });

      // Someone who may not write here is refused as before.
      const outsider = yield* server.v1("CreatePost", {
        input: {
          ...postWith({ visibility: "connections" }),
          idempotencyKey: "idem_outsider",
        },
        token: "person_token",
      });
      expect(outsider.status).not.toBe(200);
      expect(outsider.text).not.toContain("PostOptionNotSent");

      expect((yield* create({ disableReshare: true })).status).toBe(200);
      const updated = yield* server.v1("UpdatePost", {
        input: postWith({ visibility: "public" }),
        token: "owner_token",
      });
      expect(updated.status).toBe(422);
      expect(updated.text).toContain("PostOptionNotSent");

      const validated = yield* server.request(
        "/v1/posts/validate",
        {
          body: {
            parts: [{ text: "Synthetic copy" }],
            targets: [
              {
                options: { platform: "linkedin", visibility: "public" },
                platform: "linkedin",
                targetId: "tgt_li",
              },
            ],
          },
        },
        "owner_token",
      );
      const { data } = yield* decodeJson(Validation, validated.text);
      expect(data.valid).toBe(false);
      expect(data.issues.map(({ code }) => code)).toEqual(["OPTION_NOT_SENT"]);
    }).pipe(Effect.scoped),
  );

  it.live("stay on an account the post was stored with, so an older post can be edited", () =>
    Effect.gen(function* () {
      const linkedin: Array<UnsentTargetOptions["linkedin"][number]> = [];
      const server = yield* makeReviewServer({ unsentOptions: { ...everythingSent, linkedin } });
      const created = yield* server.v1("CreatePost", {
        input: {
          ...postWith({ visibility: "connections" }),
          idempotencyKey: "idem_options",
        },
        token: "owner_token",
      });
      expect(created.status).toBe(200);

      linkedin.push("visibility", "disableReshare");
      const update = (options: Readonly<Record<string, Schema.Json>>, account?: string) =>
        server.v1("UpdatePost", { input: postWith(options, account), token: "owner_token" });

      expect((yield* update({ visibility: "connections" })).status).toBe(200);
      const added = yield* update({ disableReshare: true, visibility: "connections" });
      expect(added.text).toContain("disableReshare");
      expect(added.status).toBe(422);
      expect((yield* update({ visibility: "connections" }, "sa_li_2")).status).toBe(422);
    }).pipe(Effect.scoped),
  );
});
