import { Store } from "./Store.ts";

/** Loki: the logs, each line with its trace id. */
export const Loki = Store("Loki", {
  image: "loki",
  alias: "loki",
  data: "/loki",
  healthcheck: ["/usr/bin/loki", "-health"],
  memory: "loki",
});
