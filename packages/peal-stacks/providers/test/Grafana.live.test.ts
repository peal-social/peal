import { execFileSync } from "node:child_process";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { DataSource, type DataSourceProps } from "../src/Grafana/DataSource.ts";
import { providers } from "../src/Grafana/Providers.ts";
import { engine } from "./Engine.ts";

/** The App stack's Grafana, pinned the same way (`peal-stacks/app/images/grafana.Dockerfile`). */
const image =
  "grafana/grafana:13.3.1@sha256:0615ec4fbd4072004b7d86b46ded63013a74b7d6eb1119273dd89e8fa25c13cf";

// A made-up password for a container that lives as long as the test.
const password = "synthetic-grafana-password";

const docker = (args: ReadonlyArray<string>) =>
  execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** A throwaway Grafana on a free local port, removed with the scope. */
const grafanaContainer = Effect.acquireRelease(
  Effect.promise(async () => {
    const name = `peal-providers-grafana-${process.pid}`;
    docker(["run", "-d", "--rm", "--name", name, "-e", `GF_SECURITY_ADMIN_PASSWORD=${password}`, "-p", "127.0.0.1::3000", image]);
    const port = docker(["port", name, "3000/tcp"]).split("\n")[0]?.split(":").at(-1);
    const url = `http://127.0.0.1:${port}`;
    for (let tries = 0; tries < 120; tries++) {
      const healthy = await fetch(`${url}/api/health`).then(
        (response) => response.ok,
        () => false,
      );
      if (healthy) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return { name, url };
  }),
  ({ name }) => Effect.sync(() => docker(["rm", "-f", "-v", name])),
);

const live = process.env["PEAL_LIVE_GRAFANA"] === "1";

/** What Grafana's API holds for a uid, read with the admin's password, outside the provider. */
const readLive = (url: string, uid: string) =>
  Effect.promise(() =>
    fetch(`${url}/api/datasources/uid/${uid}`, {
      headers: { authorization: `Basic ${Buffer.from(`admin:${password}`).toString("base64")}` },
    }).then(async (response) => (response.ok ? ((await response.json()) as Record<string, unknown>) : undefined)),
  );

describe.runIf(live)("Grafana.DataSource against a real Grafana", () => {
  it.live(
    "creates, updates, adopts, replaces and deletes data sources",
    () =>
      Effect.gen(function* () {
        const grafana = yield* grafanaContainer;
        const stack = engine(providers(), { stack: "App", stage: "live" });
        const props = (overrides: Partial<DataSourceProps> = {}) =>
          DataSource("Prometheus", {
            grafana: { url: grafana.url, user: "admin", password: Redacted.make(password) },
            uid: "prometheus",
            name: "Prometheus",
            type: "prometheus",
            url: "http://prometheus:9090",
            isDefault: true,
            jsonData: { httpMethod: "POST", exemplarTraceIdDestinations: [{ name: "traceID", datasourceUid: "tempo" }] },
            ...overrides,
          });

        // Create.
        const created = yield* stack.deploy(props());
        const first = yield* readLive(grafana.url, "prometheus");
        assert.strictEqual(first?.["url"], "http://prometheus:9090");
        assert.strictEqual(first?.["isDefault"], true);

        // No change: same version.
        yield* stack.deploy(props());
        assert.strictEqual((yield* readLive(grafana.url, "prometheus"))?.["version"], first?.["version"]);

        // Update in place.
        const updated = yield* stack.deploy(props({ url: "http://prometheus:9091" }));
        assert.strictEqual(updated.id, created.id);
        assert.strictEqual((yield* readLive(grafana.url, "prometheus"))?.["url"], "http://prometheus:9091");

        // Adoption: a lost state finds its own data source again by its marker.
        stack.forget();
        const recovered = yield* stack.deploy(props({ url: "http://prometheus:9091" }));
        assert.strictEqual(recovered.id, created.id);

        // Replace: a new uid, the old one deleted first (names are unique).
        yield* stack.deploy(props({ uid: "metrics" }));
        assert.isUndefined(yield* readLive(grafana.url, "prometheus"));
        assert.strictEqual((yield* readLive(grafana.url, "metrics"))?.["name"], "Prometheus");

        // Delete.
        yield* stack.destroy();
        assert.isUndefined(yield* readLive(grafana.url, "metrics"));
      }).pipe(Effect.scoped),
    180_000,
  );
});
