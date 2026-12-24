import { describe, expect, it } from "@effect/vitest";
import type { XOptions } from "@peal/shared/TargetOptions";
import * as Effect from "effect/Effect";
import { jsonReply, publishRecorded } from "./adapter-requests.ts";

const publishThread = (options: Omit<XOptions, "platform">) => {
  let posts = 0;

  return publishRecorded(
    { targetOptions: { ...options, platform: "x" }, threadParts: ["Second post"] },
    () => {
      posts += 1;
      return jsonReply({ data: { id: `tw_${String(posts)}`, text: "Synthetic post" } }, 201);
    },
  ).pipe(Effect.map(({ result, sent }) => ({ bodies: sent.map(({ fields }) => fields), result })));
};

describe("X post options", () => {
  it.effect("labels every post of the thread with madeWithAi and paidPartnership", () =>
    Effect.gen(function* () {
      const ai = yield* publishThread({ madeWithAi: true });
      expect(ai.bodies.map((body) => body["made_with_ai"])).toEqual([true, true]);
      const paid = yield* publishThread({ paidPartnership: true });
      expect(paid.bodies.map((body) => body["paid_partnership"])).toEqual([true, true]);
    }),
  );

  it.effect(
    "sends replySettings, communityId and shareWithFollowers with the first post only",
    () =>
      Effect.gen(function* () {
        const reply = { reply: { in_reply_to_tweet_id: "tw_1" }, text: "Second post" };
        const text = "Synthetic post";

        const limited = yield* publishThread({ replySettings: "following" });
        expect(limited.bodies).toEqual([{ reply_settings: "following", text }, reply]);

        const community = yield* publishThread({ communityId: "123", shareWithFollowers: true });
        expect(community.bodies).toEqual([
          { community_id: "123", share_with_followers: true, text },
          reply,
        ]);
      }),
  );

  it.effect("sends no option field when none is set", () =>
    Effect.gen(function* () {
      const { bodies } = yield* publishThread({});
      expect(bodies[0]).toEqual({ text: "Synthetic post" });
    }),
  );

  it.effect("refuses shareWithFollowers without a community before posting", () =>
    Effect.gen(function* () {
      const { bodies, result } = yield* publishThread({ shareWithFollowers: true });
      expect(result).toMatchObject({ failure: { kind: "content_rejected" } });
      expect(bodies).toEqual([]);
    }),
  );
});
