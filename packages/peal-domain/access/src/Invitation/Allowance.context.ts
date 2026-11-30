import * as Context from "effect/Context";

/**
 * How many members the workspace's plan allows, as billing answers it for
 * the workspace a request names: `null` when it allows any number. Asked
 * on each invitation and each acceptance, never kept.
 */
export class Allowance extends Context.Service<Allowance, { readonly members: number | null }>()(
  "Peal/Access/Allowance",
) {}
