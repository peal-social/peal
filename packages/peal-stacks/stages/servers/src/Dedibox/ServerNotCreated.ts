import * as Schema from "effect/Schema";

/** A stack declared a dedicated server instead of looking one up: the stacks never order or install one. */
export class ServerNotCreated extends Schema.TaggedError<
  ServerNotCreated,
  { readonly brand: unique symbol }
>()("ServerNotCreated", {
  hostname: Schema.String,
}) {
  override get message() {
    return `Peal's stacks never create a dedicated server (${this.hostname}): look it up with Server.lookup.`;
  }
}
