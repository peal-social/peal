import * as Alchemy from "alchemy";

/** What the App stack gives the stacks after it, and the developer who deployed it. */
export interface AppOutputs {
  /** Where people reach the app: the stage's `PUBLIC_URL`. */
  readonly url: string;
  /** Grafana's address on this machine, or `unpublished` on a server (the tunnel reaches it). */
  readonly grafana: string;
  /** The Api's swarm service, for `docker service` commands. */
  readonly api: string;
  /** Postgres's swarm service. */
  readonly postgres: string;
  /** On a developer's stage: Mailpit's web interface and API. */
  readonly mailpit?: string;
  /** On a developer's stage: Mailpit's SMTP address, for tools on this machine. */
  readonly smtp?: string;
  /** On a developer's stage: the S3 store's address on this machine. */
  readonly storage?: string;
  /** On a developer's stage: the payment provider's mock on this machine. */
  readonly paymentMock?: string;
}

/** The typed handle of the App stack (`yield* App` reads the same stage's outputs). */
export class App extends Alchemy.Stack<App, AppOutputs>()("App") {}
