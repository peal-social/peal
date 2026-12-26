import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { Story } from "effect/ui/testing";
import { resetRuntimeConfig } from "../src/api/PealBackendClient.ts";
import { App, AppMessage } from "../src/App.ts";
import {
  hydrateAuthenticatedBundle,
  HydrateWorkspaceCommand,
  LoadBrowserSessionCommand,
} from "../src/app/AppCommands.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import {
  clearPersistedSessionScope,
  saveDefaultWorkspaceSlug,
  savePersistedSessionScope,
} from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import { makeInitialWorkspaceSnapshot } from "../src/state/WorkspaceData.ts";
import { liveBrowser } from "./live-browser.ts";

const USER_ID = "usr_maya";

interface ServedWorkspace {
  readonly id: string;
  /** The reads that fail, by view name. */
  readonly failing?: readonly string[];
  readonly slug: string;
}

const alpha: ServedWorkspace = { id: "ws_a", slug: "alpha" };
const beta: ServedWorkspace = { id: "ws_b", slug: "beta" };
const gamma: ServedWorkspace = { id: "ws_c", slug: "gamma" };

const RpcLine = Schema.fromJsonString(
  Schema.Struct({
    _tag: Schema.String,
    headers: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
    id: Schema.Union([Schema.String, Schema.Finite]),
    tag: Schema.String,
  }),
);

const json = (serialized: string, status = 200): Response =>
  new Response(serialized, {
    headers: { "content-type": "application/json" },
    status,
  });

const HydrateWorkspaceArgs = Schema.Struct({
  billingEnabled: Schema.Boolean,
  userEmail: Schema.String,
  userId: Schema.String,
  userName: Schema.String,
  userTwoFactorEnabled: Schema.Boolean,
  workspaceId: Schema.String,
  workspaceName: Schema.String,
  workspaceSlug: Schema.String,
});

/** Answers like the API for one signed-in person, and records which workspace each view was read for. */
class FakeApi {
  readonly reads: { readonly view: string; readonly workspaceId: string }[] = [];
  rpcRequests = 0;
  isRpcDown = false;
  workspaces: readonly ServedWorkspace[];

  constructor(workspaces: readonly ServedWorkspace[]) {
    this.workspaces = workspaces;
  }

  /** The workspaces whose posts were read, in order: only a full load reads those. */
  get loadedInFull(): readonly string[] {
    return this.reads
      .filter(({ view }) => view === "WorkspacePosts")
      .map((read) => read.workspaceId);
  }

  /** Every workspace ID ever sent to `/rpc`. */
  get touchedWorkspaceIds(): readonly string[] {
    return [...new Set(this.reads.map((read) => read.workspaceId))];
  }

  reset(): void {
    this.reads.length = 0;
    this.rpcRequests = 0;
  }

  readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    if (pathname === "/api/config") {
      return json(
        JSON.stringify({
          apiUrl: "https://api.peal.example",
          appUrl: "https://app.peal.example",
          billingEnabled: false,
          posthogHost: "https://eu.i.posthog.com",
          posthogProxyPath: "/api/telemetry/ph",
          posthogPublicKey: null,
          providers: { github: false, google: false, saml: false },
        }),
      );
    }
    if (pathname === "/api/session") {
      return json(
        JSON.stringify({
          authenticated: true,
          linkedProviders: [],
          user: {
            email: "maya@northstar.example",
            id: USER_ID,
            name: "Maya Chen",
            twoFactorEnabled: false,
          },
          workspaces: this.workspaces.map(({ id }) => ({ id, role: "owner" })),
        }),
      );
    }
    if (pathname.startsWith("/rpc")) {
      this.rpcRequests += 1;

      return this.isRpcDown
        ? Promise.reject(new TypeError("Failed to fetch"))
        : this.answerRpc(await request.text());
    }

