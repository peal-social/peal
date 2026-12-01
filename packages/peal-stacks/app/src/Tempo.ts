import { Store } from "./Store.ts";

/** Tempo: the traces, searched with TraceQL. */
export const Tempo = Store("Tempo", {
  image: "tempo",
  alias: "tempo",
  data: "/var/tempo",
  healthcheck: ["/tempo", "-health"],
  memory: "tempo",
});
