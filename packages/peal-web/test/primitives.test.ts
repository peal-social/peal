import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Command } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Story } from "effect/ui/testing";
import { App, AppMessage } from "../src/App.ts";
import { PersistTheme } from "../src/lib/theme.ts";
import { initialsOf } from "../src/ui/avatar.ts";

describe("peal-web foundation primitives", () => {
  it("computes deterministic avatar initials", () => {
    expect(initialsOf("Alex Martin")).toBe("AM");
    expect(initialsOf("claire@peal.social")).toBe("CP");
    expect(initialsOf("Peal")).toBe("PE");
    expect(initialsOf("   ")).toBe("?");
  });

  it.effect("switches view tabs via HtmlScene", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(App, {});

      const allTab = HtmlLocator.role("button", { name: "All posts" });
      const scheduledTab = HtmlLocator.role("button", { name: "Scheduled" });

      scene
        .expect(allTab)
        .toHaveAttribute("aria-pressed", "true")
        .expect(scheduledTab)
        .toHaveAttribute("aria-pressed", "false")
        .click(scheduledTab)
        .expect(scheduledTab)
        .toHaveAttribute("aria-pressed", "true")
        .expect(allTab)
        .toHaveAttribute("aria-pressed", "false");
    }),
  );

  it.effect("toggles theme and dispatches PersistTheme via Story", () =>
    Effect.gen(function* () {
      const story = yield* Story.make(App, {});
      const next = story.model.theme === "dark" ? "light" : "dark";
      story
        .send(AppMessage.ToggledTheme())
        .expectExact(PersistTheme.make({ theme: next }).pipe(Command.asNoop))
        .resolve(PersistTheme, undefined);
      expect(story.model.theme).toBe(next);
    }),
  );
});