    return json("{}", 404);
  };

  private answerRpc(body: string): Response {
    const answers = body
      .split("\n")
      .flatMap((line) => Option.toArray(Schema.decodeOption(RpcLine)(line)))
      .map(({ headers, id, tag }) => {
        const view = tag.split(".")[0] ?? tag;
        const workspaceId = new Map(headers).get("x-peal-workspace-id") ?? "";
        this.reads.push({ view, workspaceId });

        return JSON.stringify({
          _tag: "Exit",
          exit: this.exitOf(workspaceId, view),
          requestId: id,
        });
      });

    return new Response(`${answers.join("\n")}\n`, {
      headers: { "content-type": "application/ndjson" },
    });
  }

  private exitOf(workspaceId: string, view: string) {
    const workspace = this.workspaces.find(({ id }) => id === workspaceId);
    if (workspace === undefined || workspace.failing?.includes(view) === true) {
      return {
        _tag: "Failure",
        cause: { _tag: "Fail", error: { _tag: "Forbidden", reason: "Not yours" } },
      };
    }
    if (view !== "WorkspaceMembers") {
      return { _tag: "Success", value: null };
    }

    return {
      _tag: "Success",
      value: {
        erased: false,
        invitations: {},
        members: { [USER_ID]: "owner" },
        name: `Team ${workspace.slug}`,
        slug: workspace.slug,
        timeZone: "UTC",
      },
    };
  }
}

const serve = (api: FakeApi) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const original = globalThis.fetch;
      globalThis.fetch = Object.assign(api.fetch, original);
      resetRuntimeConfig();

      return original;
    }),
    (original) =>
      Effect.sync(() => {
        globalThis.fetch = original;
        resetRuntimeConfig();
      }),
  );

/**
 * Opens the page at `path` as a browser does, up to the point where everything it loads by itself has
 * arrived, and returns the story plus any follow-up `HydrateWorkspace` command count.
 */
const openPage = (path: string) =>
  Effect.gen(function* () {
    const story = Story.start(App, { route: Option.getOrThrow(AppRoute.parse(path)) });
    story.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
    const bundle = yield* Effect.promise(() => hydrateAuthenticatedBundle());
    story.resolve(LoadBrowserSessionCommand.make({}), bundle);

    const reload = story.pending.find(({ command }) => command.name === "HydrateWorkspace");
    let followUpHydrations = 0;
    if (reload !== undefined && Predicate.isTagged(reload.command, "Effect")) {
      followUpHydrations += 1;
      const decoded = Schema.decodeUnknownOption(HydrateWorkspaceArgs)(reload.command.args);
      if (Option.isSome(decoded)) {
        const cmd = HydrateWorkspaceCommand.make(decoded.value);
        if (Predicate.isTagged(cmd, "Effect")) {
          yield* cmd.effect;
        }
      }
    }

    return { followUpHydrations, model: story.model, story };
  });

const publishPath = (address: string): string => `/${address}/publish`;

