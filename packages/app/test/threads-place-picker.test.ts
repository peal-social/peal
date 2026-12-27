import { describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import type { ThreadsPlacePickerOptions } from "../src/features/composer/ThreadsPlacePicker.ts";
import { threadsPlacePicker } from "../src/features/composer/ThreadsPlacePicker.ts";
import { ComposerThreadsOptions } from "../src/state/WorkspaceData.ts";

const PickerMessage = UiSchema.TaggedEnum({
  Chose: { options: ComposerThreadsOptions },
  Searched: {},
  Typed: { value: Schema.String },
});
type PickerMessage = typeof PickerMessage.Type;

const Seen = Schema.Struct({
  chosen: Schema.NullOr(ComposerThreadsOptions),
  searches: Schema.Finite,
});

const pickerWith = (state: Partial<ThreadsPlacePickerOptions<PickerMessage>>) =>
  Html.component({ message: PickerMessage, model: Seen, name: "ThreadsPlacePickerProbe" }).make({
    init: ($) => $.set({ chosen: null, searches: 0 }),
    update: {
      Chose: ($, { options }) => $.evolve({ chosen: options }),

      Searched: ($) => $.evolve({ searches: $.model.searches + 1 }),

      Typed: ($) => $.model,
    },
    view: (h, model) =>
      h.div.children(
        h.output.children(JSON.stringify(model)),
        threadsPlacePicker(h, {
          chosen: undefined,
          error: null,
          onChoose: (options) => PickerMessage.Chose({ options }),
          onQuery: (value) => PickerMessage.Typed({ value }),
          onSearch: PickerMessage.Searched(),
          places: [],
          query: "",
          status: "idle",
          ...state,
        }),
      ),
  });

const seen = (state: typeof Seen.Type) => JSON.stringify(state);

const button = (name: string) => HtmlLocator.role("button", { name });

describe("the place picker for Threads", () => {
  it.effect("searches when asked, once there is something to search", () =>
    Effect.gen(function* () {
      const emptyScene = yield* HtmlScene.make(pickerWith({ query: " " }), {});
      emptyScene.expect(button("Search")).toBeDisabled();

      const typedScene = yield* HtmlScene.make(pickerWith({ query: "eiffel" }), {});
      typedScene.click(button("Search"));
      typedScene.expect(Locator.text(seen({ chosen: null, searches: 1 }))).toExist();

      const busyScene = yield* HtmlScene.make(
        pickerWith({ query: "eiffel", status: "loading" }),
        {},
      );
      busyScene.expect(button("Searching…")).toBeDisabled();
    }).pipe(Effect.scoped),
  );

  it.effect("adds the place that was picked, and says when there is none", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(
        pickerWith({
          places: [
            { address: "Paris, FR", id: "220", name: "Eiffel Tower" },
            { address: "", id: "330", name: "Eiffel Cafe" },
          ],
          query: "eiffel",
          status: "loaded",
        }),
        {},
      );
      scene.expect(Locator.text("Paris, FR")).toExist();
      scene.click(button("Add Eiffel Cafe"));
      scene
        .expect(
          Locator.text(
            seen({
              chosen: {
                locationId: "330",
                locationName: "Eiffel Cafe",
              },
              searches: 0,
            }),
          ),
        )
        .toExist();

      const noneScene = yield* HtmlScene.make(pickerWith({ query: "zzz", status: "loaded" }), {});
      noneScene.expect(Locator.text("No place found. Try another name.")).toExist();
      const failedScene = yield* HtmlScene.make(
        pickerWith({ error: "Reconnect it.", query: "zzz", status: "error" }),
        {},
      );
      failedScene.expect(HtmlLocator.role("alert")).toHaveText("Reconnect it.");
    }).pipe(Effect.scoped),
  );

  it.effect("shows the chosen place, by its id when the name isn't known, and removes it", () =>
    Effect.gen(function* () {
      const namedScene = yield* HtmlScene.make(
        pickerWith({ chosen: { locationId: "220", locationName: "Eiffel Tower" } }),
        {},
      );
      namedScene.expect(Locator.text("Eiffel Tower")).toExist();
      namedScene.click(button("Remove place"));
      namedScene.expect(Locator.text(seen({ chosen: {}, searches: 0 }))).toExist();

      const reopenedScene = yield* HtmlScene.make(
        pickerWith({ chosen: { locationId: "220" } }),
        {},
      );
      reopenedScene.expect(Locator.text("Place 220")).toExist();
    }).pipe(Effect.scoped),
  );
});
