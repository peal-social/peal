import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { memoryPersonalData, PersonalData } from "../src/PersonalData.ts";

// The webhooks' part of a person's copy of their data: the endpoints of
// the workspaces they alone belong to. Synthetic ids.

const alone = WorkspaceId.make("ws-alone");
const shared = WorkspaceId.make("ws-shared");

describe("the webhooks' part of a person's copy", () => {
  it.effect("the endpoints of their own workspace, none of a shared one", () =>
    Effect.gen(function* () {
      const port = yield* PersonalData;
      const { workspaces } = yield* port.of({
        userId: UserId.make("user-copy"),
        workspaces: [
          { workspaceId: alone, alone: true },
          { workspaceId: shared, alone: false },
        ],
      });
      assert.deepStrictEqual(
        workspaces.map(({ workspaceId }) => workspaceId),
        [alone],
      );
    }).pipe(
      Effect.provide(
        memoryPersonalData([
          { workspaceId: alone, endpoints: [] },
          { workspaceId: shared, endpoints: [] },
        ]),
      ),
    ),
  );
});
