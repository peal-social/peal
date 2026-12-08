import { assert, describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { Command, Query, UiSchema } from "effect/ui";
import { Html, HtmlFiles } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { exportUrl } from "#analytics/atoms.ts";
import {
  DownloadExportCommand,
  downloadExportEffect,
  ExportOutcomeSchema,
  fileNameOf,
} from "#analytics/export-download.ts";

const makeTestFilesLayer = () => {
  const saved: File[] = [];

  return {
    layer: Layer.succeed(HtmlFiles.Files, {
      download: (file) =>
        Effect.sync(() => {
          saved.push(file);
        }),
      pick: () => Effect.never,
    }),
    saved,
  };
};

describe(exportUrl, () => {
  it("names the range and the file, never the workspace", () => {
    const url = new URL(
      exportUrl("posts", {
        from: "2026-11-01",
        to: "2026-11-07",
      }),
      "https://app.peal.example",
    );

    expect(url.pathname).toBe("/api/v1/analytics/export");
    expect(Object.fromEntries(url.searchParams)).toStrictEqual({
      format: "csv",
      from: "2026-11-01",
      kind: "posts",
      to: "2026-11-07",
    });
  });

  it("supports ndjson format alongside csv", () => {
    const url = new URL(
      exportUrl(
        "days",
        {
          from: "2026-11-01",
          to: "2026-11-07",
        },
        "ndjson",
      ),
      "https://app.peal.example",
    );

    expect(url.pathname).toBe("/api/v1/analytics/export");
    expect(Object.fromEntries(url.searchParams)).toStrictEqual({
      format: "ndjson",
      from: "2026-11-01",
      kind: "days",
      to: "2026-11-07",
    });
  });
});

describe(fileNameOf, () => {
  it("reads the name the server gives", () => {
    expect(fileNameOf('attachment; filename="peal-analytics-posts.csv"')).toBe(
      "peal-analytics-posts.csv",
    );
  });
});

const mockClientLayer = (respond: (request: Request) => Response) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((req, url) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(req, respond(new Request(url, { headers: req.headers }))),
      ),
    ).pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl("http://app.test"))),
  );

describe("downloadExportEffect & DownloadExportCommand", () => {
  it.effect("downloads a File via HtmlFiles.download using Content-Disposition filename", () => {
    const files = makeTestFilesLayer();

    return Effect.gen(function* () {
      const outcome = yield* downloadExportEffect({
        fallbackName: "fallback.csv",
        url: "/api/v1/analytics/export?kind=posts",
        workspaceId: "ws_analytics_1",
      });

      assert.strictEqual(outcome, "File");
      assert.strictEqual(files.saved.length, 1);
      assert.strictEqual(files.saved[0]?.name, "peal-analytics-posts.csv");
      assert.strictEqual(
        yield* Effect.promise(() => files.saved[0]!.text()),
        "post,likes\np1,12\n",
      );
    }).pipe(
      Effect.provide(
        Layer.merge(
          files.layer,
          mockClientLayer((req) => {
            assert.strictEqual(req.headers.get("peal-workspace"), "ws_analytics_1");

            return new Response("post,likes\np1,12\n", {
              headers: {
                "content-disposition": 'attachment; filename="peal-analytics-posts.csv"',
                "content-type": "text/csv; charset=utf-8",
              },
            });
          }),
        ),
      ),
    );
  });

  it.effect("falls back to fallbackName and skips download on refusal", () => {
    const files = makeTestFilesLayer();

    return Effect.gen(function* () {
      const fallbackOutcome = yield* downloadExportEffect({
        fallbackName: "analytics-fallback.csv",
        url: "/api/v1/analytics/export?kind=days",
        workspaceId: "ws_analytics_2",
      }).pipe(
        Effect.provide(
          mockClientLayer(
            () => new Response("day,views\n", { headers: { "content-type": "text/csv" } }),
          ),
        ),
      );

      assert.strictEqual(fallbackOutcome, "File");

      const refusedOutcome = yield* downloadExportEffect({
        fallbackName: "never.csv",
        url: "/api/v1/analytics/export?kind=days",
        workspaceId: "ws_analytics_2",
      }).pipe(
        Effect.provide(
          mockClientLayer(() => Response.json({ code: "MissingPermission" }, { status: 403 })),
        ),
      );

      assert.strictEqual(refusedOutcome, "Refused");
      assert.strictEqual(files.saved.length, 1);
      assert.strictEqual(files.saved[0]?.name, "analytics-fallback.csv");
    }).pipe(Effect.provide(files.layer));
  });

  it.effect("runs DownloadExportCommand inside an Effect UI component wired to HttpClient", () => {
    const files = makeTestFilesLayer();

    return Effect.gen(function* () {
      const Msg = UiSchema.TaggedEnum({
        Clicked: {},
        Done: { outcome: ExportOutcomeSchema },
      });

      const ExportButton = Html.component({
        message: Msg,
        model: Schema.NullOr(ExportOutcomeSchema),
        name: "TestExportButton",
      }).make({
        init: () => null,
        update: {
          Clicked: ($) =>
            $.run(
              DownloadExportCommand.make({
                fallbackName: "cmd.csv",
                url: "/api/v1/analytics/export?kind=posts",
                workspaceId: "ws_cmd",
              }).pipe(Command.map((outcome) => Msg.Done({ outcome }))),
            ),
          Done: (_, { outcome }) => outcome,
        },
        view: (h, model) => h.button.on("click", () => Msg.Clicked()).children(model ?? "Export"),
      });

      const play = yield* HtmlPlay.make(ExportButton, {});

      yield* play.click(HtmlLocator.role("button", { name: "Export" }));
      yield* play.expect(HtmlLocator.role("button", { name: "SignedOut" })).toExist();
      assert.strictEqual(files.saved.length, 0);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          files.layer,
          DownloadExportCommand.layer.pipe(
            Layer.provide(mockClientLayer(() => new Response(null, { status: 401 }))),
          ),
        ),
      ),
    );
  });
});
