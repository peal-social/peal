import * as Context from "effect/Context";
import type { AddressDigest } from "./AddressDigest.id.ts";

/**
 * The digest of the address an `Invite` names, as the server computes it
 * from the plain address the command brings, before the model seals it;
 * `null` when the address did not come plain. Asked on each invitation,
 * never kept apart from the invitation.
 */
export class Addressee extends Context.Service<
  Addressee,
  { readonly digest: AddressDigest | null }
>()("Peal/Access/Addressee") {}
