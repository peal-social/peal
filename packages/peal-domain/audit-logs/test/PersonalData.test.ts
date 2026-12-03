import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EntryIndex, type EntryRow, MemoryEntryIndex } from "../src/EntryIndex.ts";
import { PersonalData, PersonalDataLive } from "../src/PersonalData.ts";

// The audit logs' part of a person's copy of their data, over the model's
// own index: what they did in each workspace, and every entry of a
// workspace they alone belong to, every page of it. Synthetic ids.

const person = UserId.make("user-copy");
const alone = WorkspaceId.make("ws-alone");
const shared = WorkspaceId.make("ws-shared");

const entry = (
  n: number,
  workspaceId: WorkspaceId,
  actor: { type: "user" | "apiKey"; id: string },
): EntryRow => ({
  id: `${workspaceId}:${n}`,
  workspaceId,
  day: "2026-11-20",
  occurredAt: DateTime.makeUnsafe(`2026-11-20T09:00:${String(n % 60).padStart(2, "0")}Z`),
  action: "shortLinks.chooseDefault",
  result: "success",
  reason: null,
  surface: "rpc",
  actor,
  targets: [],
  requestId: null,
});

describe("the audit logs' part of a person's copy", () => {
  it.effect(
    "what they did in a shared workspace, and the whole log of their own, past one page",
    () =>
      Effect.gen(function* () {
        const index = yield* EntryIndex;
        const mine = { type: "user" as const, id: person };
        yield* index.insert(
          Array.from({ length: 130 }, (_, n) =>
            entry(n, alone, n % 2 === 0 ? mine : { type: "apiKey", id: "key-1" }),
          ),
        );
        yield* index.insert([
          entry(1, shared, mine),
          entry(2, shared, { type: "user", id: "user-teammate" }),
          entry(3, WorkspaceId.make("ws-other"), mine),
        ]);
        const port = yield* PersonalData;
        const { entries } = yield* port.of({
          userId: person,
          workspaces: [
            { workspaceId: alone, alone: true },
            { workspaceId: shared, alone: false },
          ],
        });
        assert.strictEqual(entries.filter((e) => e.workspaceId === alone).length, 130);
        assert.deepStrictEqual(
          entries.filter((e) => e.workspaceId !== alone).map((e) => e.id),
          [`${shared}:1`],
        );
      }).pipe(Effect.provide(Layer.provideMerge(PersonalDataLive, MemoryEntryIndex))),
  );
});
