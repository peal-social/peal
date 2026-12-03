import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { Row } from "../src/Inbox/NoticeIndex.ts";
import { memoryPersonalData, PersonalData } from "../src/PersonalData.ts";
import { Choice } from "../src/Preferences/ChoosePreferences.command.ts";
import { defaultEmail } from "../src/Preferences/Email.ts";

// The notifications' part of a person's copy of their data: their own
// notices and choices, never another person's. Synthetic ids.

const person = UserId.make("user-copy");
const none = Schema.decodeSync(Choice)({ email: defaultEmail, everyPost: false });
const notice = Schema.decodeSync(Schema.toCodecJson(Row))({
  noticeId: "notice-1",
  workspaceId: "ws-1",
  kind: {
    _tag: "PostApprovalRequested",
    postId: "post-1",
    scheduledAt: "2026-11-21T09:00:00.000Z",
  },
  issuedAt: "2026-11-20T09:00:00.000Z",
  read: false,
});

describe("the notifications' part of a person's copy", () => {
  it.effect("their notices and choices; a person it holds nothing of has the defaults", () =>
    Effect.gen(function* () {
      const port = yield* PersonalData;
      const mine = yield* port.of({ userId: person, workspaces: [] });
      assert.strictEqual(mine.notices.length, 1);
      assert.isTrue(mine.preferences.everyPost);
      const someone = yield* port.of({ userId: UserId.make("user-else"), workspaces: [] });
      assert.deepStrictEqual(someone, { notices: [], preferences: none });
    }).pipe(
      Effect.provide(
        memoryPersonalData(
          { [person]: { notices: [notice], preferences: { ...none, everyPost: true } } },
          none,
        ),
      ),
    ),
  );
});
