import * as Alchemy from "alchemy";

/** What the App stack gives the stacks after it. */
export interface AppOutputs {
  /** The Api service's address: every route of the server. */
  readonly url: string;
  /** Grafana's address. */
  readonly grafana: string;
  /** The Api's swarm service, for `docker service` commands. */
  readonly api: string;
  /** Postgres's swarm service. */
  readonly postgres: string;
}

/** The typed handle of the App stack (`yield* App` reads the same stage's outputs). */
export class App extends Alchemy.Stack<App, AppOutputs>()("App") {}
