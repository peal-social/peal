import { describe, expect, it } from "@effect/vitest";
import { isTheirs, soleWorkspaces } from "../src/DataSubject.ts";
import { UserId } from "../src/User.id.ts";
import { WorkspaceId } from "../src/Workspace.id.ts";

// Whose copy of their data a model gives, and of which workspaces whole.

const subject = {
  userId: UserId.make("user-copy"),
  workspaces: [
    { workspaceId: WorkspaceId.make("ws-alone"), alone: true },
    { workspaceId: WorkspaceId.make("ws-shared"), alone: false },
  ],
};

describe("a copy's subject", () => {
  it("a workspace they alone belong to is theirs whole", () => {
    expect(soleWorkspaces(subject)).toStrictEqual(["ws-alone"]);
    expect(isTheirs(subject, "ws-alone", null)).toBe(true);
    expect(isTheirs(subject, "ws-alone", "user-other")).toBe(true);
  });

  it("of a shared one, only what they made; of another, nothing", () => {
    expect(isTheirs(subject, "ws-shared", "user-copy")).toBe(true);
    expect(isTheirs(subject, "ws-shared", "user-other")).toBe(false);
    expect(isTheirs(subject, "ws-shared", null)).toBe(false);
    expect(isTheirs(subject, "ws-other", "user-copy")).toBe(false);
  });
});
