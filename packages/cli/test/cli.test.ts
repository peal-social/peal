import { describe, expect, it } from "@effect/vitest";
import { createPealClient } from "@peal-social/sdk";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { runPealCli } from "../src/cli.ts";

const PlatformsOutputSchema = Schema.fromJsonString(
  Schema.Struct({
    adsNetworks: Schema.Array(Schema.String),
    platforms: Schema.Array(Schema.Struct({ platform: Schema.String })),
  }),
);

const ValidateOutputSchema = Schema.fromJsonString(
  Schema.Struct({
    linkCount: Schema.Int,
    valid: Schema.Boolean,
    warnings: Schema.Array(Schema.String),
  }),
);

describe("@peal-social/cli", () => {
  it.effect("lists all 8 platforms and validates X link-post cost surcharge locally", () =>
    Effect.gen(function* () {
      const platformsOut = yield* runPealCli(["platforms"], {
        baseUrl: "https://app.peal.example",
      });
      const platformsJson = yield* Schema.decodeEffect(PlatformsOutputSchema)(platformsOut);
      expect(platformsJson.platforms.length).toBe(8);
      expect(platformsJson.adsNetworks).toEqual(["meta", "google"]);

      const validateOut = yield* runPealCli(
        [
          "posts",
          "validate",
          "--platform",
          "x",
          "--text",
          "Launching Peal V2 today: https://peal.social",
        ],
        { baseUrl: "https://app.peal.example" },
      );
      const validated = yield* Schema.decodeEffect(ValidateOutputSchema)(validateOut);
      expect(validated.valid).toBe(true);
      expect(validated.linkCount).toBe(1);
      expect(validated.warnings[0]).toContain("$0.20");
    }),
  );

  it.effect(
    "calls @peal-social/sdk for draft creation and ads proposals, and fails cleanly on missing flags",
    () =>
      Effect.gen(function* () {
        const client = createPealClient({
          apiKey: "peal_sk_cli_1",
          baseUrl: "https://app.peal.example",
          fetch: async (url) => {
            if (url.endsWith("/posts")) {
              return new Response(
                JSON.stringify({
                  liveVerification: "pending",
                  postId: "post_cli_1",
                  scheduledForIso: null,
                  status: "draft",
                  targetAccountIds: ["soc_li_1"],
                  text: "Hello from CLI",
                  workspaceId: "ws_1",
                }),
                { headers: { "content-type": "application/json" }, status: 201 },
              );
            }

            return new Response(
              JSON.stringify({
                adAccountId: "ad_meta_1",
                currentValue: "5000",
                field: "daily_budget",
                kind: "updateBudget",
                liveVerifiedValue: null,
                network: "meta",
                proposalId: "prop_cli_1",
                proposedValue: "7500",
                rationale: "ROAS 3.5x",
                status: "pendingApproval",
                targetRef: "camp_1",
              }),
              { headers: { "content-type": "application/json" }, status: 201 },
            );
          },
        });

        const createdOut = yield* runPealCli(
          [
            "posts",
            "create",
            "--workspace",
            "ws_1",
            "--text",
            "Hello from CLI",
            "--targets",
            "soc_li_1",
          ],
          { baseUrl: "https://app.peal.example", client },
        );
        expect(createdOut).toContain("post_cli_1");

        const proposedOut = yield* runPealCli(
          [
            "ads",
            "propose",
            "--workspace",
            "ws_1",
            "--account",
            "ad_meta_1",
            "--network",
            "meta",
            "--target",
            "camp_1",
            "--field",
            "daily_budget",
            "--current",
            "5000",
            "--proposed",
            "7500",
            "--budget-cents",
            "7500",
            "--rationale",
            "ROAS 3.5x",
          ],
          { baseUrl: "https://app.peal.example", client },
        );
        expect(proposedOut).toContain("pendingApproval");

        const missingFlagExit = yield* Effect.exit(
          runPealCli(["posts", "create", "--workspace", "ws_1"], {
            baseUrl: "https://app.peal.example",
            client,
          }),
        );
        expect(Exit.isFailure(missingFlagExit)).toBe(true);
      }),
  );
});
