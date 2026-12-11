// Behaviour of the page empty state and its drop target (DESIGN.md, Empty
// states: Page, Page with a drop target): its heading, paragraphs and actions,
// a decorative illustration, and an area that takes dropped files with the
// picker button as its keyboard alternative. Roles, names and states, not
// classes.
import { describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, TestFiles } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { emptyMediaIllustration } from "../src/effect/empty-illustrations.ts";
import { uiButton, uiEmptyState, uiFileDropArea, uiKbd } from "../src/effect/primitives.ts";

const Msg = UiSchema.TaggedEnum({
  Connected: { network: Schema.String },
  Picked: { names: Schema.Array(Schema.String) },
  Rejected: { reason: Schema.String },
});

const Demo = Html.component({
  message: Msg,
  model: Schema.Struct({
    connected: Schema.Array(Schema.String),
    picked: Schema.Array(Schema.String),
    rejected: Schema.String,
  }),
  name: "EmptyStatePageDemo",
}).make({
  init: () => ({ connected: [], picked: [], rejected: "" }),
  update: {
    Connected: ($, { network }) => $.evolve({ connected: (all) => [...all, network] }),
    Picked: ($, { names }) => $.evolve({ picked: names }),
    Rejected: ($, { reason }) => $.evolve({ rejected: reason }),
  },
  view: (h, model) =>
    h.div.children(
      h.h1.children("Ads"),
      uiEmptyState(h, {
        action: [
          uiButton(h, {
            onPress: Msg.Connected({ network: "meta" }),
            size: "sm",
            variant: "brand",
          }).children("Connect an ad account on Meta"),
          uiButton(h, {
            onPress: Msg.Connected({ network: "google" }),
            size: "sm",
            variant: "outline",
          }).children("Connect an ad account on Google Ads"),
        ],
        description: "The ad network bills each ad account directly: Peal never handles the money.",
        note: ["Or press ", uiKbd(h, "C"), "."],
        title: "No ad account is connected yet.",
        variant: "page",
      }),
      uiFileDropArea(h, {
        accept: ["image/png"],
        content: (trigger) =>
          uiEmptyState(h, {
            action: trigger,
            description: "Upload images to use them in posts.",
            illustration: emptyMediaIllustration(h),
            note: "PNG images up to 16 MB.",
            title: "No files yet",
            variant: "page",
          }),
        key: "drop-area",
        label: "Choose files to upload",
        multiple: true,
        onPick: (files) => Msg.Picked({ names: files.map((file) => file.name) }),
        onReject: (reason) => Msg.Rejected({ reason }),
      }),
      h.output.attr("data-testid", "connected").children(model.connected.join(",")),
      h.output.attr("data-testid", "picked").children(model.picked.join(",")),
      h.output.attr("data-testid", "rejected").children(model.rejected),
    ),
});

const png = (name: string) => new File(["png"], name, { type: "image/png" });

describe("page empty state", () => {
  it.effect("names its block with a heading under the page's and keeps every paragraph", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Demo, {});

      yield* play
        .expect(HtmlLocator.role("heading", { level: 2, name: "No ad account is connected yet." }))
        .toExist();
      yield* play.expect(HtmlLocator.role("heading", { level: 2, name: "No files yet" })).toExist();
      // The disclosure stays whole and visible, and the second paragraph
      // keeps its inline keycap.
      yield* play
        .expect(
          Locator.text(
            "The ad network bills each ad account directly: Peal never handles the money.",
          ),
        )
        .toExist();
      yield* play.expect(Locator.text("PNG images up to 16 MB.")).toExist();
      yield* play
        .expect(Locator.inside(Locator.attr("data-slot", "empty-state-note"), Locator.tag("kbd")))
        .toHaveText("C");
      // The illustration is decoration: assistive tech skips it.
      yield* play
        .expect(
          Locator.inside(Locator.attr("data-slot", "empty-state-illustration"), Locator.tag("svg")),
        )
        .toHaveAttributes({ "aria-hidden": "true" });
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("runs its primary and secondary actions as real buttons", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Demo, {});

      yield* play.click(HtmlLocator.role("button", { name: "Connect an ad account on Meta" }));
      yield* play.click(
        HtmlLocator.role("button", { name: "Connect an ad account on Google Ads" }),
      );
      yield* play.expect(Locator.testId("connected")).toHaveText("meta,google");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("takes files dropped anywhere in its area and from its picker button", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Demo, {});

      // A drop on the heading reaches the area around it.
      yield* play.drop(HtmlLocator.role("heading", { name: "No files yet" }), {
        files: [png("harbour.png")],
      });
      yield* play.expect(Locator.testId("picked")).toHaveText("harbour.png");

      // A file of another type is turned away, not picked.
      yield* play.drop(Locator.attr("data-slot", "file-drop-area"), {
        files: [new File(["txt"], "notes.txt", { type: "text/plain" })],
      });
      yield* play.expect(Locator.testId("rejected")).toHaveText("invalid-type");

      // The keyboard's way in: the picker button, the block's primary action.
      const choose = HtmlLocator.role("button", { name: "Choose files to upload" });
      yield* play.expect(choose).toHaveAttributes({ type: "button" });
      yield* play.click(choose);
      yield* TestFiles.choose([png("boats.png"), png("dawn.png")]);
      yield* play.expect(Locator.testId("picked")).toHaveText("boats.png,dawn.png");
    }).pipe(Effect.provide([TestHost.layer(), TestFiles.layer]), Effect.scoped),
  );
});