describe("boot workspace hydration", () => {
  const workspaces = [alpha, beta, gamma];

  for (const [position, opened] of [
    ["first", alpha],
    ["second", beta],
    ["last", gamma],
  ] as const) {
    it.effect(
      `deep-linking to the ${position} workspace by ID or slug hydrates only that workspace`,
      () =>
        Effect.gen(function* () {
          const api = new FakeApi(workspaces);
          yield* serve(api);

          for (const address of [opened.id, opened.slug]) {
            yield* liveBrowser(publishPath(address));
            const { followUpHydrations, model } = yield* openPage(publishPath(address));

            assert.strictEqual(model.snapshot.activeWorkspaceId, opened.id, address);
            assert.strictEqual(followUpHydrations, 0, address);
            assert.deepStrictEqual(api.loadedInFull, [opened.id], address);
            assert.deepStrictEqual(
              model.snapshot.workspaces.map(({ slug }) => slug),
              ["alpha", "beta", "gamma"],
              address,
            );
            api.reset();
          }
        }),
    );
  }

  it.effect("opening root / hydrates only the saved default workspace (by slug or ID)", () =>
    Effect.gen(function* () {
      const api = new FakeApi(workspaces);
      yield* serve(api);

      for (const savedDefault of [gamma.slug, gamma.id]) {
        yield* liveBrowser("/");
        saveDefaultWorkspaceSlug(savedDefault);
        const { followUpHydrations, model } = yield* openPage("/");

        assert.strictEqual(model.snapshot.activeWorkspaceId, gamma.id, savedDefault);
        assert.strictEqual(followUpHydrations, 0, savedDefault);
        assert.deepStrictEqual(api.loadedInFull, [gamma.id], savedDefault);
        api.reset();
      }
    }),
  );

  it.effect(
    "opening root / with a persisted same-user last-used workspace hydrates only that workspace",
    () =>
      Effect.gen(function* () {
        const api = new FakeApi(workspaces);
        yield* serve(api);

        yield* liveBrowser("/");
        savePersistedSessionScope(USER_ID, gamma.id);
        const { followUpHydrations, model } = yield* openPage("/");

        assert.strictEqual(model.snapshot.activeWorkspaceId, gamma.id);
        assert.strictEqual(followUpHydrations, 0);
        assert.deepStrictEqual(api.loadedInFull, [gamma.id]);
        assert.strictEqual(api.rpcRequests, 1);
      }),
  );

  it.effect("ignores a persisted session scope belonging to a different user", () =>
    Effect.gen(function* () {
      const api = new FakeApi(workspaces);
      yield* serve(api);

      yield* liveBrowser("/");
      savePersistedSessionScope("usr_someone_else", gamma.id);
      const { followUpHydrations, model } = yield* openPage("/");

      assert.strictEqual(model.snapshot.activeWorkspaceId, alpha.id);
      assert.strictEqual(followUpHydrations, 0);
      assert.deepStrictEqual(api.loadedInFull, [alpha.id]);
    }),
  );

  it.effect(
    "deep-linking to an unknown or unauthorized workspace safely falls back without probing it",
    () =>
      Effect.gen(function* () {
        const api = new FakeApi(workspaces);
        yield* serve(api);

        // 1. With no saved default or session scope, falls back to workspaces[0].
        yield* liveBrowser("/ws_unauthorized/publish");
        const first = yield* openPage("/ws_unauthorized/publish");
        assert.strictEqual(first.model.snapshot.activeWorkspaceId, alpha.id);
        assert.strictEqual(first.followUpHydrations, 0);
        assert.deepStrictEqual(api.loadedInFull, [alpha.id]);
        assert.notInclude(api.touchedWorkspaceIds, "ws_unauthorized");
        api.reset();

        // 2. With a saved default workspace, falls back to the saved default.
        yield* liveBrowser("/ws_unauthorized/publish");
        saveDefaultWorkspaceSlug(gamma.slug);
        const second = yield* openPage("/ws_unauthorized/publish");
        assert.strictEqual(second.model.snapshot.activeWorkspaceId, gamma.id);
        assert.strictEqual(second.followUpHydrations, 0);
        assert.deepStrictEqual(api.loadedInFull, [gamma.id]);
        assert.notInclude(api.touchedWorkspaceIds, "ws_unauthorized");
        api.reset();

        // 3. With a persisted same-user last-used workspace, falls back to it.
        yield* liveBrowser("/stranger-slug/publish");
        clearPersistedSessionScope();
        savePersistedSessionScope(USER_ID, beta.id);
        const third = yield* openPage("/stranger-slug/publish");
        assert.strictEqual(third.model.snapshot.activeWorkspaceId, beta.id);
        assert.strictEqual(third.followUpHydrations, 0);
        assert.deepStrictEqual(api.loadedInFull, [beta.id]);
        assert.notInclude(api.touchedWorkspaceIds, "stranger-slug");
      }),
  );

  it.effect("hydrates a single-workspace user in one RPC batch", () =>
    Effect.gen(function* () {
      const api = new FakeApi([alpha]);
      yield* serve(api);

      yield* liveBrowser(publishPath(alpha.slug));
      const { followUpHydrations, model } = yield* openPage(publishPath(alpha.slug));

      assert.strictEqual(model.snapshot.activeWorkspaceId, alpha.id);
      assert.strictEqual(followUpHydrations, 0);
      assert.deepStrictEqual(api.loadedInFull, [alpha.id]);
      assert.strictEqual(api.rpcRequests, 1);
    }),
  );

  it.effect(
    "hydrates another workspace cleanly when switching to it after booting into workspace[1]",
    () =>
      Effect.gen(function* () {
        const api = new FakeApi(workspaces);
        yield* serve(api);

        yield* liveBrowser(publishPath(beta.slug));
        const { model, story } = yield* openPage(publishPath(beta.slug));
        assert.strictEqual(model.snapshot.activeWorkspaceId, beta.id);
        assert.deepStrictEqual(api.loadedInFull, [beta.id]);
        assert.isTrue(model.snapshot.workspaces.find((ws) => ws.id === alpha.id)?.summaryOnly);
        assert.isFalse(model.snapshot.workspaces.find((ws) => ws.id === beta.id)?.summaryOnly);

        api.reset();
        story.loaded("persistedWorkspace", model.snapshot);
        story.send(AppMessage.SelectedWorkspace({ workspaceId: alpha.id }));
        story.resolve(
          AppNavigation.Publish.push({
            params: { workspace: alpha.slug },
            search: { view: "list" },
          }),
          "navigated",
        );

        const switchHydration = story.pending.find(
          ({ command }) => command.name === "HydrateWorkspace",
        );
        assert.isDefined(switchHydration);
        if (
          switchHydration !== undefined &&
          Predicate.isTagged(switchHydration.command, "Effect")
        ) {
          const decoded = Schema.decodeUnknownOption(HydrateWorkspaceArgs)(
            switchHydration.command.args,
          );
          if (Option.isSome(decoded)) {
            const cmd = HydrateWorkspaceCommand.make(decoded.value);
            if (Predicate.isTagged(cmd, "Effect")) {
              yield* cmd.effect;
            }
          }
        }

        assert.deepStrictEqual(api.loadedInFull, [alpha.id]);
        const alphaBefore = story.model.snapshot.workspaces.find((ws) => ws.id === alpha.id);
        assert.isDefined(alphaBefore);
        story.loaded("persistedWorkspace", story.model.snapshot);
        story.resolve(HydrateWorkspaceCommand, {
          error: null,
          failedSections: [],
          loadedSections: ["members", "posts", "connections"],
          workspace: {
            ...alphaBefore,
            postsSynced: true,
            summaryOnly: false,
          },
        });
        assert.strictEqual(story.model.snapshot.activeWorkspaceId, alpha.id);
        assert.isFalse(
          story.model.snapshot.workspaces.find((ws) => ws.id === alpha.id)?.summaryOnly,
        );
      }),
  );

  it.effect("disambiguates duplicate slugs consistently with workspaceAddressOf", () =>
    Effect.gen(function* () {
      const dupFirst: ServedWorkspace = { id: "ws_dup_1", slug: "shared" };
      const dupSecond: ServedWorkspace = { id: "ws_dup_2", slug: "shared" };
      const api = new FakeApi([dupFirst, dupSecond]);
      yield* serve(api);

      yield* liveBrowser(publishPath("shared"));
      const bySlug = yield* openPage(publishPath("shared"));
      assert.strictEqual(bySlug.model.snapshot.activeWorkspaceId, dupFirst.id);
      assert.deepStrictEqual(api.loadedInFull, [dupFirst.id]);
      api.reset();

      yield* liveBrowser(publishPath(dupSecond.id));
      const byId = yield* openPage(publishPath(dupSecond.id));
      assert.strictEqual(byId.model.snapshot.activeWorkspaceId, dupSecond.id);
      assert.deepStrictEqual(api.loadedInFull, [dupSecond.id]);
    }),
  );

  it.effect("retries only the targeted workspace when its core boot read fails", () =>
    Effect.gen(function* () {
      const api = new FakeApi([alpha, { ...beta, failing: ["WorkspacePosts"] }, gamma]);
      yield* serve(api);

      yield* liveBrowser(publishPath(beta.slug));
      const { followUpHydrations, model } = yield* openPage(publishPath(beta.slug));

      assert.strictEqual(model.snapshot.activeWorkspaceId, beta.id);
      assert.strictEqual(followUpHydrations, 1);
      // Both the initial boot attempt and the follow-up retry target beta only — never alpha.
      assert.deepStrictEqual(api.loadedInFull, [beta.id, beta.id]);
    }),
  );
});
