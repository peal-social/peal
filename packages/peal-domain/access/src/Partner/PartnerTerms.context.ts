import * as Context from "effect/Context";

/**
 * What this server lets a workspace's people do with partner accounts:
 * open one themselves (`selfService`, `PEAL_PARTNER_SELF_SERVICE`), or
 * only ask the operator, whose staff open it. Asked on each request, never
 * kept.
 */
export class PartnerTerms extends Context.Service<
  PartnerTerms,
  { readonly selfService: boolean }
>()("Peal/Access/PartnerTerms") {}
