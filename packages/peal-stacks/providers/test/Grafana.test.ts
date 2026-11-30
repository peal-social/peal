import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { DataSource, type DataSourceProps } from "../src/Grafana/DataSource.ts";
import { providers } from "../src/Grafana/Providers.ts";
import { engine } from "./Engine.ts";
import { type Answer, fakeApi, type Received } from "./FakeApi.ts";

// A made-up admin password for a Grafana that exists only in this test.
const password = "synthetic-grafana-password";
const basic = `Basic ${Buffer.from(`admin:${password}`).toString("base64")}`;

/** Grafana's data source API, in memory, signed in to with the admin's password. */
const fakeGrafana = () => {
  const sources = new Map<string, Record<string, unknown>>();
  let next = 0;
  const handle = ({ method, path, headers, body }: Received): Answer => {
    if (headers.authorization !== basic) return { status: 401, body: { message: "Unauthorized" } };
    const input = (body ?? {}) as Record<string, unknown>;
    const [, api, collection, by, uid] = path.split("?")[0]?.split("/") ?? [];
    if (api !== "api" || collection !== "datasources") return { status: 404, body: { message: "Not found" } };
    if (by === undefined && method === "POST") {
      const row: Record<string, unknown> = { ...input, id: ++next, version: 1, orgId: 1, readOnly: false };
      if ([...sources.values()].some((source) => source["name"] === input["name"])) {
        return { status: 409, body: { message: "data source with the same name already exists" } };
      }
      sources.set(String(input["uid"]), row);
      return { status: 200, body: { datasource: row, id: row["id"], message: "Datasource added", name: row["name"] } };
    }
    const row = uid === undefined ? undefined : sources.get(uid);
    if (row === undefined) return { status: 404, body: { message: "Data source not found" } };
    if (method === "GET") return { status: 200, body: row };
    if (method === "PUT") {
      const updated: Record<string, unknown> = { ...input, uid, id: row["id"], version: Number(row["version"]) + 1, orgId: 1 };
      sources.set(String(uid), updated);
      return { status: 200, body: { datasource: updated, id: updated["id"], message: "Datasource updated", name: updated["name"] } };
    }
    if (method === "DELETE") {
      sources.delete(String(uid));
      return { status: 200, body: { message: "Data source deleted" } };
    }
    return { status: 405, body: { message: "Method not allowed" } };
  };
  return { sources, handle };
};

const setup = Effect.gen(function* () {
  const grafana = fakeGrafana();
  const api = yield* fakeApi(grafana.handle);
  const stack = engine(providers(), { stack: "App", stage: "test" });
  const prometheus = (overrides: Partial<DataSourceProps> = {}) =>
    DataSource("Prometheus", {
      grafana: { url: api.url, user: "admin", password: Redacted.make(password) },
      uid: "prometheus",
      name: "Prometheus",
      type: "prometheus",
      url: "http://prometheus:9090",
      isDefault: true,
      jsonData: { httpMethod: "POST" },
      ...overrides,
    });
  return { grafana, api, stack, prometheus };
});

const writes = (received: ReadonlyArray<Received>) => received.filter((request) => request.method !== "GET").length;

describe("Grafana.DataSource", () => {
  it.live("creates, leaves alone, updates and deletes a data source", () =>
    Effect.gen(function* () {
      const { grafana, api, stack, prometheus } = yield* setup;
      const created = yield* stack.deploy(prometheus());
      const live = grafana.sources.get("prometheus");
      assert.strictEqual(live?.["url"], "http://prometheus:9090");
      assert.deepStrictEqual(live?.["jsonData"], { httpMethod: "POST", alchemyOwner: "App/test/Prometheus" });
      // The marker stays out of what the stack reads.
      assert.deepStrictEqual<unknown>(created.jsonData, { httpMethod: "POST" });

      const before = writes(api.received);
      yield* stack.deploy(prometheus());
      assert.strictEqual(writes(api.received), before);

      const updated = yield* stack.deploy(prometheus({ url: "http://prometheus:9091" }));
      assert.strictEqual(updated.id, created.id);
      assert.strictEqual(updated.url, "http://prometheus:9091");
      assert.strictEqual(grafana.sources.get("prometheus")?.["version"], 2);

      yield* stack.destroy();
      assert.strictEqual(grafana.sources.size, 0);
    }).pipe(Effect.scoped),
  );

  it.live("replaces a data source whose uid changes", () =>
    Effect.gen(function* () {
      const { grafana, stack, prometheus } = yield* setup;
      yield* stack.deploy(prometheus());
      yield* stack.deploy(prometheus({ uid: "metrics" }));
      assert.deepStrictEqual([...grafana.sources.keys()], ["metrics"]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
  );

  it.live("refuses a data source someone else made unless adopted, then takes it over", () =>
    Effect.gen(function* () {
      const { grafana, stack, prometheus } = yield* setup;
      grafana.sources.set("prometheus", {
        uid: "prometheus",
        id: 99,
        version: 7,
        name: "Prometheus",
        type: "prometheus",
        url: "http://elsewhere:9090",
        jsonData: {},
      });
      const refused = yield* stack.deploy(prometheus()).pipe(Effect.flip);
      assert.include(JSON.stringify(refused), "OwnedBySomeoneElse");
      assert.strictEqual(grafana.sources.get("prometheus")?.["url"], "http://elsewhere:9090");

      const adopted = yield* stack.deploy(prometheus(), { adopt: true });
      assert.strictEqual(adopted.id, 99);
      assert.strictEqual(grafana.sources.get("prometheus")?.["url"], "http://prometheus:9090");
      assert.deepStrictEqual(grafana.sources.get("prometheus")?.["jsonData"], {
        httpMethod: "POST",
        alchemyOwner: "App/test/Prometheus",
      });

      // Its own again: a state lost after that is recovered without --adopt.
      stack.forget();
      const recovered = yield* stack.deploy(prometheus());
      assert.strictEqual(recovered.id, 99);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
  );

  it.live("deletes a data source already gone without failing", () =>
    Effect.gen(function* () {
      const { grafana, stack, prometheus } = yield* setup;
      yield* stack.deploy(prometheus());
      grafana.sources.clear();
      yield* stack.destroy();
      assert.deepStrictEqual(stack.resources(), []);
    }).pipe(Effect.scoped),
  );
});
