import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { workspaceDisplayName } from "../src/mail/WorkspaceDisplayName.ts";

describe("the workspace name in a mail", () => {
  it.effect("falls back to plain words, or to what the mail asks for, never to a failure", () =>
    Effect.gen(function* () {
      const unnamed = yield* workspaceDisplayName("ws_unreachable");
      const chosen = yield* workspaceDisplayName("ws_unreachable", "ws_unreachable");
      expect(unnamed).toBe("your workspace");
      expect(chosen).toBe("ws_unreachable");
    }),
  );
});
