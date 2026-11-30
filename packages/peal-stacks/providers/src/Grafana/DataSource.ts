import * as Grafana from "@distilled.cloud/grafana";
import { Unowned } from "alchemy/AdoptPolicy";
import { deepEqual, isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import { Stack } from "alchemy/Stack";
import { Stage } from "alchemy/Stage";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import { connect, type GrafanaConnection } from "./Connection.ts";
import type { Providers } from "./Providers.ts";

/** A data source's own settings, as Grafana's plugin for its type reads them. */
export type JsonData = Readonly<Record<string, unknown>>;

export interface DataSourceProps {
  /** The Grafana instance the data source lives in. */
  readonly grafana: GrafanaConnection;
  /**
   * The data source's uid: what dashboards, alert rules and the other data
   * sources name it by. Its identity: changing it replaces the data source.
   */
  readonly uid: string;
  /** Its name in Grafana's lists; unique in the organization. */
  readonly name: string;
  /** The plugin that reads it: `prometheus`, `loki`, `tempo`... */
  readonly type: string;
  /** Where Grafana's server reaches the backend. */
  readonly url: string;
  /** `proxy` (Grafana's server queries it, the default) or `direct` (the browser does). */
  readonly access?: "proxy" | "direct";
  /** Whether panels that name no data source use this one. */
  readonly isDefault?: boolean;
  /** The plugin's settings; links between data sources name each other's uid. */
  readonly jsonData?: JsonData;
}

export interface DataSourceAttributes {
  readonly uid: string;
  /** Grafana's numeric id, which changes when the data source is replaced. */
  readonly id: number;
  readonly name: string;
  readonly type: string;
  readonly url: string;
  readonly access: string;
  readonly isDefault: boolean;
  /** The plugin's settings as Grafana keeps them, without the ownership marker. */
  readonly jsonData: JsonData;
  /** Grafana's version of the data source, raised by every change. */
  readonly version: number;
}

/**
 * A Grafana data source, created and kept in sync through Grafana's HTTP
 * API with `@distilled.cloud/grafana` (`addDataSource`,
 * `getDataSourceByUID`, `updateDataSourceByUID`, `deleteDataSourceByUID`).
 *
 * Grafana has no labels on a data source, so ownership is a marker in its
 * `jsonData` (`alchemyOwner: "<stack>/<stage>/<logical id>"`), a key no
 * plugin reads and no screen shows. A data source with the same uid and
 * another marker, or none, is someone else's: the engine refuses to take
 * it over unless the deploy says `--adopt`. That check needs the instance's
 * address when the deploy plans: where it is an output of the same deploy
 * (a Grafana the stack starts), the engine cannot read first, and a data
 * source of the same uid on that instance is taken over. Such an instance
 * is the stack's own; a data source Grafana provisioned from a file there
 * is read-only and refuses the update (`Forbidden`) until the instance's
 * data is reset.
 *
 * Unlike a provisioned one, a data source made through the API can be
 * edited in Grafana's screens; the next deploy puts it back as declared.
 *
 * @example Prometheus, the default data source, linking exemplars to Tempo
 * ```typescript
 * yield* Grafana.DataSource("Prometheus", {
 *   grafana: { url, user: "admin", password },
 *   uid: "prometheus",
 *   name: "Prometheus",
 *   type: "prometheus",
 *   url: "http://prometheus:9090",
 *   isDefault: true,
 *   jsonData: {
 *     httpMethod: "POST",
 *     exemplarTraceIdDestinations: [{ name: "traceID", datasourceUid: "tempo" }],
 *   },
 * });
 * ```
 */
export type DataSource = Resource<"Grafana.DataSource", DataSourceProps, DataSourceAttributes, never, Providers>;
export const DataSource = Resource<DataSource>("Grafana.DataSource");

const markerKey = "alchemyOwner";

const markerOf = (stack: string, stage: string, id: string) => `${stack}/${stage}/${id}`;

/** What Grafana sends back, without the marker Alchemy added. */
const ownSettings = (jsonData: unknown): JsonData => {
  if (jsonData === null || typeof jsonData !== "object" || Array.isArray(jsonData)) return {};
  const { [markerKey]: _marker, ...rest } = jsonData as Record<string, unknown>;
  return rest;
};

const markerIn = (jsonData: unknown): unknown =>
  jsonData !== null && typeof jsonData === "object" ? (jsonData as Record<string, unknown>)[markerKey] : undefined;

const toAttributes = (live: Grafana.DataSource, uid: string): DataSourceAttributes => ({
  uid: live.uid ?? uid,
  id: live.id ?? 0,
  name: live.name ?? "",
  type: live.type ?? "",
  url: live.url ?? "",
  access: live.access ?? "proxy",
  isDefault: live.isDefault ?? false,
  jsonData: ownSettings(live.jsonData),
  version: live.version ?? 0,
});

// A Grafana the stack has just started may not answer yet: its service is
// running before Grafana listens. Waits on that alone, for up to a minute
// and a half; a refusal fails at once.
const whileStarting = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.retry({
      while: (error) =>
        error._tag === "HttpClientError" || error._tag === "ServiceUnavailable" || error._tag === "BadGateway",
      schedule: Schedule.spaced("2 seconds"),
      times: 45,
    }),
  );

