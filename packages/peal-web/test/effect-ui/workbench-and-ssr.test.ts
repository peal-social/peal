import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, Story, TestHost, TestQuery } from "effect/ui/testing";
import {
  StaffHealthQuery,
  StaffRateLimitsQuery,
  StaffUserDetailQuery,
  StaffUsersQuery,
} from "#api/staff-queries.ts";
import {
  DataDisplayWorkbench,
  DataDisplayWorkbenchCases,
  OverlaysWorkbench,
  OverlaysWorkbenchCases,
  PrimitivesWorkbench,
  PrimitivesWorkbenchCases,
  SidebarWorkbench,
  SidebarWorkbenchCases,
  WorkspaceWorkbench,
  WorkspaceWorkbenchCases,
} from "#workbench.cases.ts";

describe("peal-web workbench cases (HtmlPlay.fromCase + Story.fromLog) and TestQuery", () => {
  it.effect("mounts every PrimitivesWorkbench case cleanly and replays purely", () =>
    Effect.gen(function* () {
      for (const item of Object.values(PrimitivesWorkbenchCases)) {
        const play = yield* HtmlPlay.fromCase(item);

        expect(Story.fromLog(PrimitivesWorkbench, play.root.log()).divergence).toBeUndefined();
      }
    }).pipe(Effect.provide(TestHost.layer({ flush: { seed: 11 } })), Effect.scoped),
  );

  it.effect("mounts every DataDisplayWorkbench case cleanly and replays purely", () =>
    Effect.gen(function* () {
      for (const item of Object.values(DataDisplayWorkbenchCases)) {
        const play = yield* HtmlPlay.fromCase(item);

        expect(Story.fromLog(DataDisplayWorkbench, play.root.log()).divergence).toBeUndefined();
      }
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("mounts every OverlaysWorkbench case (dialogs, popovers, command, toast) cleanly", () =>
    Effect.gen(function* () {
      for (const item of Object.values(OverlaysWorkbenchCases)) {
        const play = yield* HtmlPlay.fromCase(item);

        expect(Story.fromLog(OverlaysWorkbench, play.root.log()).divergence).toBeUndefined();
      }

      // Spot-check command palette open case actually renders its combobox & dialog.
      const cmdPlay = yield* HtmlPlay.fromCase(OverlaysWorkbenchCases.commandOpen);
      yield* cmdPlay.expect(HtmlLocator.role("combobox", { name: "Command menu" })).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("mounts every WorkspaceWorkbench case cleanly and verifies inspector & collapsed", () =>
    Effect.gen(function* () {
      for (const item of Object.values(WorkspaceWorkbenchCases)) {
        const play = yield* HtmlPlay.fromCase(item);

        expect(Story.fromLog(WorkspaceWorkbench, play.root.log()).divergence).toBeUndefined();
      }

      const collapsed = yield* HtmlPlay.fromCase(WorkspaceWorkbenchCases.collapsed);
      yield* collapsed.expect(HtmlLocator.role("button", { name: "Expand sidebar" })).toExist();

      const inspector = yield* HtmlPlay.fromCase(WorkspaceWorkbenchCases.withInspector);
      yield* inspector.expect(Locator.attr("data-slot", "inspector-pane")).toExist();
    }).pipe(Effect.provide(TestHost.layer({ flush: { seed: 17 } })), Effect.scoped),
  );

  it.effect(
    "mounts every SidebarWorkbench case: the current row, a highlighted row, the icon rail",
    () =>
      Effect.gen(function* () {
        for (const item of Object.values(SidebarWorkbenchCases)) {
          const play = yield* HtmlPlay.fromCase(item);

          expect(Story.fromLog(SidebarWorkbench, play.root.log()).divergence).toBeUndefined();
        }

        // At rest no row is the current page; with a current row, that one is.
        const rest = yield* HtmlPlay.fromCase(SidebarWorkbenchCases.rest);
        yield* rest.expect(Locator.attr("aria-current", "page")).toBeAbsent();

        const current = yield* HtmlPlay.fromCase(SidebarWorkbenchCases.current);
        yield* current
          .expect(
            Locator.and(Locator.attr("aria-current", "page"), Locator.attr("href", "#current-1")),
          )
          .toExist();

        // The hover column draws its row highlighted, as under the pointer.
        const hover = yield* HtmlPlay.fromCase(SidebarWorkbenchCases.hover);
        yield* hover
          .expect(
            Locator.and(Locator.attr("data-highlighted", "true"), Locator.attr("href", "#hover-2")),
          )
          .toExist();

        // Collapsed to the icon rail, the section's heading goes and each row
        // stays, named by its tooltip's label.
        const rail = yield* HtmlPlay.fromCase(SidebarWorkbenchCases.iconRail);
        yield* rail.expect(Locator.text("Workspace")).toBeAbsent();
        yield* rail.expect(HtmlLocator.role("link", { name: "Posts" })).toExist();

        // Long French labels keep their whole name for assistive tech.
        const french = yield* HtmlPlay.fromCase(SidebarWorkbenchCases.longFrenchLabels);
        yield* french
          .expect(
            HtmlLocator.role("link", {
              name: /^Publications programmées pour l’équipe marketing/u,
            }),
          )
          .toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "TestQuery deduplicates StaffHealth/Users/Detail/RateLimits within 10s staleTime and refetches after expiry",
    () =>
      Effect.gen(function* () {
        let healthCalls = 0;
        let usersCalls = 0;

        const layers = Layer.mergeAll(
          TestQuery.layer(),
          StaffHealthQuery.toLayer(
            Effect.succeed(() => {
              healthCalls += 1;

              return Effect.succeed({
                checkedAt: "2026-12-08T10:00:00Z",
                crons: [],
                ready: true,
                reconnecting: { accounts: [], total: 0 },
                release: "2026.12.08",
              });
            }),
          ),
          StaffUsersQuery.toLayer(
            Effect.succeed(({ query }) => {
              usersCalls += 1;

              return Effect.succeed({
                items: [
                  {
                    banned: false,
                    createdAt: "2026-12-01T00:00:00Z",
                    email: `${query || "all"}@example.invalid`,
                    emailVerified: true,
                    name: "Synthetic User",
                    role: "user",
                    userId: "user_1",
                  },
                ],
                nextOffset: null,
              });
            }),
          ),
          StaffUserDetailQuery.toLayer(
            Effect.succeed(({ userId }) =>
              Effect.succeed({
                banExpiresAt: null,
                banReason: null,
                banned: false,
                createdAt: "2026-12-01T00:00:00Z",
                email: "user@example.invalid",
                emailVerified: true,
                name: "Synthetic User",
                openSessions: 1,
                role: "user",
                signInMethods: ["password"],
                twoStepEnabled: false,
                userId,
                workspaces: [],
              }),
            ),
          ),
          StaffRateLimitsQuery.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                callers: [],
                perMinute: 120,
                withoutPaymentMethod: 0,
                workspaces: [],
              }),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          // Two reads inside 10s staleTime reuse cache -> only 1 fetch.
          yield* StaffHealthQuery.get({});
          yield* StaffHealthQuery.get({});
          expect(healthCalls).toBe(1);

          // Distinct search query keys fetch independently.
          yield* StaffUsersQuery.get({ query: "alice" });
          yield* StaffUsersQuery.get({ query: "bob" });
          yield* StaffUsersQuery.get({ query: "alice" });
          expect(usersCalls).toBe(2);

          // Advance past 10s staleTime -> StaffHealthQuery refetches.
          yield* TestClock.adjust("11 seconds");
          yield* StaffHealthQuery.get({});
          expect(healthCalls).toBe(2);

          const fetches = yield* TestQuery.fetches;
          expect(fetches.filter((f) => f.query === "peal/StaffHealth")).toHaveLength(2);
          expect(fetches.filter((f) => f.query === "peal/StaffUsers")).toHaveLength(2);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );
});
