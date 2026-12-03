import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ImpersonationRefused } from "../ImpersonationRefused.rejection.ts";
import { AddressProblem } from "./Address.ts";
import { ProviderId } from "./Catalogue.ts";

/** The address is not one a provider is reached at. */
export class AddressRejected extends Domain.Rejection(
  "AddressRejected",
  { problem: AddressProblem },
  {
    httpApiStatus: 422,
    description:
      "The provider's address is refused: HTTPS on the default port, no credentials, query or fragment.",
  },
) {}

/**
 * No key was given, and the workspace holds none for this provider at this
 * exact address: a key is never sent to an address it was not typed for.
 */
export class KeyRequired extends Domain.Rejection(
  "KeyRequired",
  {},
  { httpApiStatus: 422, description: "Give the provider's key: none is kept for this address." },
) {}

/** The workspace connected a provider, at an address, with the key the store holds as `keyGeneration`. */
export class ProviderConnected extends Domain.Event("ProviderConnected", {
  provider: ProviderId,
  address: Schema.String,
  keyGeneration: Schema.Int,
}) {}

/**
 * Connect one of the workspace's own providers, or change its address or
 * key. The key never reaches the model: the server seals it in the key
 * store, for the workspace, the provider and the exact address, under the
 * store's next generation, then sends this command with that generation.
 * With no new key (`keyGeneration` null), the key kept stays only while the
 * address stays exactly the same. The server checks the address with its
 * outbound guard before sending, and never calls the provider.
 */
export class ConnectProvider extends Domain.Command(
  "ConnectProvider",
  {
    middleware: [Session, Audited],
    input: {
      workspaceId: WorkspaceId,
      provider: ProviderId,
      address: Schema.NullOr(Schema.String),
      keyGeneration: Schema.NullOr(Schema.Int),
    },
    events: [ProviderConnected],
    rejects: [MissingPermission, ImpersonationRefused, AddressRejected, KeyRequired],
    reply: { connections: Schema.Record(Schema.String, Schema.String) },
  },
  {
    description:
      "Connects one of the workspace's own AI providers at an address, with its key, or changes either. Without a new key, the kept key stays only for the same address. Replies each connected provider with its address. Needs assistant:configure.",
  },
) {}
