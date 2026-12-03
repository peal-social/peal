import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Account } from "./Account.aggregate.ts";

/**
 * How an account shows in another model's screen: the name the workspace
 * gave it, else its display name, else its handle; null until the platform
 * told. Internal: no middleware, served in process to the server alone (a
 * review page names the accounts a post goes to). A member reads `Details`.
 */
export class Shown extends Domain.View(
  "Shown",
  {
    from: [Account],
    key: Account,
    state: Schema.Struct({
      handle: Schema.NullOr(Schema.String),
      displayName: Schema.NullOr(Schema.String),
      label: Schema.NullOr(Schema.String),
    }),
    initial: { handle: null, displayName: null, label: null },
    evolve: {
      ProfileReceived: (v, e) => ({ ...v, handle: e.handle, displayName: e.displayName }),
      AccountMovedIn: (_, e) => ({ handle: e.handle, displayName: e.displayName, label: e.label }),
      AccountRenamed: (v, e) => ({ ...v, label: e.label }),
    },
  },
  {
    description:
      "How an account shows: the workspace's name for it, its display name, its handle. In process only.",
  },
) {}

/** The name an account shows under. */
export const shownName = (shown: {
  readonly handle: string | null;
  readonly displayName: string | null;
  readonly label: string | null;
}): string | null => shown.label ?? shown.displayName ?? shown.handle;
