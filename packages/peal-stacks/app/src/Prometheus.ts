import { Store } from "./Store.ts";

/** Prometheus: the metrics, written by the collector and by Tempo's metrics generator. */
export const Prometheus = Store("Prometheus", {
  image: "prometheus",
  alias: "prometheus",
  data: "/prometheus",
  healthcheck: ["promtool", "check", "ready"],
  memory: "prometheus",
});