export const DataSourceProvider = () =>
  Provider.succeed(DataSource, {
    stables: ["uid"],

    // Each Grafana is one stack's own instance, reached through props: there
    // is no ambient instance to enumerate.
    list: () => Effect.succeed([]),

    diff: Effect.fn(function* ({ news, output }) {
      if (!isResolved(news)) return undefined;
      // Names are unique in an organization: the old one goes before the new one comes.
      if (output !== undefined && news.uid !== output.uid) return { action: "replace", deleteFirst: true } as const;
      return undefined;
    }),

    read: Effect.fn(function* ({ id, olds, output }) {
      const uid = output?.uid ?? olds?.uid;
      if (uid === undefined || olds === undefined) return undefined;
      const stack = yield* Stack;
      const stage = yield* Stage;
      const live = yield* whileStarting(Grafana.getDataSourceByUID({ uid })).pipe(
        Effect.catchTag("NotFound", () => Effect.undefined),
        Effect.provide(connect(olds.grafana)),
      );
      if (live === undefined) return undefined;
      const attributes = toAttributes(live, uid);
      return markerIn(live.jsonData) === markerOf(stack.name, stage, id) ? attributes : Unowned(attributes);
    }),

    reconcile: Effect.fn(function* ({ id, news }) {
      const stack = yield* Stack;
      const stage = yield* Stage;
      const desired = {
        name: news.name,
        type: news.type,
        url: news.url,
        access: news.access ?? "proxy",
        isDefault: news.isDefault ?? false,
        jsonData: { ...news.jsonData, [markerKey]: markerOf(stack.name, stage, id) },
      };

      return yield* Effect.gen(function* () {
        // Observe: the uid is the identity, so the live data source is found by it.
        const observed = yield* whileStarting(Grafana.getDataSourceByUID({ uid: news.uid })).pipe(
          Effect.catchTag("NotFound", () => Effect.undefined),
        );

        // Ensure: create it with every setting at once.
        const live =
          observed ??
          (yield* Grafana.addDataSource({ uid: news.uid, ...desired }).pipe(
            Effect.flatMap(() => Grafana.getDataSourceByUID({ uid: news.uid })),
          ));

        // Sync: Grafana replaces a data source whole, so one update when any
        // setting drifted, none otherwise.
        const drifted =
          live.name !== desired.name ||
          live.type !== desired.type ||
          live.url !== desired.url ||
          (live.access ?? "proxy") !== desired.access ||
          (live.isDefault ?? false) !== desired.isDefault ||
          !deepEqual(live.jsonData ?? {}, desired.jsonData);
        if (!drifted) return toAttributes(live, news.uid);
        yield* Grafana.updateDataSourceByUID({ uid: news.uid, ...desired, version: live.version });
        return toAttributes(yield* Grafana.getDataSourceByUID({ uid: news.uid }), news.uid);
      }).pipe(Effect.provide(connect(news.grafana)));
    }),

    delete: Effect.fn(function* ({ olds, output }) {
      yield* whileStarting(Grafana.deleteDataSourceByUID({ uid: output.uid })).pipe(
        Effect.catchTag("NotFound", () => Effect.void),
        Effect.provide(connect(olds.grafana)),
      );
    }),
  });
