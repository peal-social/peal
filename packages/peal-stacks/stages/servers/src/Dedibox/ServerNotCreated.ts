import * as Data from "effect/Data";

/** A stack declared a dedicated server instead of looking one up: the stacks never order or install one. */
export class ServerNotCreated extends Data.TaggedError("ServerNotCreated")<{
  readonly hostname: string;
}> {
  override get message() {
    return `Peal's stacks never create a dedicated server (${this.hostname}): look it up with Server.lookup.`;
  }
}
