import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Ref } from "effect";
import { Component, Query, Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { AccessUI, CheckExistingWorkspaceCommand } from "#api/domain-ui.ts";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import { createTranslator } from "#i18n/translator.ts";
import { CreateWorkspaceComponent, MAX_SLUG_RETRIES } from "#pages/public.ts";
import { AppRoute } from "#routes.ts";

const tr = createTranslator("en");

const makeWorkspaceLayer = (options: {
  readonly onCreate: (slug: string) => Effect.Effect<void, unknown>;
}) => {
  let seq = 0;

  return Layer.mergeAll(
    AccessUI.CreateWorkspace.toLayer(
      Effect.succeed(({ input }) => options.onCreate(input.slug) as never),
    ),
    CheckExistingWorkspaceCommand.toLayer(Effect.succeed(() => Effect.succeed(null))),
    Layer.succeed(
      NewEntitySuffix,
      Effect.sync(() => {
        seq += 1;

        return `spare000${String(seq)}`;
      }),
    ),
    Router.static({
      routes: AppRoute,
      url: "/create",
    }),
  ).pipe(Layer.provideMerge(Query.layer()));
};

describe("CreateWorkspaceComponent bounded SlugTaken retries", () => {
  it("stops retrying after MAX_SLUG_RETRIES and surfaces the SlugTaken error", async () => {
    await Effect.gen(function* () {
      const triedSlugs = yield* Ref.make<readonly string[]>([]);

      const layer = makeWorkspaceLayer({
        onCreate: (slug) =>
          Ref.update(triedSlugs, (prev) => [...prev, slug]).pipe(
            Effect.andThen(
              Effect.fail({
                _tag: "Rejected" as const,
                commandId: "cmd_slug_taken",
                rejection: { _tag: "SlugTaken" as const },
              }),
            ),
          ),
      });

      const play = yield* HtmlPlay.make(Component.provide(CreateWorkspaceComponent, layer), {
        autoOpen: false,
        defaultName: "Maple Studio",
        locale: "en",
      });

      yield* play.click(HtmlLocator.role("button", { name: tr.t("AppPage.create") }));

      const slugs = yield* Ref.get(triedSlugs);

      // 1 initial attempt + MAX_SLUG_RETRIES spare-slug retries, then stops.
      assert.strictEqual(slugs.length, 1 + MAX_SLUG_RETRIES);
      assert.strictEqual(new Set(slugs).size, 1 + MAX_SLUG_RETRIES);

      // Submit button is no longer stuck submitting, and SlugTaken error is visible.
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("AppPage.create") }))
        .toBeDisabled(false);
      yield* play.expect(Locator.text(tr.t("Refusals.SlugTaken"))).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("asks for a name when it is empty once trimmed, under the name field, which takes focus", async () => {
    await Effect.gen(function* () {
      const play = yield* HtmlPlay.make(
        Component.provide(
          CreateWorkspaceComponent,
          makeWorkspaceLayer({ onCreate: () => Effect.die(new Error("nothing is created")) }),
        ),
        { autoOpen: false, defaultName: "Maple Studio", locale: "en" },
      );
      const name = HtmlLocator.label(tr.t("AppPage.workspaceName"));

      yield* play.type(name, "   ");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("AppPage.create") }));

      yield* play.expect(Locator.text(tr.t("AppPage.nameRequired"))).toExist();
      yield* play.expect(name).toHaveAttribute("aria-invalid", "true");
      yield* play.expect(name).toBeFocused();
      yield* play
        .expect(HtmlLocator.label(tr.t("AppPage.address.label")))
        .toHaveAttribute("aria-invalid", false);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });

  it("says a URL Peal can't route under the URL field, which takes focus", async () => {
    await Effect.gen(function* () {
      const play = yield* HtmlPlay.make(
        Component.provide(
          CreateWorkspaceComponent,
          makeWorkspaceLayer({ onCreate: () => Effect.die(new Error("nothing is created")) }),
        ),
        { autoOpen: false, defaultName: "Maple Studio", locale: "en" },
      );
      const slug = HtmlLocator.label(tr.t("AppPage.address.label"));

      yield* play.type(slug, "Not A Slug!");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("AppPage.create") }));

      yield* play.expect(Locator.text(tr.t("AppPage.address.invalid"))).toExist();
      yield* play.expect(slug).toHaveAttribute("aria-invalid", "true");
      yield* play.expect(slug).toBeFocused();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
  });
});
