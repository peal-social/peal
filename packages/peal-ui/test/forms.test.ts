// The form primitives and the settings layout behave as their roles say: a
// row's label names its field, the search field is a named search box, a
// read-only field takes no typing, and a page's first section titles it.
import { describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import {
  uiInput,
  uiLinkButton,
  uiSearchField,
  uiSettingsCard,
  uiSettingsGroup,
  uiSettingsPage,
  uiSettingsRow,
} from "../src/effect/primitives.ts";

const FormMsg = UiSchema.TaggedEnum({
  TypedFilter: { value: Schema.String },
  TypedName: { value: Schema.String },
});

const SettingsDemo = Html.component({
  message: FormMsg,
  model: Schema.Struct({ filter: Schema.String, name: Schema.String }),
  name: "SettingsDemo",
}).make({
  init: () => ({ filter: "", name: "Northwind" }),
  update: {
    TypedFilter: ($, { value }) => $.evolve({ filter: value }),
    TypedName: ($, { value }) => $.evolve({ name: value }),
  },
  view: (h, model) =>
    uiSettingsPage(
      h,
      uiSettingsGroup(
        h,
        { description: "Your workspace's name and handle.", heading: "page", title: "Workspace" },
        uiSettingsCard(
          h,
          uiSettingsRow(
            h,
            { description: "Shown in the sidebar.", htmlFor: "demo-name", label: "Name" },
            uiInput(h, {
              className: "w-full sm:w-64",
              id: "demo-name",
              onUpdate: (value) => FormMsg.TypedName({ value }),
              value: model.name,
            }),
          ),
          uiSettingsRow(
            h,
            { htmlFor: "demo-handle", label: "Handle" },
            uiInput(h, {
              id: "demo-handle",
              onUpdate: (value) => FormMsg.TypedName({ value }),
              readOnly: true,
              value: "northwind",
            }),
          ),
          uiSettingsRow(
            h,
            { label: "Guide" },
            uiLinkButton(h, { href: "#guide", size: "inline", variant: "link" }).children(
              "Read more",
            ),
          ),
        ),
      ),
      uiSettingsGroup(
        h,
        { title: "Tags" },
        uiSearchField(h, {
          ariaLabel: "Filter tags",
          onUpdate: (value) => FormMsg.TypedFilter({ value }),
          placeholder: "Filter by name…",
          value: model.filter,
        }),
      ),
      h.p.attr("data-testid", "name").children(model.name),
      h.p.attr("data-testid", "filter").children(model.filter),
    ),
});

describe("form primitives and the settings layout", () => {
  it.effect("names a row's field by its label and updates it as the person types", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SettingsDemo, {});
      const name = HtmlLocator.role("textbox", { name: "Name" });

      yield* play.expect(HtmlLocator.role("heading", { name: "Workspace" })).toExist();
      yield* play.expect(HtmlLocator.role("heading", { name: "Tags" })).toExist();
      yield* play.type(name, "Maple");
      yield* play.expect(name).toHaveValue("Maple");
      yield* play.expect(Locator.testId("name")).toHaveText("Maple");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("marks a read-only field and keeps the inline link a link", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SettingsDemo, {});

      yield* play
        .expect(HtmlLocator.role("textbox", { name: "Handle" }))
        .toHaveAttribute("readonly", "");
      yield* play
        .expect(HtmlLocator.role("link", { name: "Read more" }))
        .toHaveAttribute("href", "#guide");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("filters through a named search box", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SettingsDemo, {});
      const search = HtmlLocator.role("searchbox", { name: "Filter tags" });

      yield* play.expect(search).toHaveAttribute("type", "search");
      yield* play.type(search, "launch");
      yield* play.expect(Locator.testId("filter")).toHaveText("launch");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );
});
